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

/**
 * Rebuild the game from its SAN history so history-dependent rules
 * (threefold repetition, fifty-move clock, insufficient material) work.
 * Falls back to the bare position when the history does not reproduce it.
 */
function positionWithHistory(fen: string, history: string[]): Chess {
  if (history.length === 0) return new Chess(fen);
  const game = new Chess();
  try {
    for (const san of history) game.move(san);
  } catch {
    return new Chess(fen);
  }
  const position = (value: string) => value.split(" ").slice(0, 4).join(" ");
  return position(game.fen()) === position(fen) ? game : new Chess(fen);
}

/** Result + reason, mirroring the PGN result field. */
export function statusOf(fen: string, history: string[] = []): GameStatus {
  const game = positionWithHistory(fen, history);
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
  if (game.isThreefoldRepetition()) {
    return { over: true, result: "1/2-1/2", reason: "threefold-repetition", inCheck };
  }
  if (game.isDrawByFiftyMoves()) {
    return { over: true, result: "1/2-1/2", reason: "fifty-moves", inCheck };
  }
  if (game.isDraw()) {
    return { over: true, result: "1/2-1/2", reason: "draw", inCheck };
  }
  return { over: false, result: "*", reason: "playing", inCheck };
}

/** Rebuild the move list from a PGN, used when rehydrating a saved game. */
export function movesFromPgn(pgn: string): MoveRecord[] {
  const game = new Chess();
  try {
    game.loadPgn(pgn);
  } catch {
    return [];
  }
  const moves: MoveRecord[] = [];
  for (const m of game.history({ verbose: true })) {
    moves.push({
      san: m.san,
      uci: m.from + m.to + (m.promotion ?? ""),
      side: m.color,
      fenBefore: m.before,
      fenAfter: m.after,
      moveNumber: Number.parseInt(m.before.split(" ")[5] ?? "1", 10) || 1,
    });
  }
  return moves;
}

/** Build a PGN from the move list, adding a readable header block. */
export function toPgn(
  moves: MoveRecord[],
  white: string,
  black: string,
  date = new Date(),
): string {
  const game = new Chess();
  for (const m of moves) {
    try {
      game.move(m.san);
    } catch {
      break;
    }
  }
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
    white,
    "Black",
    black,
    "Result",
    statusOf(game.fen(), moves.map((move) => move.san)).result,
  );
  return game.pgn();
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
