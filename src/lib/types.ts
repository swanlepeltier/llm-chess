/**
 * Shared domain types for LLM CHESS.
 *
 * The browser and the server both import from this module: it is the single
 * source of truth for the payloads exchanged over /api/play.
 */

export type Side = "w" | "b";

/**
 * Who sits behind a colour: a person, a language model, or a classic UCI chess
 * engine (Stockfish and friends) driven by the node server.
 */
export type PlayerKind = "human" | "llm" | "engine";

/** How much test-time compute we ask the provider for. */
export type ReasoningLevel = "off" | "low" | "medium" | "high";

/**
 * `auto` tries JSON-schema structured outputs and silently falls back to plain
 * JSON parsing if the endpoint rejects them (most OpenAI-compatible servers do
 * not implement `response_format`).
 */
export type StructuredOutputMode = "auto" | "on" | "off";

/** Per-player model configuration, editable in the sidebar. */
export interface LlmConfig {
  /** Optional for settings saved before playing personalities were added. */
  persona?: import("./personas").PersonaId;
  /** Provider model id, e.g. `anthropic/claude-sonnet-5`, `gpt-5-mini`, `qwen3-32b`. */
  model: string;
  temperature: number;
  maxTokens: number;
  reasoning: ReasoningLevel;
  /** Allow the model to search the external chess-theory corpus. */
  docsAccess: boolean;
  /** Allow the model to query the Lichess opening explorer. */
  openingBook: boolean;
  structuredOutput: StructuredOutputMode;
  /** Language the model writes its commentary in, e.g. `French`. */
  commentaryLanguage: string;
}

export interface PlayerConfig {
  kind: PlayerKind;
  /** Display name shown on the board. */
  label: string;
  llm: LlmConfig;
  engine: EngineConfig;
}

/* ----------------------------------------------------------- classic engines */

/**
 * A UCI engine installed on the server, outside the repository.
 *
 * The engine binaries are downloaded on demand by the node server (or dropped
 * into the engines directory by hand) — nothing is vendored in git.
 */
export interface EngineConfig {
  /** Catalog id, e.g. `stockfish`. */
  id: string;
  /** Wall-clock time the engine may spend on a move, in milliseconds. */
  movetime: number;
  /** Hard depth cap; `0` means "time based only". */
  depth: number;
  /** `UCI_Elo` when the engine supports strength limiting, `0` = full strength. */
  elo: number;
  threads: number;
  hashMb: number;
}

/** What an engine reported about the move it played, shown in the commentary. */
export interface EngineReport {
  name: string;
  depth?: number;
  /** Centipawns or mate distance, always from White's point of view. */
  score?: { type: "cp" | "mate"; value: number };
  /** Principal variation, in UCI (`e2e4 e7e5 …`). */
  pv: string[];
  nodes?: number;
  nps?: number;
}

/** One row of `GET /api/engine`. */
export interface EngineCatalogEntry {
  id: string;
  name: string;
  author: string;
  version: string;
  license: string;
  homepage: string;
  blurb: string;
  /** Strength limiting support (`UCI_LimitStrength` / `UCI_Elo`). */
  elo?: { min: number; max: number };
  installed: boolean;
  /** Download size, when this platform has an official build. */
  sizeMb?: number;
  /** Why the engine cannot run here (unsupported platform, no build…). */
  unavailableReason?: string;
  /** True when the binary was dropped into the engines directory by hand. */
  manual?: boolean;
}

export interface EngineCatalog {
  /** `linux-x64`, `darwin-arm64`, `win32-x64`… */
  platform: string;
  /** Where engines are installed (outside the repository). */
  dir: string;
  engines: EngineCatalogEntry[];
}

/** Events streamed by `POST /api/engine/install`. */
export type EngineInstallEvent =
  | { type: "phase"; phase: "download" | "extract" | "probe" | "done"; message?: string }
  | { type: "progress"; received: number; total: number }
  | { type: "error"; message: string }
  | { type: "installed"; engine: EngineCatalogEntry };

/** Anything OpenAI-compatible: OpenAI, OpenRouter, Groq, vLLM, Ollama, LM Studio… */
export interface ConnectionConfig {
  baseUrl: string;
  apiKey: string;
  /** Extra HTTP headers (OpenRouter attribution, gateways requiring a tenant id…). */
  headers?: Record<string, string>;
}

export interface LegalMove {
  /** Standard algebraic notation, exactly as the model must return it. */
  san: string;
  /** Long algebraic / UCI, e.g. `e2e4`. */
  uci: string;
  from: string;
  to: string;
  promotion?: string;
  piece: string;
  captured?: string;
}

export interface MoveRecord {
  san: string;
  uci: string;
  side: Side;
  fenBefore: string;
  fenAfter: string;
  /** 1-based full-move number. */
  moveNumber: number;
}

export interface GameStatus {
  over: boolean;
  /** `1-0`, `0-1`, `1/2-1/2` or `*` while the game is running. */
  result: string;
  /** Human readable reason (`checkmate`, `stalemate`, …). */
  reason: string;
  inCheck: boolean;
  /** Available to the side to move. An intended move is declared, not played. */
  drawClaims?: {
    reason: "threefold-repetition" | "fifty-moves";
    move?: Pick<LegalMove, "san" | "uci">;
  }[];
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ToolTrace {
  /** Tool name as advertised to the model. */
  name: string;
  /** Short human readable summary of the call. */
  summary: string;
  ok: boolean;
  /** Wall-clock duration of the tool call. */
  ms: number;
}

/** One bubble in the commentary panel. */
export interface ChatEntry {
  id: string;
  side: Side;
  ply: number;
  /** SAN of the move this comment belongs to (empty for opening remarks). */
  san: string;
  text: string;
  reasoning: string;
  tools: ToolTrace[];
  usage?: Usage;
  elapsedMs?: number;
  /** Filled when a classic engine (not a model) played the move. */
  engine?: EngineReport;
  /** The model turn used a fallback move. */
  fallback?: boolean;
  /** True when the user stopped the turn before it produced a move. */
  stopped?: boolean;
  state: "streaming" | "done" | "error";
}

/** Request body of `POST /api/play`. */
export interface MoveRequest {
  fen: string;
  pgn: string;
  side: Side;
  /** 1-based full-move number the model is about to play. */
  moveNumber: number;
  legalMoves: LegalMove[];
  player: PlayerConfig;
  connection: ConnectionConfig;
  /** Last few commentary bubbles, oldest first — used for narrative continuity. */
  recentComments: { side: Side; san: string; text: string }[];
  /** Optional user nudge typed in the commentary box. */
  hint?: string;
}

/** Request body of `POST /api/engine/move`. */
export interface EngineMoveRequest {
  fen: string;
  pgn: string;
  engine: EngineConfig;
}

/** Answer of `POST /api/engine/move`. */
export interface EngineMoveResponse {
  uci: string;
  san: string;
  report: EngineReport;
  elapsedMs: number;
}

/** Events streamed back by `POST /api/play` (server-sent events). */
export type AgentEvent =
  | { type: "phase"; phase: "thinking" | "tools" | "validating" }
  | { type: "reasoning"; delta: string }
  | { type: "tool"; trace: ToolTrace; args: Record<string, unknown> }
  | { type: "usage"; usage: Usage }
  | { type: "decision"; san: string; uci: string; comment: string; fallback?: boolean }
  | { type: "error"; message: string };
