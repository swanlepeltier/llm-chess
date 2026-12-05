import { describe, expect, it } from "vitest";
import { legalMoves, START_FEN } from "@/lib/chess";
import { matchMove } from "./agent";

const legal = legalMoves(START_FEN);

describe("matchMove", () => {
  it("accepts a SAN copied from a numbered move list", () => {
    expect(matchMove("1. e4", legal)?.san).toBe("e4");
    expect(matchMove("12...Nf3", legal)?.san).toBe("Nf3");
    expect(matchMove("1.e4", legal)?.san).toBe("e4");
  });

  it("tolerates markdown wrappers", () => {
    expect(matchMove("**e4**", legal)?.san).toBe("e4");
    expect(matchMove("`Nf3`", legal)?.san).toBe("Nf3");
  });
});
