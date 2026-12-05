import { describe, expect, it } from "vitest";
import { normalizeScore } from "./score";

describe("normalizeScore", () => {
  it("keeps White's score as-is", () => {
    expect(normalizeScore({ type: "cp", value: 31 }, "w")).toEqual({ type: "cp", value: 31 });
  });

  it("inverts a score reported for Black", () => {
    expect(normalizeScore({ type: "cp", value: 31 }, "b")).toEqual({ type: "cp", value: -31 });
    expect(normalizeScore({ type: "mate", value: 2 }, "b")).toEqual({ type: "mate", value: -2 });
  });

  it("passes missing scores through", () => {
    expect(normalizeScore(undefined, "b")).toBeUndefined();
  });
});
