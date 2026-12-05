import { describe, expect, it } from "vitest";
import { START_FEN } from "./chess";
import { rewindGame } from "./game-history";
import type { ChatEntry, MoveRecord } from "./types";

function move(ply: number): MoveRecord {
  return {
    san: `m${ply}`,
    uci: "e2e4",
    side: ply % 2 === 1 ? "w" : "b",
    fenBefore: START_FEN,
    fenAfter: `fen-${ply}`,
    moveNumber: Math.ceil(ply / 2),
  };
}

function entry(id: string, ply: number): ChatEntry {
  return { id, side: "w", ply, san: "", text: "", reasoning: "", tools: [], state: "done" };
}

describe("rewindGame", () => {
  it("removes as many bubbles as plies", () => {
    const moves = [1, 2, 3, 4].map(move);
    const entries = [entry("a", 1), entry("b", 2), entry("c", 3), entry("d", 4)];
    const result = rewindGame(moves, entries, 2);
    expect(result.moves.map((item) => item.san)).toEqual(["m1", "m2"]);
    expect(result.entries.map((item) => item.id)).toEqual(["a", "b"]);
    expect(result.fen).toBe("fen-2");
  });

  it("keeps a stale error bubble out of the rewind window", () => {
    const result = rewindGame([move(1), move(2)], [entry("a", 1), entry("err", 3)], 2);
    expect(result.entries).toHaveLength(0);
  });

  it("returns the starting position for a full rewind", () => {
    const result = rewindGame([move(1)], [entry("a", 1)], 1);
    expect(result.fen).toBe(START_FEN);
    expect(result.moves).toHaveLength(0);
    expect(result.entries).toHaveLength(0);
  });
});
