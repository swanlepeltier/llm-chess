import { Chess } from "chess.js";
import { describe, expect, it, vi } from "vitest";
import { START_FEN } from "@/lib/chess";
import { searchBestMove } from "@/lib/engine/uci";
import { POST } from "./route";

vi.mock("@/lib/engine/store", () => ({
  requireEngineBinary: () => ({ id: "stockfish", name: "Stockfish", binary: "engine" }),
}));
vi.mock("@/lib/engine/uci", () => ({
  searchBestMove: vi.fn(async () => ({ bestmove: "e2e4", info: { pv: [] } })),
}));

function request(fen: string, pgn: string) {
  return new Request("http://localhost/api/engine/move", {
    method: "POST",
    body: JSON.stringify({ fen, pgn, engine: { id: "stockfish" } }),
  });
}

const game = new Chess();
for (const san of ["Nf3", "Nf6", "Ng1", "Ng8"]) game.move(san);

describe("engine move history", () => {
  it("supplies the root and all validated SAN moves as UCI, even for a repeated board", async () => {
    const req = request(game.fen(), "1. Nf3 Nf6 2. Ng1 Ng8");
    expect((await POST(req)).status).toBe(200);
    expect(searchBestMove).toHaveBeenLastCalledWith(
      "engine", START_FEN, expect.any(Object), req.signal, ["g1f3", "g8f6", "f3g1", "f6g8"],
    );
  });

  it("falls back to the current FEN when history disagrees with the halfmove clock", async () => {
    const req = request(START_FEN, "1. Nf3 Nf6 2. Ng1 Ng8");
    expect((await POST(req)).status).toBe(200);
    expect(searchBestMove).toHaveBeenLastCalledWith("engine", START_FEN, expect.any(Object), req.signal, []);
  });
});
