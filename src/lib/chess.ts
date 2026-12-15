import { Chess } from "chess.js";
import type { GameStatus, LegalMove, MoveRecord, Side } from "./types";

/** Starting position, kept here so the client never re-declares it. */
export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/**
 * Every legal move in the position, in both SAN and UCI form.
 *
 * The SAN list doubles as the JSON-schema enum sent to the model, which is what
 * makes illegal moves structurally impossible on providers that support
 * structured outputs.
 */
export function legalMoves(fen: string): LegalMove[] {
  const game = new Chess(fen);
  return game.moves({ verbose: true }).map((m) => ({
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ""),
    from: m.from,
    to: m.to,
    promotion: m.promotion,
    piece: m.piece,
    captured: m.captured,
  }));
}

export function sideToMove(fen: string): Side {
  return fen.split(" ")[1] === "b" ? "b" : "w";
}

/** Full-move number of the side to move (1 for White's first move). */
export function moveNumber(fen: string): number {
  return Number.parseInt(fen.split(" ")[5] ?? "1", 10) || 1;
}

/**
 * Play a move expressed as SAN or UCI.
 * Returns the resulting position, or `null` when the move is illegal.
 */
export function applyMove(
  fen: string,
  sanOrUci: string,
): { san: string; uci: string; fen: string } | null {
  const game = new Chess(fen);
  try {
    const move = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(sanOrUci)
      ? game.move({
          from: sanOrUci.slice(0, 2),
          to: sanOrUci.slice(2, 4),
          promotion: sanOrUci.slice(4, 5) || undefined,
        })
      : game.move(sanOrUci);
    return {
      san: move.san,
      uci: move.from + move.to + (move.promotion ?? ""),
      fen: game.fen(),
    };
  } catch {
    return null;
  }
}

type DrawClaim = NonNullable<GameStatus["drawClaims"]>[number];

// chess.js emits an en passant square only when the capture is legal.
const positionKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
const halfmoves = (fen: string) => Number(fen.split(" ")[4]);

function repetitionCounts(fen: string, history: string[], startFen: string) {
  const counts = new Map<string, number>();
  const count = (position: string) => {
    const key = positionKey(position);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  if (history.length === 0) return counts;
  try {
    const game = new Chess(startFen);
    count(game.fen());
    for (const san of history) count(game.move(san).after);
    // A different clock or move number also means this isn't the same history.
    if (game.fen() === fen) return counts;
  } catch {
    // An unrelated or invalid history must not create false claims.
  }
  counts.clear();
  return counts;
}

/** Automatic results and the side to move's separate FIDE draw claims. */
export function statusOf(fen: string, history: string[] = [], startFen = START_FEN): GameStatus {
  const game = new Chess(fen);
  const inCheck = game.isCheck();
  if (game.isCheckmate()) {
    return {
      over: true,
      result: game.turn() === "w" ? "0-1" : "1-0",
      reason: "checkmate",
      inCheck,
    };
  }
  if (game.isStalemate()) {
    return { over: true, result: "1/2-1/2", reason: "stalemate", inCheck };
  }
  if (game.isInsufficientMaterial()) {
    return { over: true, result: "1/2-1/2", reason: "insufficient-material", inCheck };
  }
  const canonicalFen = game.fen();
  const counts = repetitionCounts(canonicalFen, history, startFen);
  const occurrences = counts.get(positionKey(canonicalFen)) ?? 1;
  const clock = halfmoves(canonicalFen);
  if (occurrences >= 5) {
    return { over: true, result: "1/2-1/2", reason: "fivefold-repetition", inCheck };
  }
  if (clock >= 150) {
    return { over: true, result: "1/2-1/2", reason: "seventy-five-moves", inCheck };
  }

  const drawClaims: DrawClaim[] = [];
  if (occurrences >= 3) drawClaims.push({ reason: "threefold-repetition" });
  if (clock >= 100) drawClaims.push({ reason: "fifty-moves" });
  const testRepetition = occurrences < 3 && [...counts.values()].some((count) => count >= 2);
  if (testRepetition || clock === 99) {
    for (const candidate of game.moves({ verbose: true })) {
      const move = { san: candidate.san, uci: candidate.lan };
      if (testRepetition && (counts.get(positionKey(candidate.after)) ?? 0) >= 2) {
        drawClaims.push({ reason: "threefold-repetition", move });
      }
      if (clock === 99 && halfmoves(candidate.after) === 100) {
        drawClaims.push({ reason: "fifty-moves", move });
      }
    }
  }
  return { over: false, result: "*", reason: "playing", inCheck, ...(drawClaims.length ? { drawClaims } : {}) };
}

/** Validate a claim against the current position without playing the intended move. */
export function claimedDraw(status: GameStatus, reason: DrawClaim["reason"], uci?: string): GameStatus | null {
  if (status.over || !status.drawClaims?.some((claim) => claim.reason === reason && claim.move?.uci === uci)) {
    return null;
  }
  return { over: true, result: "1/2-1/2", reason, inCheck: status.inCheck };
}

/** Build a PGN from the move list, adding a readable header block. */
export function toPgn(
  moves: MoveRecord[],
  white: string,
  black: string,
  date = new Date(),
  result?: GameStatus["result"],
): string {
  const startFen = moves[0]?.fenBefore ?? START_FEN;
  const game = new Chess(startFen);
  const history: string[] = [];
  for (const m of moves) {
    try {
      history.push(game.move(m.san).san);
    } catch {
      break;
    }
  }
  const escapeTag = (label: string) => label.replace(/[\r\n]+/g, " ").replace(/[\\"]/g, "\\$&");
  game.header(
    "Event",
    "LLM CHESS",
    "Site",
    "llm-chess",
    "Date",
    `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(
      date.getDate(),
    ).padStart(2, "0")}`,
    "White",
    escapeTag(white),
    "Black",
    escapeTag(black),
    "Result",
    result ?? statusOf(game.fen(), history, startFen).result,
  );
  const pgn = game.pgn();
  // chess.js omits the header/movetext separator when no moves were played.
  return history.length ? pgn : pgn.replace(/\n (\S+)$/, "\n\n$1");
}

/** Group moves in `[number, white, black]` rows for the move list UI. */
export function toMoveRows(moves: MoveRecord[]): { number: number; white?: MoveRecord; black?: MoveRecord }[] {
  const rows: { number: number; white?: MoveRecord; black?: MoveRecord }[] = [];
  for (const m of moves) {
    const row = rows[m.moveNumber - 1] ?? { number: m.moveNumber };
    if (m.side === "w") row.white = m;
    else row.black = m;
    rows[m.moveNumber - 1] = row;
  }
  return rows;
}

/** `1. e4 e5` string used in the model prompt. */
export function movesToSanLine(moves: MoveRecord[]): string {
  return toMoveRows(moves)
    .map((r) => {
      const parts = [`${r.number}.`];
      if (r.white) parts.push(r.white.san);
      if (r.black) parts.push(r.black.san);
      return parts.join(" ");
    })
    .join(" ");
}

/** Material balance from a FEN (king ignored). */
export function materialOf(fen: string): { white: number; black: number } {
  const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let white = 0;
  let black = 0;
  for (const char of fen.split(" ")[0]) {
    const lower = char.toLowerCase();
    if (!(lower in VALUE) || lower === char.toLowerCase() && !/[pnbrqk]/.test(lower)) continue;
    if (char === char.toUpperCase()) white += VALUE[lower];
    else black += VALUE[lower];
  }
  return { white, black };
}

/** Squares of the king of `side`, for the check glow. */
export function kingSquare(fen: string, side: Side): string | null {
  const game = new Chess(fen);
  for (const row of game.board()) {
    for (const cell of row) {
      if (cell?.type === "k" && cell.color === side) return cell.square;
    }
  }
  return null;
}
