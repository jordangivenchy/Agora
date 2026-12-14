import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Gemini, in memory: each call answers with the next reply in line and
   notes the generationConfig it was sent. */
function fakeGemini(replies: Array<() => Response>) {
  const asked: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    asked.push(JSON.parse(String(init?.body)).generationConfig);
    const next = replies.shift();
    if (!next) throw new Error("no reply left");
    return next();
  }));
  return asked;
}
const says = (...parts: Array<{ text: string; thought?: boolean }>) => () =>
  Response.json({ candidates: [{ content: { parts }, finishReason: "STOP" }] });

/* A fresh copy each time: the module remembers which models refuse the thinking setting. */
async function provider() {
  vi.resetModules();
  return import("./provider");
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.ANTHROPIC_API_KEY;
});
afterEach(() => { vi.unstubAllGlobals(); });

const ask = { system: "s", history: [], question: "q" };

describe("asking Gemini for JSON", () => {
  it("asks for JSON and short thinking, and leaves the thinking out of the answer", async () => {
    const asked = fakeGemini([says({ text: "hmm", thought: true }, { text: "[]" })]);
    const { generateAnswer } = await provider();
    const got = await generateAnswer({ ...ask, json: true, maxOutputTokens: 2048 });
    expect(got.answer).toBe("[]");
    expect(asked[0]).toEqual({ maxOutputTokens: 2048, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } });
  });
  it("asks again without the thinking setting when the model won't take it, and remembers", async () => {
    const refuses = () => new Response('{"error":{"message":"Thinking level is not supported for this model."}}', { status: 400 });
    const asked = fakeGemini([refuses, says({ text: "[1]" }), says({ text: "[2]" })]);
    const { generateAnswer } = await provider();
    expect((await generateAnswer({ ...ask, json: true })).answer).toBe("[1]");
    expect((await generateAnswer({ ...ask, json: true })).answer).toBe("[2]");
    expect(asked.map((c) => "thinkingConfig" in c)).toEqual([true, false, false]);
  });
  it("sends an ordinary question exactly as before", async () => {
    const asked = fakeGemini([says({ text: "An answer." })]);
    const { generateAnswer } = await provider();
    expect((await generateAnswer(ask)).answer).toBe("An answer.");
    expect(asked[0]).toEqual({ maxOutputTokens: 1024 });
  });
});

describe("keeping to one provider", () => {
  it("does not fall through to the other when told to ask only one", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    fakeGemini([() => new Response("down", { status: 503 }), () => new Response("down", { status: 503 })]);
    const { generateAnswer, AllProvidersFailedError } = await provider();
    const failed = await generateAnswer({ ...ask, only: "gemini" }).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(AllProvidersFailedError);
    expect((failed as InstanceType<typeof AllProvidersFailedError>).causes.map((c) => c.provider)).toEqual(["gemini"]);
  });
  it("has nobody to ask when the one provider named has no key", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.ANTHROPIC_API_KEY = "test-key";
    const { generateAnswer, NoProviderConfiguredError } = await provider();
    await expect(generateAnswer({ ...ask, only: "gemini" })).rejects.toBeInstanceOf(NoProviderConfiguredError);
  });
});
