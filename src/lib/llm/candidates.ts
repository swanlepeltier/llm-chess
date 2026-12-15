import { Chess } from "chess.js";
import type { getPersona } from "@/lib/personas";
import type { LegalMove } from "@/lib/types";

const MATERIAL: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900 };
const CORE = /^[de][45]$/;
const INNER = /^[c-f][3-6]$/;

function materialGain(move: Pick<LegalMove, "captured" | "promotion">): number {
  return (move.captured ? MATERIAL[move.captured] : 0) + (move.promotion ? MATERIAL[move.promotion] - MATERIAL.p : 0);
}

interface Candidate {
  move: LegalMove;
  /** An immediate material-winning or mating reply to examine, not a principal variation. */
  reply?: string;
  notes: string[];
  score: number;
}

/** Lightweight ordering only: material on the move and one reply, then style.
 * The model is still free to calculate and select any legal move. */
export function rankCandidates(
  fen: string,
  legal: LegalMove[],
  ply: number,
  { weights }: ReturnType<typeof getPersona>,
): Candidate[] {
  const game = new Chess(fen);
  const home = game.turn() === "w" ? "1" : "8";
  return legal.map((move): Candidate => {
    if (move.san.endsWith("#")) return { move, notes: ["checkmate"], score: 100_000 };

    const notes: string[] = [];
    let style = 0;
    if (move.san.endsWith("+")) {
      style += weights.check;
      notes.push("check");
    }
    if (move.captured) {
      style += weights.capture;
      notes.push(`captures ${move.captured}`);
    }
    if (move.promotion) notes.push(`promotes to ${move.promotion}`);
    if (move.san.startsWith("O-O")) {
      style += weights.castle;
      notes.push("castles");
    }
    if (CORE.test(move.to) || INNER.test(move.to)) {
      style += weights.center * (CORE.test(move.to) ? 2 : 1);
      notes.push("central square");
    }
    if (ply < 20 && /^[nb]$/.test(move.piece) && move.from.endsWith(home)) {
      style += weights.development;
      notes.push("develops a minor piece");
    }

    game.move(move.san, { strict: true });
    let reply: string | undefined;
    let risk = 0;
    for (const response of game.moves({ verbose: true })) {
      const loss = response.san.endsWith("#") ? 100_000 : materialGain(response);
      if (loss > risk) {
        risk = loss;
        reply = response.san;
      }
    }
    game.undo();
    if (reply) notes.push(`check reply ${reply}`);
    return { move, reply, notes, score: materialGain(move) - risk + style };
  }).sort((a, b) => b.score - a.score || a.move.uci.localeCompare(b.move.uci, "en"));
}
