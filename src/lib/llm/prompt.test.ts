import { describe, expect, it } from "vitest";
import { legalMoves } from "@/lib/chess";
import type { MoveRequest } from "@/lib/types";
import { buildUserPrompt, phaseOf, plyOf } from "./prompt";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MIDDLEGAME = "r1bq1rk1/pp3ppp/2nbpn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2Q1RK1 w - - 0 10";

function request(fen: string, moveNumber: number, pgn = ""): MoveRequest {
  return {
    fen,
    pgn,
    side: "w",
    moveNumber,
    legalMoves: legalMoves(fen),
    recentComments: [],
    connection: { baseUrl: "http://localhost/v1", apiKey: "k" },
    player: {
      kind: "llm",
      label: "Model",
      llm: {
        model: "m",
        temperature: 0.2,
        maxTokens: 512,
        reasoning: "off",
        docsAccess: false,
        openingBook: false,
        structuredOutput: "off",
        commentaryLanguage: "English",
      },
      engine: { id: "", movetime: 500, depth: 0, elo: 0, threads: 1, hashMb: 16 },
    },
  };
}

describe("phaseOf", () => {
  it("counts plies instead of reading history from a FEN", () => {
    expect(phaseOf(START, 0)).toBe("opening");
    expect(phaseOf(MIDDLEGAME, 18)).toBe("middlegame");
    expect(phaseOf("8/8/8/4k3/8/4K3/8/8 w - - 0 40", 78)).toBe("endgame");
    // A queen trade on move 4 is a middlegame, not an endgame.
    expect(phaseOf("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 5", 8)).toBe(
      "middlegame",
    );
  });

  it("derives plies from the move number and side", () => {
    expect(plyOf(1, "w")).toBe(0);
    expect(plyOf(1, "b")).toBe(1);
    expect(plyOf(10, "w")).toBe(18);
  });
});

describe("buildUserPrompt", () => {
  it("labels a move ten position as middlegame and numbers the moves", () => {
    const prompt = buildUserPrompt(request(MIDDLEGAME, 10, "1. d4 d5 2. c4 e6 3. Nc3 Nf6"));
    expect(prompt).toContain("Game phase: middlegame (ply 18)");
    expect(prompt).toContain("1. d4 d5 2. c4 e6 3. Nc3 Nf6");
    expect(prompt).not.toContain("Game phase: opening");
  });
});
