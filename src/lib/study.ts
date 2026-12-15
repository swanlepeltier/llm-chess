import { Chess } from "chess.js";
import { START_FEN } from "./chess";
export type Line = {
  san: string[];
  uci: string[];
  cp?: number;
  mate?: number;
  depth: number;
};
export type Step = { san: string; uci: string; fen: string };
export type Study = {
  startFen: string;
  steps: Step[];
  title: string;
  result: string;
};
export function parseGame(text: string): Study {
  if (!text.trim() || text.length > 100000) throw Error("PGN");
  const game = new Chess();
  game.loadPgn(text.trim());
  const history = game.history({ verbose: true });
  if (!history.length || history.some((m) => m.san === "--"))
    throw Error("PGN");
  const { White, Black, Result } = game.getHeaders();
  return {
    startFen: history[0]?.before ?? START_FEN,
    steps: history.map((m) => ({ san: m.san, uci: m.lan, fen: m.after })),
    title: [White, Black].map((n) => (n && n !== "?" ? n : "?")).join(" / "),
    result: Result || "*",
  };
}
export function score(line: Line) {
  return line.mate !== undefined
    ? Math.sign(line.mate) * 10000
    : (line.cp ?? 0);
}
export function display(line: Line) {
  if (line.mate !== undefined) return "M" + line.mate;
  return (score(line) > 0 ? "+" : "") + (score(line) / 100).toFixed(2);
}
export function grade(before: Line, after: Line, step: Step) {
  if (before.uci[0] === step.uci) return 0;
  const sign = step.fen.split(" ")[1] === "b" ? 1 : -1;
  const loss =
    sign * (Math.tanh(score(before) / 500) - Math.tanh(score(after) / 500));
  return loss > 0.6 ? 4 : loss > 0.28 ? 3 : loss > 0.12 ? 2 : 1;
}
export function terminalLine(game: Chess): Line | undefined {
  const mate = game.isCheckmate();
  if (
    !mate &&
    !game.isStalemate() &&
    !game.isInsufficientMaterial() &&
    Number(game.fen().split(" ")[4]) < 150
  )
    return;
  return {
    uci: [],
    san: [],
    depth: 0,
    ...(mate ? { mate: game.turn() === "w" ? -1 : 1 } : { cp: 0 }),
  };
}
