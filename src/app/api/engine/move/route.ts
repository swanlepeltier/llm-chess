/**
 * POST /api/engine/move: one move from a classic UCI engine.
 *
 * The engine runs on the server (a browser tab cannot spawn Stockfish), reads
 * the position as FEN, and answers a `bestmove`. We convert it to SAN with
 * chess.js so the UI can reuse the same move pipeline as the models.
 */
import { enginePosition, gameEngineHistory, playUciMove } from "@/lib/engine/position";
import { requireEngineBinary } from "@/lib/engine/store";
import { normalizeScore } from "@/lib/engine/score";
import { searchBestMove } from "@/lib/engine/uci";
import type { EngineMoveRequest, EngineMoveResponse } from "@/lib/types";
import { guardRequest } from "@/lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, number));
}

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;

  let body: EngineMoveRequest;
  try {
    body = (await request.json()) as EngineMoveRequest;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body.fen !== "string" || !body.fen.trim()) {
    return Response.json({ error: "Missing FEN." }, { status: 400 });
  }

  let position;
  try {
    position = enginePosition(body.fen);
  } catch {
    return Response.json({ error: "Illegal position." }, { status: 400 });
  }
  if (position.moves().length === 0) {
    return Response.json({ error: "No legal move in this position." }, { status: 400 });
  }

  const config = body.engine ?? { id: "", movetime: 1200, depth: 0, elo: 0, threads: 1, hashMb: 64 };
  let engine: { id: string; name: string; binary: string };
  try {
    engine = requireEngineBinary(config.id);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Engine not installed." },
      { status: 409 },
    );
  }

  const startedAt = Date.now();
  try {
    const history = gameEngineHistory(body.pgn, position);
    const result = await searchBestMove(
      engine.binary,
      history.fen,
      {
        movetime: clamp(config.movetime, 50, 60_000, 1200),
        depth: clamp(config.depth, 0, 60, 0),
        elo: clamp(config.elo, 0, 3500, 0),
        threads: clamp(config.threads, 1, 128, 1),
        hashMb: clamp(config.hashMb, 1, 8192, 64),
      },
      request.signal,
      history.moves,
    );

    // The engine's score is from the root side to move, not after our move.
    const rootSide = position.turn();
    const move = playUciMove(position, result.bestmove);

    const payload: EngineMoveResponse = {
      uci: move.from + move.to + (move.promotion ?? ""),
      san: move.san,
      report: {
        name: engine.name,
        depth: result.info.depth,
        score: normalizeScore(result.info.score, rootSide),
        pv: result.info.pv.slice(0, 12),
        nodes: result.info.nodes,
        nps: result.info.nps,
      },
      elapsedMs: Date.now() - startedAt,
    };
    return Response.json(payload);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "The engine failed." },
      { status: 502 },
    );
  }
}
