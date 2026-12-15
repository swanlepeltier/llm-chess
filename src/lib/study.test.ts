import { expect, it } from "vitest";
import { parseGame, grade, terminalLine } from "./study";
import { Chess } from "chess.js";
import { toPgn } from "./chess";
it.each(['Alice "Ace"', 'Alice "Ace" $&'])(
  "round trips player label %s",
  (label) => {
    const c = new Chess();
    const m = c.move("e4");
    const pgn = toPgn(
      [
        {
          side: "w",
          moveNumber: 1,
          fenBefore: m.before,
          fenAfter: m.after,
          uci: m.lan,
          san: m.san,
        },
      ],
      label,
      "Black",
    );
    expect(parseGame(pgn).title).toBe(`${label} / Black`);
  },
);
it("rejects PGN moves after a fivefold draw", () => {
  const c = new Chess();
  for (let i = 0; i < 4; i++)
    for (const m of ["Nf3", "Nf6", "Ng1", "Ng8"]) c.move(m);
  expect(parseGame(c.pgn()).steps).toHaveLength(16);
  c.move("e4");
  expect(() => parseGame(c.pgn())).toThrow();
});
it("only stops review automatically on the fifth occurrence", () => {
  const c = new Chess();
  for (let i = 1; i <= 4; i++) {
    for (const m of ["Nf3", "Nf6", "Ng1", "Ng8"]) c.move(m);
    expect(terminalLine(c)?.cp).toBe(i === 4 ? 0 : undefined);
  }
});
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
it("ignores tag-shaped lines in movetext comments", () => {
  const pgn = String.raw`[White "Alice \"Ace\" $&"]
[Black "Bob"]

1. e4 {A comment
[White "Fake \"name\""]
} e5 *`;
  expect(parseGame(pgn).title).toBe('Alice "Ace" $& / Bob');
});
