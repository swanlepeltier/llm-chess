import { Chess } from "chess.js";
import { describe, expect, it, vi } from "vitest";
import { START_FEN } from "@/lib/chess";
import { installedBinary } from "@/lib/engine/store";
import { POST } from "./route";

const start = { startFen: START_FEN, moves: [], deep: false };
const mate = "8/8/8/8/8/5kq1/8/7K b - - 0 1";

function analyze(body: unknown, signal?: AbortSignal) {
  return POST(new Request("http://localhost/api/study/analyze", {
    method: "POST", body: JSON.stringify(body), signal,
  }));
}

it.each([
  null,
  { ...start, startFen: `${START_FEN}\nquit` },
  { ...start, startFen: "8/8/8/8/8/5k2/6q1/7K b - - 0 1" },
  { ...start, moves: ["e4"] },
  { ...start, moves: ["e2e5"] },
  { ...start, moves: ["e2e4q"] },
  { ...start, startFen: "4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1", moves: ["e5d6"] },
  { ...start, moves: ["e2e4\n"] },
  { ...start, deep: "true" },
])("rejects malformed position input: %j", async (body) => {
  const res = await analyze(body);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: expect.any(String) });
});

it("applies the existing API authentication guard", async () => {
  vi.stubEnv("LLM_CHESS_ACCESS_TOKEN", "study-test-token");
  try {
    expect((await analyze(start)).status).toBe(401);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("returns no lines for a checkmated position", async () => {
  const res = await analyze({ ...start, startFen: "8/8/8/8/8/5k2/6q1/7K w - - 1 2" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ lines: [] });
});

it("returns a readable error without an installed Stockfish", async () => {
  vi.stubEnv("LLM_CHESS_ENGINES_DIR", "/dev/null");
  try {
    const res = await analyze(start);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: expect.stringContaining("not installed") });
  } finally {
    vi.unstubAllEnvs();
  }
});

describe.skipIf(!installedBinary("stockfish"))("installed Stockfish", () => {
  it.each([false, true])("returns three distinct legal ranked variations after history replay (deep=%s)", async (deep) => {
    const res = await analyze({ ...start, deep, moves: ["e2e4", "c7c5"] });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    const { lines } = body;
    expect(lines).toHaveLength(3);
    expect(new Set(lines.map(({ uci }: { uci: string[] }) => uci[0])).size).toBe(3);
    expect(new Set(lines.map(({ depth }: { depth: number }) => depth)).size).toBe(1);
    for (const line of lines) {
      const game = new Chess();
      game.move("e4");
      game.move("c5");
      expect(line.depth).toBeGreaterThan(0);
      expect(Number.isInteger(line.cp)).toBe(true);
      expect(line.uci.length).toBeGreaterThan(0);
      expect(line.uci.map((uci: string) => game.move(uci).san)).toEqual(line.san);
    }
  }, 12_000);

  it("reports a Black mate in one as a negative White-POV mate", async () => {
    const res = await analyze({ ...start, startFen: mate });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.lines[0]).toMatchObject({ mate: -1, san: [expect.stringMatching(/#$/)] });
    expect(body.lines[0]).not.toHaveProperty("cp");
  });

  it("returns only one variation when the root has one legal move", async () => {
    const res = await analyze({ ...start, startFen: "7k/8/8/8/8/8/3q4/K7 w - - 0 1" });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].uci[0]).toBe("a1b1");
  });

  it("handles a pre-aborted request without starting a search", async () => {
    const res = await analyze(start, AbortSignal.abort());
    expect(res.status).toBe(499);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });
});
it('offers no continuation after fivefold repetition',async()=>{
 const moves=Array(4).fill(['g1f3','g8f6','f3g1','f6g8']).flat();
 expect(await (await analyze({...start,moves})).json()).toEqual({lines:[]});
});
it('rejects study moves after automatic repetition', async()=>{
 const moves=Array(4).fill(['g1f3','g8f6','f3g1','f6g8']).flat();
 expect((await analyze({...start,moves:[...moves,'e2e4']})).status).toBe(400);
});
