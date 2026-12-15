import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { START_FEN } from "@/lib/chess";
import { ENGINE_MANIFEST } from "./manifest";
import { installedBinary, maxDownloadBytes } from "./store";
import { engineEnv, searchBestMove } from "./uci";

describe("engineEnv", () => {
  it("does not forward server secrets to engine binaries", () => {
    const env = engineEnv({
      PATH: "/usr/bin",
      HOME: "/home/nextjs",
      LLM_CHESS_API_KEY: "server-secret",
      OPENROUTER_API_KEY: "another-secret",
      NODE_OPTIONS: "--inspect",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/nextjs" });
  });
});

describe("maxDownloadBytes", () => {
  it("allows headroom but caps oversized downloads", () => {
    const asset = ENGINE_MANIFEST.find((engine) => engine.id === "stockfish")!.assets["linux-x64"]!;
    const limit = maxDownloadBytes(asset);
    expect(limit).toBeGreaterThan(asset.sizeMb * 1024 * 1024);
    expect(limit).toBeLessThanOrEqual(512 * 1024 * 1024);
  });
});

describe("engine manifest", () => {
  it("pins a digest for every asset that has one upstream", () => {
    const missing = ENGINE_MANIFEST.flatMap((engine) =>
      Object.entries(engine.assets).map(([platform, asset]) => ({ engine: engine.id, platform, asset })),
    ).filter(({ asset }) => asset.sha256 && !/^[a-f0-9]{64}$/.test(asset.sha256));
    expect(missing).toEqual([]);
  });
});

const stockfish = installedBinary("stockfish");
it.skipIf(!stockfish)("searches after the supplied UCI history, not the start FEN", async () => {
  const result = await searchBestMove(stockfish!, START_FEN, { movetime: 100 }, undefined, ["e2e4"]);
  const afterWhiteMove = new Chess();
  afterWhiteMove.move("e4");
  expect(afterWhiteMove.moves({ verbose: true }).map((move) => move.lan)).toContain(result.bestmove);
});
