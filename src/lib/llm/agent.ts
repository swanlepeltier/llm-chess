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
import { getPersona } from "@/lib/personas";
import type { AgentEvent, LegalMove, MoveRequest, Usage } from "@/lib/types";
import { ProviderError, streamCompletion, type ProviderMessage } from "./openai";
import { buildSystemPrompt, buildUserPrompt, moveSchema, plyOf } from "./prompt";
import { executeTool, toolsFor } from "./tools";
import { rankCandidates } from "./candidates";

const MAX_TOOL_ROUNDS = 3;
const MAX_ATTEMPTS = 3;
const MAX_TOOL_CALLS = Math.min(32, Math.max(1, Math.floor(Number(process.env.LLM_CHESS_MAX_TOOL_CALLS) || 8)));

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
 * Play one full turn for the model behind `req.side`.
 * Streams every observable step through `emit` and resolves when the turn is over.
 */
export async function runMoveAgent(
  req: MoveRequest,
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const llm = req.player.llm;
  const ranked = rankCandidates(req.fen, req.legalMoves, plyOf(req.moveNumber, req.side), getPersona(llm.persona));
  const fallback = ranked[0]?.move;
  if (!fallback) throw new Error("No legal move in this position.");
  const legal = ranked.map(({ move }) => move);
  const tools = toolsFor(llm);
  const deadline = Date.now() + 240_000;
  const usage: Usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let toolCallsUsed = 0;

  const messages: ProviderMessage[] = [
    { role: "system", content: buildSystemPrompt(req.player) },
    { role: "user", content: buildUserPrompt(req, ranked) },
  ];

  const toolNames = new Set(tools.map((tool) => tool.function.name));
  const schema = llm.structuredOutput === "off" ? undefined
    : moveSchema(legal, llm.commentaryLanguage || "English");
  const complete = (withTools: boolean) => streamCompletion({
    connection: req.connection,
    model: llm.model,
    messages,
    temperature: llm.temperature,
    maxTokens: llm.maxTokens,
    reasoning: llm.reasoning,
    deadline,
    tools: withTools ? tools : undefined,
    responseFormat: withTools ? undefined : schema,
    signal,
    onReasoning: (delta) => emit({ type: "reasoning", delta }),
  });
  const legalSan = legal.map((move) => move.san).join(", ");
  const finishPrompt = (reason: string): ProviderMessage => ({
    role: "user",
    content: `${reason} Do not call tools. Return only {"move":"...","comment":"..."}, copying one SAN exactly from LEGAL MOVES:
${legalSan}`,
  });

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal.aborted) return;
    emit({ type: "phase", phase: "thinking" });
    let withTools = attempt === 0 && tools.length > 0;
    let rounds = 0;
    let content: string;

    while (true) {
      const result = await complete(withTools);
      if (signal.aborted) return;
      addUsage(usage, result.usage);
      content = result.content;
      if (!result.toolCalls.length && result.finishReason !== "tool_calls") break;

      // A tool request is not a final answer, even if it also contains text.
      content = "";
      if (!withTools) break;
      rounds++;
      const ids = new Set<string>();
      const calls = [];
      for (const call of result.toolCalls) {
        if (calls.length >= MAX_TOOL_CALLS - toolCallsUsed) break;
        if (!call?.id || ids.has(call.id) || !toolNames.has(call.function?.name)) continue;
        ids.add(call.id);
        calls.push(call);
      }

      if (calls.length) {
        emit({ type: "phase", phase: "tools" });
        // Send only the calls we will execute: the provider requires a result
        // for every recorded call before any subsequent message.
        messages.push({ role: "assistant", content: result.content || null, tool_calls: calls });
        for (const call of calls) {
          if (signal.aborted) return;
          const started = Date.now();
          const { result: toolResult, args } = await executeTool(call, { fen: req.fen, signal });
          if (signal.aborted) return;
          toolCallsUsed++;
          messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: toolResult.content });
          emit({
            type: "tool",
            trace: { name: call.function.name, summary: toolResult.summary, ok: toolResult.ok, ms: Date.now() - started },
            args,
          });
        }
      }
      withTools = calls.length > 0 && rounds < MAX_TOOL_ROUNDS && toolCallsUsed < MAX_TOOL_CALLS;
      if (!withTools) messages.push(finishPrompt("Tool lookup is finished. Make your decision now."));
    }

    emit({ type: "phase", phase: "validating" });
    const decision = parseDecision(content, legal);
    if (decision) {
      emit({ type: "usage", usage });
      emit({ type: "decision", ...decision });
      return;
    }

    if (attempt + 1 < MAX_ATTEMPTS) {
      messages.push({ role: "assistant", content: content.slice(0, 1000) || "(no final move)" });
      messages.push(finishPrompt("Your previous answer did not identify a legal move for this position."));
    }
  }

  // --- last resort -----------------------------------------------------------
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
