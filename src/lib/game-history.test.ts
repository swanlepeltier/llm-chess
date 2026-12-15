import { describe, expect, it } from "vitest";
import { START_FEN } from "./chess";
import { createTurnTracker, rewindGame } from "./game-history";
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

describe("turn ownership", () => {
  it("invalidates a stopped turn before it can apply a late answer", () => {
    const turns = createTurnTracker();
    const first = turns.start()!;
    turns.cancel();
    expect(first.signal.aborted).toBe(true);
    expect(turns.owns(first)).toBe(false);
  });

  it("does not release the next turn when an old request settles", () => {
    const turns = createTurnTracker();
    const first = turns.start()!;
    turns.cancel();
    const next = turns.start()!;
    turns.finish(first);
    expect(turns.owns(next)).toBe(true);
    expect(turns.start()).toBeNull();
    turns.finish(next);
    expect(turns.start()).not.toBeNull();
  });
});
