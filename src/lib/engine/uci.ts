/**
 * Minimal UCI client.
 *
 * A classic engine is a line-oriented REPL speaking the Universal Chess
 * Interface. We spawn it, say hello (`uci` → `uciok`), set the few options we
 * care about, ask for one move and let it die. Nothing is kept alive between
 * turns, so a crashed engine can never poison the game: `go movetime N` costs
 * one process start plus the network load, which is ~0.2 s on a laptop.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { isUciMove } from "./position";
import type { EngineSearchOptions } from "./types";

export interface UciOption {
  name: string;
  type: string;
  default?: string;
  min?: number;
  max?: number;
}

export interface UciIdentity {
  /** `id name` reported by the engine. */
  name: string;
  author?: string;
  options: UciOption[];
}

export interface EngineInfoLine {
  depth?: number;
  multipv?: number;
  seldepth?: number;
  score?: { type: "cp" | "mate"; value: number };
  nodes?: number;
  nps?: number;
  timeMs?: number;
  /** Principal variation in UCI (`e2e4 e7e5 …`). */
  pv: string[];
}

export interface SearchResult {
  bestmove: string;
  ponder?: string;
  info: EngineInfoLine;
  /** Everything the engine printed, for debugging. */
  stderr: string;
}

/** Trim, clamp a numeric option to a sane range. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function parseInfo(line: string): EngineInfoLine {
  const info: EngineInfoLine = { pv: [] };
  const tokens = line.split(/\s+/);
  for (let i = 1; i < tokens.length; i++) {
    switch (tokens[i]) {
      case "depth":
        info.depth = Number(tokens[++i]);
        break;
      case "seldepth":
        info.seldepth = Number(tokens[++i]);
        break;
      case "multipv":
        info.multipv = Number(tokens[++i]);
        break;
      case "nodes":
        info.nodes = Number(tokens[++i]);
        break;
      case "nps":
        info.nps = Number(tokens[++i]);
        break;
      case "time":
        info.timeMs = Number(tokens[++i]);
        break;
      case "score": {
        const type = tokens[++i];
        const value = Number(tokens[++i]);
        if ((type === "cp" || type === "mate") && Number.isFinite(value)) {
          info.score = { type, value };
        }
        break;
      }
      case "pv":
        info.pv = tokens.slice(i + 1).filter(Boolean);
        i = tokens.length;
        break;
      default:
        break;
    }
  }
  return info;
}

interface Session {
  child: ChildProcessWithoutNullStreams;
  stderr: string;
  waiters: { predicate: (line: string) => boolean; resolve: (line: string) => void }[];
  onLine: (line: string) => void;
  closed: boolean;
}

/**
 * Environment handed to engine binaries. A manually dropped engine must not be
 * able to read the server's API keys, so only the variables needed to load a
 * shared library and find a home directory are forwarded.
 */
export function engineEnv(source: Record<string, string | undefined> = process.env): Record<string, string> {
  const keep = [
    "PATH",
    "HOME",
    "USERPROFILE",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "LD_LIBRARY_PATH",
  ];
  return Object.fromEntries(keep.flatMap((key) => (source[key] ? [[key, source[key]]] : [])));
}

function open(binary: string): Session {
  const child = spawn(binary, [], {
    cwd: path.dirname(binary),
    env: engineEnv() as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  const session: Session = {
    child,
    stderr: "",
    waiters: [],
    onLine: () => {},
    closed: false,
  };

  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      const line = buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      if (!line) continue;
      session.onLine(line);
      for (let i = 0; i < session.waiters.length; i++) {
        const waiter = session.waiters[i];
        if (waiter.predicate(line)) {
          session.waiters.splice(i, 1);
          waiter.resolve(line);
          break;
        }
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    if (session.stderr.length < 4000) session.stderr += chunk;
  });
  child.stdin.on("error", () => { /* The engine closed its input. */ });
  child.on("close", () => {
    session.closed = true;
    // Unblock every pending waiter so callers fail fast instead of hanging.
    const pending = session.waiters.splice(0);
    for (const waiter of pending) waiter.resolve("");
  });
  child.on("error", (error) => {
    session.closed = true;
    session.stderr += `\n${error.message}`;
    const pending = session.waiters.splice(0);
    for (const waiter of pending) waiter.resolve("");
  });

  return session;
}

function send(session: Session, command: string): void {
  if (session.closed) return;
  try {
    session.child.stdin.write(`${command}\n`);
  } catch {
    /* engine already gone */
  }
}

/** Resolve with the first line matching `predicate`, or "" on timeout/exit. */
function waitFor(session: Session, predicate: (line: string) => boolean, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    if (session.closed) {
      resolve("");
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve("");
    }, timeoutMs);
    session.waiters.push({
      predicate,
      resolve: (line) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(line);
      },
    });
  });
}

function close(session: Session): void {
  send(session, "quit");
  setTimeout(() => {
    if (!session.closed) session.child.kill("SIGKILL");
  }, 700).unref?.();
}

/** Read the `id` block and the option list — used to validate a fresh install. */
export async function probeEngine(binary: string, timeoutMs = 12_000): Promise<UciIdentity> {
  const session = open(binary);
  const identity: UciIdentity = { name: path.basename(binary), options: [] };
  session.onLine = (line) => {
    if (line.startsWith("id name ")) identity.name = line.slice(8).trim();
    else if (line.startsWith("id author ")) identity.author = line.slice(10).trim();
    else if (line.startsWith("option name ")) {
      const match = /^option name (.+?) type (\w+)(?: default (.*?))?(?: min (-?\d+))?(?: max (-?\d+))?$/.exec(line);
      if (match) {
        identity.options.push({
          name: match[1],
          type: match[2],
          default: match[3] || undefined,
          min: match[4] ? Number(match[4]) : undefined,
          max: match[5] ? Number(match[5]) : undefined,
        });
      }
    }
  };
  send(session, "uci");
  const ok = await waitFor(session, (line) => line.trim() === "uciok", timeoutMs);
  close(session);
  if (!ok) {
    throw new Error(
      session.stderr.trim() || "The engine did not answer `uci`. Is the binary executable on this machine?",
    );
  }
  return identity;
}

/**
 * Ask the engine for one move. Honours `movetime` or `depth`, plus strength
 * limiting and threads/hash when the engine advertises those options.
 */
export async function searchBestMove(
  binary: string,
  fen: string,
  options: EngineSearchOptions,
  signal?: AbortSignal,
  moves: readonly string[] = [],
): Promise<SearchResult> {
  let info: EngineInfoLine = { pv: [] };
  const result = await runSearch(binary, fen, moves, options, 1, (parsed) => {
    if (!info.depth || (parsed.depth ?? 0) >= info.depth) info = parsed;
  }, signal);
  if (!isUciMove(result.bestmove)) throw new Error("The engine returned no move (game over?).");
  return { ...result, info };
}

/** A complete MultiPV snapshot, not a mixture of depths from an interrupted iteration. */
export async function searchStockfishLines(
  binary: string,
  fen: string,
  moves: readonly string[],
  expectedLines: number,
  deep: boolean,
  signal?: AbortSignal,
): Promise<EngineInfoLine[]> {
  const deadline = AbortSignal.timeout(8_000);
  const searchSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let pending: EngineInfoLine[] = [];
  let complete: EngineInfoLine[] = [];
  await runSearch(binary, fen, moves, { movetime: deep ? 1_800 : 350 }, 3, (info) => {
    const rank = info.multipv ?? 1;
    if (rank === 1) pending = [];
    if (!info.score || !Number.isInteger(info.depth) || (info.depth ?? 0) < 1 ||
      rank !== pending.length + 1 || (rank > 1 && info.depth !== pending[0].depth)) return;
    pending.push(info);
    if (pending.length === expectedLines && (info.depth ?? 0) >= (complete[0]?.depth ?? 0) &&
      new Set(pending.map((line) => line.pv[0])).size === expectedLines) {
      complete = pending.slice();
    }
  }, searchSignal);
  if (!complete.length) throw new Error("Stockfish returned no complete analysis.");
  return complete;
}

async function runSearch(
  binary: string,
  fen: string,
  moves: readonly string[],
  options: EngineSearchOptions,
  multipv: number,
  onInfo: (info: EngineInfoLine) => void,
  signal?: AbortSignal,
): Promise<Omit<SearchResult, "info">> {
  signal?.throwIfAborted();
  const command = positionCommand(fen, moves);
  const session = open(binary);
  session.onLine = (line) => {
    if (!line.startsWith("info ") || line.startsWith("info string ") || !line.includes(" pv ")) return;
    const parsed = parseInfo(line);
    const bounded = line.includes(" upperbound ") || line.includes(" lowerbound ");
    if (!bounded && parsed.pv.length) onInfo(parsed);
    else if (multipv > 1 && parsed.multipv === 1) onInfo({ ...parsed, score: undefined });
  };

  const abort = () => {
    send(session, "stop");
    session.child.kill("SIGKILL");
  };
  signal?.addEventListener("abort", abort, { once: true });

  try {
    send(session, "uci");
    const uciok = await waitFor(session, (line) => line.trim() === "uciok", 8_000);
    if (!uciok) throw new Error(session.stderr.trim() || "The engine is not answering UCI.");

    send(session, "setoption name Threads value " + clamp(options.threads ?? 1, 1, 128));
    send(session, "setoption name Hash value " + clamp(options.hashMb ?? 64, 1, 8192));
    if (options.elo && options.elo > 0) {
      send(session, "setoption name UCI_LimitStrength value true");
      send(session, "setoption name UCI_Elo value " + clamp(options.elo, 500, 3500));
    } else {
      send(session, "setoption name UCI_LimitStrength value false");
    }
    if (multipv > 1) send(session, "setoption name Skill Level value 20");
    send(session, `setoption name MultiPV value ${multipv}`);
    send(session, "isready");
    const ready = await waitFor(session, (line) => line.trim() === "readyok", 12_000);
    if (!ready) throw new Error(session.stderr.trim() || "The engine did not become ready.");

    send(session, "ucinewgame");
    send(session, command);
    const movetime = clamp(options.movetime ?? 1200, 50, 60_000);
    const depth = clamp(options.depth ?? 0, 0, 60);
    send(session, depth > 0 ? `go depth ${depth}` : `go movetime ${movetime}`);

    const answer = await waitFor(session, (line) => line.startsWith("bestmove"), movetime + 30_000);
    if (!answer) throw new Error("The engine did not return a move.");

    const [, bestmove, , ponder] = answer.split(/\s+/);
    return { bestmove, ponder, stderr: session.stderr };
  } finally {
    signal?.removeEventListener("abort", abort);
    close(session);
  }
}

function positionCommand(fen: string, moves: readonly string[]): string {
  if (/[^\x20-\x7e]/.test(fen) || !moves.every(isUciMove)) throw new Error("Invalid UCI position.");
  return `position fen ${fen}${moves.length ? ` moves ${moves.join(" ")}` : ""}`;
}
