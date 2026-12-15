import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkStills, pictureCheckOn, verdictOn } from "./check";

const still = Buffer.from("a picture");
const answer = (scores: object) => new Response(JSON.stringify({ results: [{ category_scores: { sexual: 0, "violence/graphic": 0, ...scores } }] }), { status: 200 });

describe("what to make of the scores", () => {
  it("lets an ordinary picture through", () => {
    expect(verdictOn([{ sexual: 0.01, violence: 0.02 }])).toEqual({ is: "fine" });
  });
  it("refuses nudity, gore and self-harm", () => {
    expect(verdictOn([{ sexual: 0.95 }])).toEqual({ is: "refused", concern: "sexual" });
    expect(verdictOn([{ "violence/graphic": 0.9 }])).toEqual({ is: "refused", concern: "gore" });
    expect(verdictOn([{ "self-harm/instructions": 0.9 }])).toEqual({ is: "refused", concern: "self-harm" });
  });
  it("lets the news in: a war scene that isn't gore (OpenAI's own example)", () => {
    expect(verdictOn([{ sexual: 2.3e-7, "self-harm": 0.001, violence: 0.8599, "violence/graphic": 0.377 }])).toEqual({ is: "fine" });
  });
  it("sends what it isn't sure of to the moderators", () => {
    expect(verdictOn([{ sexual: 0.4 }])).toEqual({ is: "unsure", concern: "sexual" });
  });
  it("goes by the worst still, and a refusal over a doubt", () => {
    expect(verdictOn([{ sexual: 0.01 }, { sexual: 0.99 }])).toEqual({ is: "refused", concern: "sexual" });
    expect(verdictOn([{ sexual: 0.4, "violence/graphic": 0.9 }])).toEqual({ is: "refused", concern: "gore" });
  });
});

describe("asking", () => {
  beforeEach(() => { vi.stubEnv("OPENAI_API_KEY", "test"); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("is off without a key", () => {
    expect(pictureCheckOn()).toBe(true);
    vi.stubEnv("OPENAI_API_KEY", " ");
    expect(pictureCheckOn()).toBe(false);
  });
  it("sends the picture and nothing about anybody", async () => {
    const ask = vi.fn(async (...sent: [string, RequestInit]) => (void sent, answer({})));
    vi.stubGlobal("fetch", ask);
    expect(await checkStills([still])).toEqual({ is: "fine" });
    expect(JSON.parse(ask.mock.calls[0][1].body as string)).toEqual({
      model: "omni-moderation-latest",
      input: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${still.toString("base64")}` } }],
    });
  });
  it("asks again when the first answer fails", async () => {
    const ask = vi.fn().mockResolvedValueOnce(new Response("busy", { status: 429 })).mockResolvedValueOnce(answer({ sexual: 0.9 }));
    vi.stubGlobal("fetch", ask);
    expect(await checkStills([still])).toEqual({ is: "refused", concern: "sexual" });
  });
  it("has no verdict, not a pass, when there is no answer", async () => {
    for (const broken of [async () => new Response("no", { status: 500 }), async () => { throw new Error("down"); }, async () => new Response("{}", { status: 200 })]) {
      vi.stubGlobal("fetch", vi.fn(broken));
      expect(await checkStills([still])).toBeNull();
    }
    expect(await checkStills([])).toBeNull();
  });
});
