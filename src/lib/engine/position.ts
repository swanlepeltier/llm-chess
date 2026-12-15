import { Chess, type Square } from "chess.js";

export const MAX_HISTORY_PLIES = 1024;
const UCI_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function isUciMove(value: unknown): value is string {
  return typeof value === "string" && (value.length === 4 || value.length === 5) &&
    UCI_MOVE.test(value) && !/\s/.test(value);
}

export function playUciMove(game: Chess, uci: string) {
  if (!isUciMove(uci)) throw new Error("Invalid UCI move.");
  const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (move.lan !== uci) throw new Error("Invalid UCI move.");
  return move;
}

/** chess.js validates FEN syntax; check engine-sensitive board constraints as well. */
export function enginePosition(fen: unknown): Chess {
  if (typeof fen !== "string" || fen.length > 120 || /[^\x20-\x7e]/.test(fen)) {
    throw new Error("Illegal FEN.");
  }
  const fields = fen.trim().split(/ +/);
  if (fields.length !== 6 || !/^(?:-|K?Q?k?q?)$/.test(fields[2]) ||
    !/^\d{1,4}$/.test(fields[4]) || !/^\d{1,6}$/.test(fields[5])) {
    throw new Error("Illegal FEN.");
  }
  const game = new Chess(fields.join(" "));
  const turn = game.turn();
  const opponent = turn === "w" ? "b" : "w";
  const [king] = game.findPiece({ type: "k", color: opponent });
  if (!king || game.isAttacked(king, turn)) throw new Error("Illegal FEN.");

  const ep = fields[3];
  if (ep !== "-") {
    const pawn = game.get(`${ep[0]}${turn === "w" ? "5" : "4"}` as Square);
    const origin = `${ep[0]}${turn === "w" ? "7" : "2"}` as Square;
    if (pawn?.type !== "p" || pawn.color !== opponent || game.get(ep as Square) || game.get(origin)) {
      throw new Error("Illegal FEN.");
    }
  }

  for (const color of ["w", "b"] as const) {
    const pieces = game.board().flat().filter((piece) => piece?.color === color);
    if (pieces.length > 16 || pieces.filter((piece) => piece?.type === "p").length > 8) {
      throw new Error("Illegal FEN.");
    }
    const rank = color === "w" ? "1" : "8";
    const rights = game.getCastlingRights(color);
    const has = (square: Square, type: "k" | "r") => {
      const piece = game.get(square);
      return piece?.type === type && piece.color === color;
    };
    if (((rights.k || rights.q) && !has(`e${rank}`, "k")) ||
      (rights.k && !has(`h${rank}`, "r")) || (rights.q && !has(`a${rank}`, "r"))) {
      throw new Error("Illegal FEN.");
    }
  }
  return game;
}

/** The game client sends a numbered SAN mainline from the standard start. */
export function gameEngineHistory(pgn: unknown, position: Chess): { fen: string; moves: string[] } {
  const fallback = { fen: position.fen(), moves: [] };
  if (typeof pgn !== "string" || !pgn.trim() || pgn.length > 16_384) return fallback;
  const tokens = pgn.trim().split(/\s+/).filter((token) => !/^\d+\.(?:\.\.)?$/.test(token));
  if (tokens.length > MAX_HISTORY_PLIES) return fallback;
  const replay = new Chess();
  const fen = replay.fen();
  try {
    const moves = tokens.map((san) => replay.move(san, { strict: true }).lan);
    return replay.fen() === fallback.fen ? { fen, moves } : fallback;
  } catch {
    return fallback;
  }
}
