/**
 * The move agent: prompt → streaming completion → tool calls → validated move.
 *
 * Guarantees, in order of preference:
 *   1. the move comes from the legal-move list (structured output enum, or a
 *      parsed JSON answer, or a lenient SAN match);
 *   2. if the model answers garbage, it gets up to two correction retries;
 *   3. if it still fails, a deterministic heuristic move is played and the
 *      failure is reported in the UI — the game never stalls.
 */
import { Chess } from "chess.js";
import type { AgentEvent, LegalMove, MoveRequest, Usage } from "@/lib/types";
import { ProviderError, streamCompletion, type ProviderMessage } from "./openai";
import { buildSystemPrompt, buildUserPrompt, moveSchema, plyOf } from "./prompt";
import { executeTool, toolsFor } from "./tools";

const MAX_TOOL_ROUNDS = 4;
const MAX_ATTEMPTS = 3;
const MAX_TOOL_CALLS = Math.max(1, Number(process.env.LLM_CHESS_MAX_TOOL_CALLS ?? 8) || 8);
const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export type Emit = (event: AgentEvent) => void;

function addUsage(total: Usage, next?: Usage): void {
  if (!next) return;
  total.promptTokens += next.promptTokens;
  total.completionTokens += next.completionTokens;
  total.totalTokens += next.totalTokens;
}

/** Normalise a model answer into `{ san, comment }`, or `null`. */
export function parseDecision(
  raw: string,
  legal: LegalMove[],
): { san: string; comment: string; uci: string } | null {
  const text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  if (!text) return null;

  let payload: Record<string, unknown> | null = null;
  const direct = text.match(/\{[\s\S]*\}/);
  for (const candidate of [text, direct?.[0]]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        payload = parsed;
        break;
      }
    } catch {
      /* try the next candidate */
    }
  }

  const moveRaw =
    payload?.move ?? payload?.san ?? payload?.best_move ?? payload?.uci ?? text.replace(/^uci:/i, "");
  const commentRaw = payload?.comment ?? payload?.commentary ?? payload?.explanation ?? "";
  if (typeof moveRaw !== "string") return null;

  const match = matchMove(moveRaw, legal);
  if (!match) return null;
  return {
    san: match.san,
    uci: match.uci,
    comment: typeof commentRaw === "string" ? commentRaw.trim().slice(0, 400) : "",
  };
}

export function matchMove(candidate: string, legal: LegalMove[]): LegalMove | null {
  let value = candidate
    .trim()
    .replace(/^[*`"']+|[*`"']+$/g, "")
    .replace(/^\d+\.(\.\.)?\s*/, "")
    .replace(/^[*`"']+|[*`"']+$/g, "")
    .replace(/^move:\s*/i, "")
    .trim();
  if (!value) return null;

  if (value.toLowerCase().startsWith("uci:")) {
    const uci = value.slice(4).trim().toLowerCase();
    const byUci = legal.find((m) => m.uci.toLowerCase() === uci);
    if (byUci) return byUci;
    value = value.slice(4).trim();
  }

  const exact = legal.find((m) => m.san === value);
  if (exact) return exact;
  const byUci = legal.find((m) => m.uci.toLowerCase() === value.toLowerCase());
  if (byUci) return byUci;

  // Tolerate a wrong check/mate marker ("Qh5" vs "Qh5+", "e8=Q+" vs "e8Q").
  const strip = (s: string) => s.replace(/[+#!?]+$/, "").replace(/=([qrbn])$/i, "$1");
  const loose = legal.filter((m) => strip(m.san).toLowerCase() === strip(value).toLowerCase());
  return loose.length === 1 ? loose[0] : null;
}

/**
 * Deterministic last-resort move: best capture, then promotion, then check,
 * then a developing/central move. Never random, so a broken model still
 * produces a sane game.
 */
export function heuristicMove(fen: string, legal: LegalMove[], ply = 0): LegalMove {
  let best = legal[0];
  let bestScore = -Infinity;
  for (const move of legal) {
    let score = 0;
    if (move.captured) score += (PIECE_VALUE[move.captured] ?? 0) * 10;
    if (move.promotion) score += (PIECE_VALUE[move.promotion] ?? 0) * 8;
    const probe = new Chess(fen);
    try {
      probe.move(move.san);
    } catch {
      continue;
    }
    if (probe.isCheck() || probe.isCheckmate()) score += 3;
    // Prefer central pawn moves and knight/bishop development early on.
    if (!move.captured && ply < 20) {
      if (move.piece === "p" && (move.to === "e4" || move.to === "d4" || move.to === "e5" || move.to === "d5")) {
        score += 4;
      }
      if ((move.piece === "n" || move.piece === "b") && ply < 10) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }
  return best;
}

/**
 * Play one full turn for the model behind `req.side`.
 * Streams every observable step through `emit` and resolves when the turn is over.
 */
export async function runMoveAgent(
  req: MoveRequest,
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  const llm = req.player.llm;
  const tools = toolsFor(llm);
  const deadline = Date.now() + 240_000;
  const usage: Usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let toolCallsUsed = 0;

  const messages: ProviderMessage[] = [
    { role: "system", content: buildSystemPrompt(req.player) },
    { role: "user", content: buildUserPrompt(req) },
  ];

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal.aborted) return;
    // Phase 1 (attempt 0): tools, no response_format — strict JSON-schema mode
    // suppresses tool calls on most OpenAI-compatible servers.
    // Phase 2+: no tools, schema enforced, so the answer is guaranteed to be
    // one of the legal moves.
    const allowTools = attempt === 0 && tools.length > 0;
    const useSchema = llm.structuredOutput !== "off" && !allowTools;
    let content = "";

    // --- tool loop -----------------------------------------------------------
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      emit({ type: "phase", phase: round === 0 ? "thinking" : "tools" });

      const result = await streamCompletion({
        connection: req.connection,
        model: llm.model,
        messages,
        temperature: llm.temperature,
        maxTokens: llm.maxTokens,
        reasoning: llm.reasoning,
        deadline,
        tools: allowTools ? tools : undefined,
        responseFormat: useSchema
          ? moveSchema(req.legalMoves, llm.commentaryLanguage || "English")
          : undefined,
        signal,
        onReasoning: (delta) => emit({ type: "reasoning", delta }),
      });

      addUsage(usage, result.usage);
      content = result.content;

      if (!result.toolCalls.length || toolCallsUsed >= MAX_TOOL_CALLS) break;

      messages.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: result.toolCalls,
      });
      for (const call of result.toolCalls) {
        if (toolCallsUsed >= MAX_TOOL_CALLS) break;
        const started = Date.now();
        const { result: toolResult, args } = await executeTool(call, { fen: req.fen });
        toolCallsUsed += 1;
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function.name,
          content: toolResult.content,
        });
        emit({
          type: "tool",
          trace: {
            name: call.function.name,
            summary: toolResult.summary,
            ok: toolResult.ok,
            ms: Date.now() - started,
          },
          args,
        });
      }
      continue;
    }

    // --- validation ----------------------------------------------------------
    emit({ type: "phase", phase: "validating" });
    const decision = parseDecision(content, req.legalMoves);

    if (decision) {
      emit({ type: "usage", usage });
      emit({
        type: "decision",
        san: decision.san,
        uci: decision.uci,
        comment: decision.comment,
      });
      return;
    }

    // Feedback loop: tell the model exactly what was wrong.
    messages.push({ role: "assistant", content: content || "(empty)" });
    messages.push({
      role: "user",
      content: `Your previous answer could not be used: it did not contain a JSON object with a legal "move".
Do not call tools anymore. Answer now, JSON only, with "move" copied character-for-character from this list:
${req.legalMoves.map((m) => m.san).join(", ")}`,
    });
  }

  // --- last resort -----------------------------------------------------------
  const fallback = heuristicMove(req.fen, req.legalMoves, plyOf(req.moveNumber, req.side));
  emit({ type: "usage", usage });
  emit({
    type: "decision",
    san: fallback.san,
    uci: fallback.uci,
    comment: "",
    fallback: true,
  });
}

/** Map provider failures to short, actionable messages for the UI. */
export function describeError(error: unknown): string {
  if (error instanceof ProviderError) {
    if (error.status === 401 || error.status === 403) {
      return `Authentication failed (${error.status}): check the API key for this endpoint.`;
    }
    if (error.status === 404) {
      return `Not found (404): ${error.message} — check the base URL (it should end with /v1) and the model id.`;
    }
    if (error.status === 429) return `Rate limited (429): ${error.message}`;
    if (error.status === 400 || error.status === 422) return `The provider rejected the request: ${error.message}`;
    return `Provider error (${error.status}): ${error.message}`;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return "The request was aborted or timed out.";
    return error.message;
  }
  return String(error);
}
