import { Chess } from "chess.js";
import { START_FEN, statusOf } from "./chess";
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
// Count positions before each actual move. The final position can be a draw,
// but a study must not include any further moves after an automatic result.
export function studyReplayGuard() {
  const counts = new Map<string, number>();
  return (fen: string) => {
    const fields = fen.split(" ");
    const key = fields.slice(0, 4).join(" ");
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (
      count >= 5 ||
      Number(fields[4]) >= 150 ||
      new Chess(fen).isInsufficientMaterial()
    )
      throw Error("Move after automatic draw");
  };
}
export function parseGame(text: string): Study {
  if (!text.trim() || text.length > 100000) throw Error("PGN");
  const game = new Chess();
  // chess.js rejects escaped quotes inside tag values. Preserve player names
  // separately and only simplify the headers submitted to its parser.
  const names = new Map<string, string>();
  const pgn = text.trim();
  // A brace comment in the movetext may itself contain tag-shaped lines.
  const firstMoveLine = pgn.search(/^[ \t]*[^\s\[]/m);
  const boundary = firstMoveLine < 0 ? pgn.length : firstMoveLine;
  const headers = pgn
    .slice(0, boundary)
    .replace(
      /^\[(\w+)\s+"((?:[^"\\\r\n]|\\["\\])*)"\]\s*$/gm,
      (tag, key, value: string) => {
        if (!value.includes("\\")) return tag;
        names.set(key, value.replace(/\\(["\\])/g, "$1"));
        return tag.replace(value, () => value.replace(/\\"/g, "’"));
      },
    );
  game.loadPgn(headers + pgn.slice(boundary));
  const history = game.history({ verbose: true });
  const check = studyReplayGuard();
  for (const move of history) check(move.before);
  if (!history.length || history.some((m) => m.san === "--"))
    throw Error("PGN");
  const { White, Black, Result } = game.getHeaders();
  return {
    startFen: history[0]?.before ?? START_FEN,
    steps: history.map((m) => ({ san: m.san, uci: m.lan, fen: m.after })),
    title: [names.get("White") || White, names.get("Black") || Black]
      .map((n) => (n && n !== "?" ? n : "?"))
      .join(" / "),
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
    Number(game.fen().split(" ")[4]) < 150 &&
    !(
      game.isThreefoldRepetition() &&
      statusOf(
        game.fen(),
        game.history(),
        game.history({ verbose: true })[0]?.before,
      ).over
    )
  )
    return;
  return {
    uci: [],
    san: [],
    depth: 0,
    ...(mate ? { mate: game.turn() === "w" ? -1 : 1 } : { cp: 0 }),
  };
}
