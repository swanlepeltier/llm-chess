import type { EngineReport } from "@/lib/types";

/** UCI scores are from the side to move; the UI always shows White's view. */
export function normalizeScore(
  score: EngineReport["score"],
  side: "w" | "b",
): EngineReport["score"] {
  if (!score || side === "w") return score;
  return { type: score.type, value: -score.value };
}
