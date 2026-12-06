import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickClaims } from "./check";

/* Gemini, in memory: each call answers with the next reply in line and
   notes which model was asked and what generationConfig came with it. */
function fakeGemini(replies: Array<(model: string) => Response | Promise<Response>>) {
  const asked: Array<{ model: string; config: Record<string, unknown> }> = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const model = /models\/([^:]+):generateContent/.exec(String(input))![1];
    asked.push({ model, config: JSON.parse(String(init?.body)).generationConfig });
    const next = replies.shift();
    if (!next) throw new Error("no reply left");
    return next(model);
  });
  vi.stubGlobal("fetch", fetcher);
  return asked;
}
const answer = (text: string) => () => Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
const claims = answer('{"claims":[{"line":1,"last_line":1,"quote":"a b","claim":"A claim.","search":["X"]}]}');
const opts = { motion: "m", when: "2026-11-16", transcript: "[0] 0:01 Ada: a b", budget: 3 };
const plenty = () => 200_000;

beforeEach(() => { process.env.GEMINI_API_KEY = "test-key"; });
afterEach(() => { vi.unstubAllGlobals(); });

describe("asking Gemini", () => {
  it("asks for low thinking, so an answer doesn't spend the whole request thinking", async () => {
    const asked = fakeGemini([claims]);
    const { raw, model } = await pickClaims(opts, plenty);
    expect((raw as { claims: unknown[] }).claims).toHaveLength(1);
    expect(model).toBe("gemini-flash-latest");
    expect(asked[0].config.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("asks again without the setting when a model won't take it, and remembers", async () => {
    const asked = fakeGemini([
      () => new Response('{"error":{"message":"Thinking level is not supported for this model."}}', { status: 400 }),
      claims,
      claims,
    ]);
    await pickClaims(opts, plenty);
    await pickClaims(opts, plenty);
    expect(asked.map((a) => "thinkingConfig" in a.config)).toEqual([true, false, false]);
  });

  it("goes to the fallback model when a request runs out of time", async () => {
    const asked = fakeGemini([
      () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); },
      claims,
    ]);
    const { model } = await pickClaims(opts, plenty);
    expect(asked.map((a) => a.model)).toEqual(["gemini-flash-latest", "gemini-3.6-flash"]);
    expect(model).toBe("gemini-3.6-flash");
  });

  it("still fails on any other 400", async () => {
    fakeGemini([() => new Response('{"error":{"message":"Invalid JSON payload"}}', { status: 400 })]);
    await expect(pickClaims(opts, plenty)).rejects.toThrow(/gemini_400/);
  });
});
