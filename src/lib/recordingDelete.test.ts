import { describe, expect, it, vi } from "vitest";
import { STILL_SAVING_MS, canDeleteRecording, deleteRecordingNow, type DeletableRoom } from "./recordingDelete";
import type { HlsEnv } from "./recordingEgress";

const HOST = "11111111-1111-4111-8111-111111111111";
const ROOM_ID = "90dabdf2-c208-46c9-8417-b5070fba44a0";
const NOW = Date.UTC(2026, 11, 10, 18, 0, 0);
const room = (over: Partial<DeletableRoom> = {}): DeletableRoom => ({
  host_id: HOST,
  status: "ended",
  ended_at: new Date(NOW - 3_600_000).toISOString(),
  recording_url: "https://recordings.example/x/index.m3u8",
  recording_ended_at: new Date(NOW - 3_590_000).toISOString(),
  recording_deleted_at: null,
  ...over,
});

describe("who may delete a recording, and when", () => {
  it("lets the host delete their finished recording", () => {
    expect(canDeleteRecording(room(), HOST, NOW)).toEqual({ ok: true });
  });
  it("refuses anyone else, signed in or not", () => {
    expect(canDeleteRecording(room(), "someone-else", NOW)).toMatchObject({ ok: false, status: 403 });
    expect(canDeleteRecording(room(), null, NOW)).toMatchObject({ ok: false, status: 401 });
    expect(canDeleteRecording(room({ host_id: null }), "someone-else", NOW)).toMatchObject({ ok: false, status: 403 });
  });
  it("says so when there is no such room or no recording", () => {
    expect(canDeleteRecording(null, HOST, NOW)).toMatchObject({ ok: false, status: 404 });
    expect(canDeleteRecording(room({ recording_url: null }), HOST, NOW)).toMatchObject({ ok: false, status: 404 });
  });
  it("leaves a live room's recording alone", () => {
    expect(canDeleteRecording(room({ status: "live", ended_at: null, recording_ended_at: null }), HOST, NOW)).toMatchObject({ ok: false, status: 409 });
  });
  it("waits for a recording the recorder has not let go of", () => {
    const justEnded = room({ ended_at: new Date(NOW - 20_000).toISOString(), recording_ended_at: null });
    expect(canDeleteRecording(justEnded, HOST, NOW)).toMatchObject({ ok: false, status: 409 });
    /* A recorder that never said it finished does not hold the delete for ever. */
    expect(canDeleteRecording(justEnded, HOST, NOW + STILL_SAVING_MS)).toEqual({ ok: true });
  });
  it("treats one already deleted as done, for its host only", () => {
    const gone = room({ recording_url: null, recording_deleted_at: new Date(NOW - 1000).toISOString() });
    expect(canDeleteRecording(gone, HOST, NOW)).toEqual({ ok: false, gone: true });
    expect(canDeleteRecording(gone, "someone-else", NOW)).toMatchObject({ ok: false, status: 403 });
  });
});

/* The bucket and the database, as stand-ins that note what they are asked. */
const HLS: HlsEnv = { endpoint: "https://bucket.example", bucket: "recordings", accessKey: "test-key", secret: "test-secret", region: "auto" } as HlsEnv;
function standIns(opts: { files?: string[]; listFails?: boolean; forget?: boolean | Error } = {}) {
  const calls: string[] = [];
  let files = opts.files ?? [`${ROOM_ID}/index.m3u8`, `${ROOM_ID}/seg_0.ts`];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (opts.listFails) return new Response("nope", { status: 500 });
    if ((init?.method ?? "GET") === "GET") {
      calls.push("list");
      return new Response(`<ListBucketResult>${files.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    }
    calls.push(`delete ${files.length}`);
    expect(u).toContain("delete");
    files = [];
    return new Response("<DeleteResult></DeleteResult>");
  }) as unknown as typeof fetch;
  const updates: Record<string, unknown>[] = [];
  const admin = {
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => {
        calls.push(`update ${table}`);
        updates.push(values);
        return { eq: () => ({ is: async () => ({ error: null }) }) };
      },
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`${name} ${args.p_room}`);
      if (opts.forget instanceof Error) return { data: null, error: { message: opts.forget.message } };
      return { data: opts.forget ?? true, error: null };
    },
  };
  return { admin: admin as never, fetcher, calls, updates };
}

describe("deleting a recording now", () => {
  it("brings its time forward, empties its folder, then forgets it", async () => {
    const s = standIns();
    await expect(deleteRecordingNow(s.admin, HLS, ROOM_ID, s.fetcher)).resolves.toBe("deleted");
    expect(s.calls).toEqual(["update debate_rooms", "list", "delete 2", "list", `forget_recording ${ROOM_ID}`]);
    expect(Object.keys(s.updates[0])).toEqual(["recording_expires_at"]);
    expect(Date.parse(String(s.updates[0].recording_expires_at))).toBeLessThanOrEqual(Date.now());
  });
  it("leaves it due for the daily job when the bucket can't be reached, and forgets nothing", async () => {
    const s = standIns({ listFails: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deleteRecordingNow(s.admin, HLS, ROOM_ID, s.fetcher)).resolves.toBe("pending");
    expect(s.calls).toEqual(["update debate_rooms"]);
    quiet.mockRestore();
  });
  it("says pending when the database half did not happen", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deleteRecordingNow(...args(standIns({ forget: false })))).resolves.toBe("pending");
    await expect(deleteRecordingNow(...args(standIns({ forget: new Error("down") })))).resolves.toBe("pending");
    quiet.mockRestore();
  });
  it("touches nothing but one room's folder", async () => {
    const s = standIns();
    await expect(deleteRecordingNow(s.admin, HLS, "not-a-room", s.fetcher)).resolves.toBe("pending");
    expect(s.calls).toEqual(["update debate_rooms"]);
  });
});
function args(s: ReturnType<typeof standIns>): [never, HlsEnv, string, typeof fetch] {
  return [s.admin, HLS, ROOM_ID, s.fetcher];
}
