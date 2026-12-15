import { afterEach, describe, expect, it, vi } from "vitest";
import { START_FEN } from "@/lib/chess";
import type { AgentEvent } from "@/lib/types";
import { runMoveAgent } from "./agent";
import { normalizeMoveRequest } from "./request";
import type { ProviderMessage, ProviderToolCall } from "./openai";

function request() {
  const result = normalizeMoveRequest({
    fen: START_FEN,
    player: { llm: { model: "test", docsAccess: true, openingBook: false } },
    connection: { baseUrl: "http://localhost/v1" },
  });
  if (!result.ok) throw new Error(result.error);
  return result.request;
}

function provider(reply: (round: number) => { content?: unknown; tool_calls?: ProviderToolCall[] }) {
  const payloads: { tools?: unknown[]; messages: ProviderMessage[]; response_format?: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    payloads.push(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: reply(payloads.length) }] });
  }));
  return payloads;
}

function tool(id: string, name = "search_chess_theory"): ProviderToolCall {
  return { id, type: "function", function: { name, arguments: '{"query":"fork"}' } };
}

async function turn(req = request()) {
  const events: AgentEvent[] = [];
  await runMoveAgent(req, (event) => events.push(event), new AbortController().signal);
  return events;
}

describe("runMoveAgent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects an illegal move and explicitly requests an exact legal SAN without tools", async () => {
    const payloads = provider((round) => ({ content: round === 1 ? '{"move":"Qh8"}' : '{"move":"Nf3"}' }));
    const events = await turn();
    expect(payloads).toHaveLength(2);
    expect(payloads[1].tools).toBeUndefined();
    expect(payloads[1].response_format).toBeDefined();
    const correction = payloads[1].messages.at(-1)?.content;
    expect(correction).toContain("LEGAL MOVES");
    expect(correction).toContain("Nf3");
    expect(events.at(-1)).toMatchObject({ type: "decision", san: "Nf3", uci: "g1f3" });
  });

  it("pairs every call recorded in the transcript with one result even when the model exceeds its budget", async () => {
    const calls = Array.from({ length: 40 }, (_, index) => tool(`call_${index}`));
    const payloads = provider((round) => round === 1 ? { tool_calls: calls } : { content: '{"move":"d4"}' });
    const events = await turn();
    expect(payloads).toHaveLength(2);
    const assistantCalls = payloads[1].messages.flatMap((message) => message.tool_calls ?? []);
    expect(assistantCalls.length).toBeGreaterThan(0);
    expect(assistantCalls.length).toBeLessThan(calls.length);
    expect(payloads[1].messages.filter((message) => message.role === "tool").map((message) => message.tool_call_id))
      .toEqual(assistantCalls.map((call) => call.id));
    expect(payloads[1].tools).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: "decision", san: "d4" });
  });

  it("reserves a tool-free completion after bounded tool rounds", async () => {
    const payloads = provider((round) => round <= 3 ? { tool_calls: [tool(`call_${round}`)] } : { content: '{"move":"d4"}' });
    const events = await turn();
    expect(payloads).toHaveLength(4);
    expect(payloads[3].tools).toBeUndefined();
    expect(payloads[3].response_format).toBeDefined();
    expect(payloads[3].messages.at(-1)).toMatchObject({ role: "user" });
    expect(events.at(-1)).toMatchObject({ type: "decision", san: "d4" });
  });

  it("does not execute unadvertised tools or accept a move bundled with tool calls", async () => {
    const payloads = provider(() => ({ content: '{"move":"a3"}', tool_calls: [tool("bad", "get_opening_book")] }));
    const events = await turn();
    expect(payloads).toHaveLength(4);
    expect(payloads.slice(1).every((payload) => !payload.tools)).toBe(true);
    expect(events.some((event) => event.type === "tool")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "decision", san: expect.not.stringMatching(/^a3$/), fallback: true });
  });

  it("plays a flagged legal fallback after the initial answer and two bad corrections", async () => {
    const payloads = provider(() => ({ content: '{"move":"Ka8"}' }));
    const events = await turn();
    expect(payloads).toHaveLength(3);
    const decision = events.at(-1);
    expect(decision).toMatchObject({ type: "decision", comment: "", fallback: true });
    expect(decision?.type === "decision" && request().legalMoves.some((move) => move.uci === decision.uci)).toBe(true);
  });

  it("uses the chosen style to break fallback ties without offering tools when disabled", async () => {
    const payloads = provider(() => ({ content: "??" }));
    const req = request();
    req.player.llm.docsAccess = false;
    req.player.llm.persona = "spark";
    const spark = (await turn(req)).at(-1);
    req.player.llm.persona = "mason";
    const mason = (await turn(req)).at(-1);
    expect(payloads.every((payload) => !payload.tools)).toBe(true);
    expect(spark).toMatchObject({ type: "decision", fallback: true });
    expect(mason).toMatchObject({ type: "decision", fallback: true });
    expect(spark).not.toEqual(mason);
  });

  it("retries instead of crashing on a malformed final message", async () => {
    const payloads = provider((round) => round === 1
      ? { content: { move: "Qh8" } }
      : { content: '{"move":"d4"}' });
    const events = await turn();
    expect(payloads).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "decision", san: "d4" });
  });
});
