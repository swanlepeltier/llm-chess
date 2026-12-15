import { expect, it } from "vitest";
import { parseGame, grade, terminalLine } from "./study";
import { Chess } from "chess.js";
it("replays a PGN and signs mate from white perspective", () => {
  const g = parseGame("1. f3 e5 2. g4 Qh4# 0-1");
  expect(g.steps[3].uci).toBe("d8h4");
  expect(terminalLine(new Chess(g.steps[3].fen))?.mate).toBe(-1);
  expect(g.result).toBe("0-1");
});
it("rejects empty or illegal games", () => {
  for (const text of ["", "1. e5", "1. --"])
    expect(() => parseGame(text)).toThrow();
});
it("grades black and white symmetrically", () => {
  const g = parseGame("1. e4 e5");
  const line = { uci: [], san: [], cp: 0, depth: 12 };
  expect(
    g.steps.map((s, i) => grade(line, { ...line, cp: i ? 500 : -500 }, s)),
  ).toEqual([4, 4]);
});
