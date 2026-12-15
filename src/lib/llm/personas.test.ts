import { describe, expect, it } from "vitest";
import { legalMoves, START_FEN } from "@/lib/chess";
import { getPersona } from "@/lib/personas";
import { buildSystemPrompt, buildUserPrompt } from "./prompt";
import { rankCandidates } from "./candidates";
import { normalizeMoveRequest } from "./request";

function request(persona: unknown, fen = START_FEN) {
  const result = normalizeMoveRequest({
    fen,
    player: { llm: { model: "test", persona, commentaryLanguage: "French" } },
  });
  if (!result.ok) throw new Error(result.error);
  return result.request;
}

function rank(fen: string, persona: unknown) {
  return rankCandidates(fen, legalMoves(fen), 0, getPersona(persona));
}

describe("playing personalities", () => {
  it("preserves a valid selection and defaults old or unknown configurations safely", () => {
    expect(request("spark").player.llm.persona).toBe("spark");
    expect(request(undefined).player.llm.persona).toBe("compass");
    expect(request("__proto__").player.llm.persona).toBe("compass");
  });

  it("changes both actual candidate ordering and the voice prompt without changing the commentary language", () => {
    const spark = request("spark");
    const mason = request("mason");
    const firstSpark = rank(START_FEN, "spark")[0].move.san;
    const firstMason = rank(START_FEN, "mason")[0].move.san;
    expect(firstSpark).not.toBe(firstMason);
    expect(buildUserPrompt(spark)).toContain(`1. ${firstSpark} (`);
    expect(buildUserPrompt(mason)).toContain(`1. ${firstMason} (`);
    expect(buildSystemPrompt(spark.player)).toContain(getPersona("spark").voice);
    expect(buildSystemPrompt(mason.player)).toContain(getPersona("mason").voice);
    expect(buildSystemPrompt(mason.player)).toContain("French");
  });

  it("keeps the complete legal move list regardless of rank or personality", () => {
    const ranked = rank(START_FEN, "spark").map(({ move }) => move.uci);
    expect(ranked.sort()).toEqual(legalMoves(START_FEN).map((move) => move.uci).sort());
    expect(new Set(ranked).size).toBe(ranked.length);
  });

  it("puts immediate mate above all style preferences", () => {
    const position = "7k/8/5KQ1/8/8/8/8/8 w - - 0 1";
    for (const persona of ["compass", "spark", "mason"]) {
      expect(rank(position, persona)[0].move.san).toMatch(/#$/);
    }
  });

  it("does not rank a move that allows immediate mate above a defense", () => {
    const position = "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR w KQkq - 0 3";
    const ranked = rank(position, "spark");
    expect(ranked.some(({ reply }) => reply === "Qh4#")).toBe(true);
    expect(ranked[0].reply ?? "").not.toMatch(/#$/);
  });
});
