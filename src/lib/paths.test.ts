import { describe, expect, it } from "vitest";
import { displayPath } from "./paths";

describe("displayPath", () => {
  it("replaces the home directory with a tilde", () => {
    expect(displayPath("/home/alice/.local/share/llm-chess/engines", "/home/alice")).toBe(
      "~/.local/share/llm-chess/engines",
    );
    expect(displayPath("/home/alice", "/home/alice")).toBe("~");
  });

  it("leaves paths outside the home directory alone", () => {
    expect(displayPath("/engines", "/home/alice")).toBe("/engines");
    expect(displayPath("/srv/engines", "/home/alice")).toBe("/srv/engines");
  });

  it("does not rewrite a sibling directory with the same prefix", () => {
    expect(displayPath("/home/alice2/engines", "/home/alice")).toBe("/home/alice2/engines");
  });
});
