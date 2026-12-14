import { afterEach, describe, expect, it } from "vitest";
import { feedState, newsProvider, topicFor } from "./news";

describe("what the news page is being given", () => {
  const stories = [
    { headline: "a", publishedAt: "2026-12-11T17:30:13Z", motions: [{ shape: "policy", text: "Should it?" }] },
    { headline: "b", publishedAt: "2026-12-13T06:34:05Z", motions: [] },
    { headline: "c", publishedAt: null },
    { headline: "d", publishedAt: "not a date" },
  ];
  it("says how many stories, how many carry questions, and how old the newest is", () => {
    expect(feedState({ sample: false, stories }, "2026-12-14T04:04:00Z")).toEqual({
      sample: false,
      stories: 4,
      withQuestions: 1,
      fetchedAt: "2026-12-14T04:04:00Z",
      newestStoryAt: "2026-12-13T06:34:05.000Z",
    });
  });
  it("says so when the feed is the sample, which the page will not draw", () => {
    expect(feedState({ sample: true, stories: [{ headline: "s1", publishedAt: null }] }, null)).toEqual({
      sample: true, stories: 1, withQuestions: 0, fetchedAt: null, newestStoryAt: null,
    });
  });
  it("has nothing to say about something that isn't a feed", () => {
    for (const junk of [null, undefined, "feed", {}, { stories: "none" }]) expect(feedState(junk, null)).toBeNull();
  });
});

describe("the provider asked first", () => {
  const KEYS = ["NEWSDATA_API_KEY", "GNEWS_API_KEY", "PARTICLE_API_KEY"] as const;
  const before = KEYS.map((k) => process.env[k]);
  afterEach(() => { KEYS.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }); });
  it("is the first key set, in the order the feed tries them", () => {
    KEYS.forEach((k) => delete process.env[k]);
    expect(newsProvider()).toBeNull();
    process.env.PARTICLE_API_KEY = "x";
    expect(newsProvider()).toBe("particle.news");
    process.env.GNEWS_API_KEY = "x";
    expect(newsProvider()).toBe("gnews.io");
    process.env.NEWSDATA_API_KEY = "x";
    expect(newsProvider()).toBe("newsdata.io");
  });
});

describe("topicFor", () => {
  it("files a story under one of the site's fields", () => {
    expect(["politics", "business", "technology", "science", "sports", "entertainment", "world", null, undefined].map(topicFor)).toEqual([
      "politics-law", "economics", "science-tech", "science-tech", "sports", "culture", "foreign-policy", "foreign-policy", "foreign-policy",
    ]);
  });
});
