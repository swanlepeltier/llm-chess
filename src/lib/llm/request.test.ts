import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeMoveRequest } from "./request";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fen: FEN,
    side: "w",
    player: {
      kind: "llm",
      label: "Model",
      llm: { model: "mock-model", maxTokens: 999_999, temperature: 9 },
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("normalizeMoveRequest", () => {
  it("fills optional narrative fields and clamps numbers", () => {
    const result = normalizeMoveRequest(body());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.pgn).toBe("");
    expect(result.request.recentComments).toEqual([]);
    expect(result.request.legalMoves).toHaveLength(20);
    expect(result.request.player.llm.maxTokens).toBe(32_000);
    expect(result.request.player.llm.temperature).toBe(2);
    expect(result.request.moveNumber).toBe(1);
  });

  it("ignores a client-supplied legal move list", () => {
    const result = normalizeMoveRequest(
      body({ legalMoves: [{ san: "Qh5", uci: "d1h5", from: "d1", to: "h5", piece: "q" }] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.legalMoves.map((move) => move.san)).toContain("e4");
    expect(result.request.legalMoves.map((move) => move.san)).not.toContain("Qh5");
  });

  it("falls back to LLM_CHESS_MODEL", () => {
    vi.stubEnv("LLM_CHESS_MODEL", "env-model");
    const input = body();
    (input.player as { llm: { model: string } }).llm.model = "";
    const result = normalizeMoveRequest(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.player.llm.model).toBe("env-model");
  });

  it("rejects an illegal FEN and a side mismatch", () => {
    expect(normalizeMoveRequest(body({ fen: "not-a-fen" })).ok).toBe(false);
    expect(normalizeMoveRequest(body({ side: "b" })).ok).toBe(false);
  });

  it("rejects non-model turns", () => {
    const input = body();
    (input.player as { kind: string }).kind = "engine";
    expect(normalizeMoveRequest(input)).toMatchObject({ ok: false });
  });

  it("sanitises commentary entries", () => {
    const result = normalizeMoveRequest(
      body({
        recentComments: [
          { side: "w", san: "e4", text: "A".repeat(900) },
          { side: "b", san: "e5", text: "" },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.recentComments).toHaveLength(1);
    expect(result.request.recentComments[0].text).toHaveLength(500);
  });
});
