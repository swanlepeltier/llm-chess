import { describe, expect, it } from "vitest";
import { nextSquare } from "./board-nav";

describe("nextSquare", () => {
  it("moves up and right for White", () => {
    expect(nextSquare("e4", "ArrowUp", "w")).toBe("e5");
    expect(nextSquare("e4", "ArrowRight", "w")).toBe("f4");
    expect(nextSquare("e4", "ArrowDown", "w")).toBe("e3");
  });

  it("mirrors the movement for Black", () => {
    expect(nextSquare("e4", "ArrowUp", "b")).toBe("e3");
    expect(nextSquare("e4", "ArrowRight", "b")).toBe("d4");
  });

  it("clamps at the edges", () => {
    expect(nextSquare("a1", "ArrowDown", "w")).toBeNull();
    expect(nextSquare("h8", "ArrowUp", "w")).toBeNull();
  });

  it("ignores non-arrow keys", () => {
    expect(nextSquare("e4", "Enter", "w")).toBeNull();
  });
});
