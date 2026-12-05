import { START_FEN } from "./chess";
import type { ChatEntry, MoveRecord } from "./types";

export interface RewoundGame {
  moves: MoveRecord[];
  entries: ChatEntry[];
  fen: string;
}

/**
 * Remove the last `plies` moves and the commentary bubbles that belong to
 * them. One bubble per model move means a two-ply take-back must drop two
 * bubbles, not one: this is the single place that rule lives.
 */
export function rewindGame(moves: MoveRecord[], entries: ChatEntry[], plies: number): RewoundGame {
  const keep = Math.max(0, moves.length - Math.max(0, plies));
  const sliced = moves.slice(0, keep);
  return {
    moves: sliced,
    entries: entries.filter((entry) => entry.ply <= keep),
    fen: sliced.at(-1)?.fenAfter ?? START_FEN,
  };
}
