/**
 * Request normalisation for `POST /api/play`.
 *
 * The browser is not trusted for anything that decides legality: the server
 * rebuilds the position from the FEN and enumerates the legal moves itself.
 * Optional narrative fields (`pgn`, `recentComments`, `hint`) are tolerated
 * and clamped instead of throwing.
 */
import { Chess } from "chess.js";
import { legalMoves, moveNumber } from "@/lib/chess";
import { personaId } from "@/lib/personas";
import type {
  ConnectionConfig,
  EngineConfig,
  LegalMove,
  LlmConfig,
  MoveRequest,
  PlayerConfig,
  ReasoningLevel,
  Side,
  StructuredOutputMode,
} from "@/lib/types";

const REASONING: ReasoningLevel[] = ["off", "low", "medium", "high"];
const STRUCTURED: StructuredOutputMode[] = ["auto", "on", "off"];

export type NormalizedRequest =
  | { ok: true; request: MoveRequest }
  | { ok: false; error: string };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function text(value: unknown, max: number, fallback = ""): string {
  return (typeof value === "string" ? value : fallback).trim().slice(0, max);
}

/** Narrative fields must not be able to inject new prompt sections. */
function singleLine(value: unknown, max: number): string {
  return text(value, max).replace(/[\r\n]+/g, " ");
}

function samePosition(left: string, right: string): boolean {
  const key = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
  return key(left) === key(right);
}

/**
 * Rebuild the move list from the client PGN and only keep it when it reaches
 * the advertised FEN. Free text, comments and a forged history are dropped.
 */
export function sanitizePgn(pgn: string, fen: string): string {
  if (!pgn.trim()) return "";
  const game = new Chess();
  const tokens = pgn
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\d+\.(\.\.)?/g, " ")
    .split(/\s+/)
    .map((token) => token.replace(/^[*`"'(]+|[*`"')]+$/g, ""))
    .filter((token) => token && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token));

  for (const token of tokens) {
    try {
      game.move(token);
    } catch {
      return "";
    }
  }
  if (!samePosition(game.fen(), fen)) return "";

  const parts: string[] = [];
  game.history().forEach((san, index) => {
    if (index % 2 === 0) parts.push(`${index / 2 + 1}.`);
    parts.push(san);
  });
  return parts.join(" ");
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function number(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, parsed));
}

function llmConfig(raw: Record<string, unknown> | null, model: string): LlmConfig {
  const reasoning = REASONING.includes(raw?.reasoning as ReasoningLevel)
    ? (raw?.reasoning as ReasoningLevel)
    : "medium";
  const structured = STRUCTURED.includes(raw?.structuredOutput as StructuredOutputMode)
    ? (raw?.structuredOutput as StructuredOutputMode)
    : "auto";
  return {
    model,
    persona: personaId(raw?.persona),
    temperature: number(raw?.temperature, 0, 2, 0.25),
    maxTokens: Math.round(number(raw?.maxTokens, 1, 32_000, 3200)),
    reasoning,
    docsAccess: flag(raw?.docsAccess, true),
    openingBook: flag(raw?.openingBook, true),
    structuredOutput: structured,
    commentaryLanguage: text(raw?.commentaryLanguage, 40, "English") || "English",
  };
}

function engineConfig(raw: Record<string, unknown> | null): EngineConfig {
  return {
    id: text(raw?.id, 64),
    movetime: Math.round(number(raw?.movetime, 50, 60_000, 1200)),
    depth: Math.round(number(raw?.depth, 0, 60, 0)),
    elo: Math.round(number(raw?.elo, 0, 3500, 0)),
    threads: Math.round(number(raw?.threads, 1, 128, 1)),
    hashMb: Math.round(number(raw?.hashMb, 1, 8192, 64)),
  };
}

function connection(raw: Record<string, unknown> | null): ConnectionConfig {
  return {
    baseUrl: text(raw?.baseUrl, 500),
    apiKey: text(raw?.apiKey, 500),
    headers: record(raw?.headers) as Record<string, string> | undefined,
  };
}

export function normalizeMoveRequest(input: unknown): NormalizedRequest {
  const body = record(input);
  if (!body) return { ok: false, error: "Invalid JSON body." };

  const fen = text(body.fen, 120);
  if (!fen) return { ok: false, error: "Missing FEN." };
  let position: Chess;
  try {
    position = new Chess(fen);
  } catch {
    return { ok: false, error: "Illegal FEN." };
  }

  const canonical = position.fen();
  const side: Side = position.turn();
  if (body.side !== undefined && body.side !== side) {
    return { ok: false, error: "The side to move does not match the requested colour." };
  }

  const player = record(body.player);
  if (!player) return { ok: false, error: "Missing player configuration." };
  if (player.kind !== undefined && player.kind !== "llm") {
    return { ok: false, error: "This endpoint only plays model turns." };
  }
  const llmRaw = record(player.llm);
  const model = text(llmRaw?.model, 200) || text(process.env.LLM_CHESS_MODEL, 200);
  if (!model) return { ok: false, error: "No model selected." };

  const moves: LegalMove[] = legalMoves(canonical);
  if (moves.length === 0) return { ok: false, error: "No legal move in this position." };

  const commentsRaw = Array.isArray(body.recentComments) ? body.recentComments : [];
  const recentComments = commentsRaw
    .slice(-8)
    .map((entry) => record(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== null)
    .map((entry) => ({
      side: (entry.side === "b" ? "b" : "w") as Side,
      san: singleLine(entry.san, 16),
      text: singleLine(entry.text, 500),
    }))
    .filter((entry) => entry.text.length > 0);

  const config: PlayerConfig = {
    kind: "llm",
    label: text(player.label, 80) || "Model",
    llm: llmConfig(llmRaw, model),
    engine: engineConfig(record(player.engine)),
  };

  return {
    ok: true,
    request: {
      fen: canonical,
      pgn: sanitizePgn(text(body.pgn, 8000), canonical),
      side,
      moveNumber: moveNumber(canonical),
      legalMoves: moves,
      player: config,
      connection: connection(record(body.connection)),
      recentComments,
      hint: singleLine(body.hint, 500) || undefined,
    },
  };
}
