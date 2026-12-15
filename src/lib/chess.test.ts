import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { START_FEN, applyMove, claimedDraw, legalMoves, moveNumber, statusOf, toPgn } from "./chess";
import type { MoveRecord } from "./types";

const cycle = ["Nf3", "Nf6", "Ng1", "Ng8"];

function replay(history: string[], fen = START_FEN) {
  const game = new Chess(fen);
  const moves: MoveRecord[] = history.map((san) => {
    const move = game.move(san);
    return { san: move.san, uci: move.lan, side: move.color, fenBefore: move.before,
      fenAfter: move.after, moveNumber: moveNumber(move.before) };
  });
  return { fen: game.fen(), moves };
}

describe("chess helpers", () => {
  it("enumerates the twenty opening moves", () => {
    const moves = legalMoves(START_FEN);
    expect(moves).toHaveLength(20);
    expect(moves.map((move) => move.san)).toContain("e4");
    expect(moves.find((move) => move.san === "e4")?.uci).toBe("e2e4");
  });

  it("applies SAN and UCI moves", () => {
    expect(applyMove(START_FEN, "e4")?.san).toBe("e4");
    expect(applyMove(START_FEN, "e2e4")?.san).toBe("e4");
    expect(applyMove(START_FEN, "e5")).toBeNull();
  });

  it("offers threefold only as a claim and needs history to detect it", () => {
    const history = [...cycle, ...cycle];
    const { fen } = replay(history);
    expect(statusOf(fen, history)).toMatchObject({ over: false, result: "*", reason: "playing",
      drawClaims: [{ reason: "threefold-repetition" }] });
    expect(statusOf(fen).drawClaims).toBeUndefined();
  });

  it("recognizes and validates an intended repetition without playing the move", () => {
    const history = [...cycle, ...cycle.slice(0, 3)];
    const status = statusOf(replay(history).fen, history);
    expect(status.drawClaims).toEqual([{ reason: "threefold-repetition", move: { san: "Ng8", uci: "f6g8" } }]);
    expect(claimedDraw(status, "threefold-repetition")).toBeNull();
    expect(claimedDraw(status, "threefold-repetition", "f6e4")).toBeNull();
    expect(claimedDraw(status, "threefold-repetition", "f6g8")).toMatchObject({
      over: true, reason: "threefold-repetition", result: "1/2-1/2",
    });
  });

  it("continues through fourfold and ends automatically at fivefold", () => {
    const four = [...cycle, ...cycle, ...cycle];
    const five = [...four, ...cycle];
    expect(statusOf(replay(four).fen, four).over).toBe(false);
    expect(statusOf(replay(five).fen, five)).toMatchObject({ over: true, reason: "fivefold-repetition", result: "1/2-1/2" });
  });

  it("offers only non-resetting intended moves at 99 halfmoves", () => {
    const fen = "7k/8/8/8/8/8/2P5/KR6 w - - 99 80";
    const status = statusOf(fen);
    expect(status.over).toBe(false);
    expect(status.drawClaims).toContainEqual({ reason: "fifty-moves", move: { san: "Rb2", uci: "b1b2" } });
    expect(status.drawClaims?.some((claim) => claim.move?.uci === "c2c4")).toBe(false);
  });

  it("distinguishes 50-move claims from the automatic 75-move rule", () => {
    const fen = (half: number) => `7k/8/8/8/8/8/8/KR6 w - - ${half} 80`;
    expect(statusOf(fen(100))).toMatchObject({ over: false, drawClaims: [{ reason: "fifty-moves" }] });
    expect(statusOf(fen(149)).over).toBe(false);
    expect(statusOf(fen(150))).toMatchObject({ over: true, reason: "seventy-five-moves", result: "1/2-1/2" });
  });

  it("gives checkmate priority on the 150th halfmove", () => {
    const fen = "7k/5K2/6Q1/8/8/8/8/8 w - - 149 90";
    const mate = applyMove(fen, "Qg7#")!;
    expect(mate.fen.split(" ")[4]).toBe("150");
    expect(statusOf(mate.fen)).toMatchObject({ over: true, reason: "checkmate", result: "1-0", inCheck: true });
  });

  it("recognizes stalemate and insufficient material", () => {
    expect(statusOf("7k/5K2/6Q1/8/8/8/8/8 b - - 0 1").reason).toBe("stalemate");
    expect(statusOf("7k/8/8/8/8/8/1B6/K7 w - - 0 1").reason).toBe("insufficient-material");
  });

  it("replays castling, en passant and underpromotion from their UCI forms", () => {
    expect(applyMove("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1")?.fen).toBe("r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1");
    expect(applyMove("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2", "e5d6")?.fen).toBe("4k3/8/3P4/8/8/8/8/4K3 b - - 0 2");
    expect(applyMove("7k/P7/8/8/8/8/8/K7 w - - 0 1", "a7a8n")?.san).toBe("a8=N");
  });

  it("does not count positions before castling rights changed", () => {
    const start = "4k3/8/8/8/8/8/8/4K2R w K - 0 1";
    const shuffle = ["Rh2", "Kd8", "Rh1", "Ke8"];
    const history = [...shuffle, ...shuffle];
    const result = statusOf(replay(history, start).fen, history, start);
    expect(result.drawClaims?.some((claim) => !claim.move)).not.toBe(true);
  });

  it("ignores an en passant square when the capture is pinned", () => {
    const start = "k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 2";
    const shuffle = ["Kf1", "Kb8", "Ke1", "Ka8"];
    const history = [...shuffle, ...shuffle];
    expect(statusOf(replay(history, start).fen, history, start).drawClaims).toContainEqual({ reason: "threefold-repetition" });
  });

  it("preserves an en passant square when a capture is legal", () => {
    const start = "k6r/8/8/3pP3/8/8/8/4K3 w - d6 0 2";
    const shuffle = ["Kf1", "Kb8", "Ke1", "Ka8"];
    const history = [...shuffle, ...shuffle];
    expect(statusOf(replay(history, start).fen, history, start).drawClaims?.some((claim) => !claim.move)).not.toBe(true);
  });

  it.each(["0-1", "1/2-1/2", "*"])("exports %s in both the PGN tag and movetext", (result) => {
    const { moves } = replay(["e4", "e5"]);
    const pgn = toPgn(moves, "White", "Black", new Date(2025, 0, 2), result);
    expect(pgn).toContain(`[Result "${result}"]`);
    expect(pgn).toMatch(/\[Round "\?"\]/);
    expect(pgn.split("\n\n")[1]).toBe(`1. e4 e5 ${result}`);
  });

  it("exports an empty resigned game and escapes tag values", () => {
    const pgn = toPgn([], 'A "name" \\ line\nbreak', "Black", undefined, "0-1");
    expect(pgn).toContain('[White "A \\"name\\" \\\\ line break"]');
    expect(pgn.split("\n\n")[1]).toBe("0-1");
  });
});
