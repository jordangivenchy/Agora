import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askAgain, recordRetryDelay, RECORD_RETRY_MS, within } from "./askAgain";

describe("askAgain", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives the first answer when there is one", async () => {
    const ask = vi.fn().mockResolvedValue("yes");
    await expect(askAgain(ask)).resolves.toBe("yes");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("asks once more after a failure", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("fetch failed")).mockResolvedValue(["recorder"]);
    const answer = askAgain(ask, { waitMs: 250 });
    await vi.advanceTimersByTimeAsync(250);
    await expect(answer).resolves.toEqual(["recorder"]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks once more when the first never answers", async () => {
    const ask = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue("late but here");
    const answer = askAgain(ask, { limitMs: 4000, waitMs: 250 });
    await vi.advanceTimersByTimeAsync(4250);
    await expect(answer).resolves.toBe("late but here");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("gives up with the last failure", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("first")).mockRejectedValue(new Error("second"));
    const answer = askAgain(ask, { waitMs: 10 });
    const caught = answer.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(10);
    await expect(caught).resolves.toBe("second");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks no more often than it is told to", async () => {
    const ask = vi.fn().mockRejectedValue(new Error("down"));
    const caught = askAgain(ask, { tries: 1 }).catch((e: Error) => e.message);
    await expect(caught).resolves.toBe("down");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("within", () => {
  it("fails an answer that takes too long, and says how long it waited", async () => {
    vi.useFakeTimers();
    const caught = within(new Promise(() => {}), 4000).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(4000);
    await expect(caught).resolves.toBe("no answer in 4000 ms");
    vi.useRealTimers();
  });

  it("leaves no timer behind once answered", async () => {
    vi.useFakeTimers();
    await expect(within(Promise.resolve(1), 4000)).resolves.toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe("recordRetryDelay", () => {
  it("starts soon and settles at a quarter minute", () => {
    expect(recordRetryDelay(0)).toBe(1500);
    expect(recordRetryDelay(RECORD_RETRY_MS.length - 1)).toBe(15000);
  });

  it("never waits less than the time before", () => {
    for (let i = 1; i < RECORD_RETRY_MS.length; i++) {
      expect(RECORD_RETRY_MS[i]).toBeGreaterThanOrEqual(RECORD_RETRY_MS[i - 1]);
    }
  });

  it("stops after its last try", () => {
    expect(recordRetryDelay(RECORD_RETRY_MS.length)).toBeNull();
    expect(recordRetryDelay(-1)).toBeNull();
  });

  it("keeps asking for about a minute and a half in all", () => {
    const total = RECORD_RETRY_MS.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(60_000);
    expect(total).toBeLessThanOrEqual(120_000);
  });
});
