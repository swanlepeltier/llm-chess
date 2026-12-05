import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { START_FEN, applyMove, legalMoves, statusOf } from "./chess";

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

  it("reports checkmate", () => {
    const game = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) game.move(san);
    const status = statusOf(game.fen());
    expect(status.over).toBe(true);
    expect(status.reason).toBe("checkmate");
    expect(status.result).toBe("0-1");
  });
});
