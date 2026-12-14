import { describe, expect, it, vi } from "vitest";
import type { EgressClient, EgressInfo } from "livekit-server-sdk";
import { considerOverflow, overflowEnded, overflowStartedAt, startOverflowBroadcast, sweepOverflowFiles, tendOverflowWith } from "./overflowBroadcast";
import { isOverflow, isRecording, writesSegments, type HlsEnv } from "./recordingEgress";
import { overflowFiles, partFiles } from "./recordingParts";

/* Nothing here speaks to LiveKit, the bucket or the database: a room is
   a row in memory, the recorder a list of what was asked of it. */

const ROOM = "3f2b1c9e-8a7d-4e6f-9b0a-1c2d3e4f5a6b";
const OTHER = "11111111-2222-4333-8444-555555555555";
const hls: HlsEnv = { endpoint: "acct.r2.cloudflarestorage.com", region: "auto", bucket: "recordings", accessKey: "AK", secret: "SK", publicBase: "https://pub.r2.dev/" };
const ORIGIN = "https://agorasphere.net";
const URL_A = `https://pub.r2.dev/${overflowFiles(ROOM, "a1").livePlaylistName}`;

type Row = { id: string; status: string; hls_url: string | null; recording_url?: string | null };

/** The few database calls the overflow broadcast makes, against rows in
    memory. An update only touches rows every filter matches, as the real
    one does: that is the claim. */
function fakeAdmin(rows: Row[]) {
  const events: Array<{ room_id: string; event: string; reason: string | null; meta: Record<string, unknown> }> = [];
  const from = (table: string) => {
    if (table === "room_call_events") {
      return { insert: async (row: (typeof events)[number]) => (events.push(row), { error: null }) };
    }
    const filters: Array<(r: Row) => boolean> = [];
    let patch: Partial<Row> | null = null;
    const matching = () => rows.filter((r) => filters.every((f) => f(r)));
    const run = () => {
      const hit = matching();
      if (patch) for (const r of hit) Object.assign(r, patch);
      return { data: hit.map((r) => ({ ...r })), error: null };
    };
    const q = {
      update: (p: Partial<Row>) => ((patch = p), q),
      select: () => q,
      eq: (col: keyof Row, v: unknown) => (filters.push((r) => r[col] === v), q),
      is: (col: keyof Row, v: unknown) => (filters.push((r) => (r[col] ?? null) === v), q),
      in: (col: keyof Row, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), q),
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      then: (done: (v: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(done),
    };
    return q;
  };
  return { admin: { from } as never, events, rows };
}

/** An egress as LiveKit lists it, writing segments under `prefix`. */
const filming = (egressId: string, prefix: string | null, extra: Partial<EgressInfo> = {}) =>
  ({
    egressId,
    roomName: ROOM,
    request: prefix === null ? { case: "roomComposite", value: { segmentOutputs: [], output: { case: "stream", value: {} } } } : { case: "roomComposite", value: { segmentOutputs: [{ filenamePrefix: prefix }] } },
    ...extra,
  }) as unknown as EgressInfo;

function fakeEgress(active: EgressInfo[] = [], opts: { failStart?: boolean; onStart?: () => void } = {}) {
  const started: Array<{ room: string; prefix: string; live: string; page: string }> = [];
  const stopped: string[] = [];
  const client = {
    listEgress: async () => active,
    stopEgress: async (id: string) => void stopped.push(id),
    startRoomCompositeEgress: async (room: string, out: { segments: { filenamePrefix: string; livePlaylistName: string } }, o: { customBaseUrl: string }) => {
      if (opts.failStart) throw new Error("egress quota reached");
      started.push({ room, prefix: out.segments.filenamePrefix, live: out.segments.livePlaylistName, page: o.customBaseUrl });
      opts.onStart?.();
      return filming("EG_new", out.segments.filenamePrefix);
    },
  };
  return { egress: client as unknown as EgressClient, started, stopped };
}

/** A bucket in memory that answers ListObjectsV2 and DeleteObjects. */
function fakeBucket(keys: string[]) {
  const files = new Set(keys);
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "GET") {
      const prefix = url.searchParams.get("prefix") ?? "";
      return new Response(`<ListBucketResult>${[...files].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
    }
    for (const m of String(init?.body).matchAll(/<Key>(.*?)<\/Key>/g)) files.delete(m[1]);
    return new Response("<DeleteResult></DeleteResult>");
  }) as typeof fetch;
  return { files, fetcher };
}

describe("telling the streams apart", () => {
  it("an overflow broadcast writes segments and is not a recording", () => {
    const e = filming("EG_o", overflowFiles(ROOM, "a1").filenamePrefix);
    expect(writesSegments(e)).toBe(true);
    expect(isOverflow(e)).toBe(true);
    expect(isRecording(e)).toBe(false);
  });

  it("a recording's part is a recording, whichever part", () => {
    for (const n of [1, 2, 7]) {
      const e = filming("EG_r", partFiles(ROOM, n).filenamePrefix);
      expect(isRecording(e)).toBe(true);
      expect(isOverflow(e)).toBe(false);
    }
  });

  it("a restream is neither", () => {
    const e = filming("EG_s", null);
    expect(writesSegments(e)).toBe(false);
    expect(isOverflow(e)).toBe(false);
    expect(isRecording(e)).toBe(false);
  });
});

describe("startOverflowBroadcast", () => {
  it("starts a stream for a live room with none, and the room points at it", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null }]);
    const lk = fakeEgress();
    const out = await startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" });
    expect(out).toEqual({ outcome: "started", egressId: "EG_new", hlsUrl: URL_A });
    expect(db.rows[0].hls_url).toBe(URL_A);
    expect(lk.started).toEqual([{ room: ROOM, prefix: `overflow/${ROOM}/a1/seg`, live: `overflow/${ROOM}/a1/live.m3u8`, page: `${ORIGIN}/agora/${ROOM}` }]);
  });

  it("makes nothing of a recording: no recording address, and the filmed page carries no pass to send speech in", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null, recording_url: null }]);
    const lk = fakeEgress();
    await startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" });
    expect(db.rows[0].recording_url).toBeNull();
    expect(lk.started[0].page).not.toContain("rk=");
    expect(lk.started[0].prefix.startsWith(`${ROOM}/`)).toBe(false); // not in the recording's folder
  });

  it("reuses whatever is already filming the room", async () => {
    for (const prefix of [partFiles(ROOM, 1).filenamePrefix, overflowFiles(ROOM, "zz").filenamePrefix]) {
      const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null }]);
      const lk = fakeEgress([filming("EG_old", prefix)]);
      expect(await startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" })).toEqual({ outcome: "reused" });
      expect(lk.started).toEqual([]);
      expect(db.rows[0].hls_url).toBeNull();
    }
  });

  it("of two starts at once, one films", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null }]);
    const lk = fakeEgress();
    const both = await Promise.all([
      startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" }),
      startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "b2" }),
    ]);
    expect(both.map((o) => o.outcome).sort()).toEqual(["claimed", "started"]);
    expect(lk.started).toHaveLength(1);
    expect(db.rows[0].hls_url).toBe(both.find((o) => o.outcome === "started")!.hlsUrl);
  });

  it("starts nothing for a room that has a stream, or has ended", async () => {
    for (const row of [
      { id: ROOM, status: "live", hls_url: `https://pub.r2.dev/${ROOM}/live.m3u8` },
      { id: ROOM, status: "ended", hls_url: null },
    ]) {
      const db = fakeAdmin([{ ...row }]);
      const lk = fakeEgress();
      expect((await startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" })).outcome).toBe("claimed");
      expect(lk.started).toEqual([]);
      expect(db.rows[0].hls_url).toBe(row.hls_url);
    }
  });

  it("gives the room back when the stream cannot be started", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null }]);
    const lk = fakeEgress([], { failStart: true });
    await expect(startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" })).rejects.toThrow(/quota/);
    expect(db.rows[0].hls_url).toBeNull(); // the next arrival can try again
  });

  it("steps aside for a recording that started in the same second", async () => {
    const recording = `https://pub.r2.dev/${ROOM}/live.m3u8`;
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: null }]);
    const lk = fakeEgress([], { onStart: () => (db.rows[0].hls_url = recording) });
    const out = await startOverflowBroadcast({ admin: db.admin, egress: lk.egress, hls, roomId: ROOM, origin: ORIGIN, stamp: "a1" });
    expect(out.outcome).toBe("superseded");
    expect(lk.stopped).toEqual(["EG_new"]);
    expect(db.rows[0].hls_url).toBe(recording);
  });
});

describe("overflowEnded", () => {
  const ended = (stamp: string) => filming("EG_o", overflowFiles(ROOM, stamp).filenamePrefix, { details: "room ended" } as Partial<EgressInfo>);

  it("takes the stream off the room, deletes its files and leaves a line in the diagnostics", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: URL_A }]);
    const bucket = fakeBucket([`overflow/${ROOM}/a1/live.m3u8`, `overflow/${ROOM}/a1/seg_00001.ts`, `${ROOM}/index.m3u8`, `overflow/${OTHER}/c3/seg_00001.ts`]);
    expect(await overflowEnded(db.admin, hls, ended("a1"), bucket.fetcher)).toBe("cleaned");
    expect(db.rows[0].hls_url).toBeNull();
    expect([...bucket.files].sort()).toEqual([`${ROOM}/index.m3u8`, `overflow/${OTHER}/c3/seg_00001.ts`].sort());
    expect(db.events).toEqual([{ user_id: null, room_id: ROOM, event: "overflow_broadcast_ended", reason: "room ended", meta: { egress: "EG_o", from: "server" } }]);
  });

  it("leaves a newer stream's address alone", async () => {
    const newer = `https://pub.r2.dev/${overflowFiles(ROOM, "b2").livePlaylistName}`;
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: newer }]);
    const bucket = fakeBucket([`overflow/${ROOM}/a1/seg_00001.ts`, `overflow/${ROOM}/b2/seg_00001.ts`]);
    await overflowEnded(db.admin, hls, ended("a1"), bucket.fetcher);
    expect(db.rows[0].hls_url).toBe(newer);
    expect([...bucket.files]).toEqual([`overflow/${ROOM}/b2/seg_00001.ts`]);
  });

  it("never touches a recording", async () => {
    const recording = `https://pub.r2.dev/${ROOM}/live.m3u8`;
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: recording }]);
    const bucket = fakeBucket([`${ROOM}/seg_00001.ts`]);
    expect(await overflowEnded(db.admin, hls, filming("EG_r", partFiles(ROOM, 1).filenamePrefix), bucket.fetcher)).toBe("not_overflow");
    expect(db.rows[0].hls_url).toBe(recording);
    expect(bucket.files.size).toBe(1);
  });
});

describe("a stream that stopped without word", () => {
  const T0 = 1_797_000_000_000;
  const stamp = T0.toString(36);
  const url = `https://pub.r2.dev/${overflowFiles(ROOM, stamp).livePlaylistName}`;
  const keys = [`overflow/${ROOM}/${stamp}/live.m3u8`, `overflow/${ROOM}/${stamp}/seg_00001.ts`, `${ROOM}/index.m3u8`];

  it("knows when a stream was started from its address", () => {
    expect(overflowStartedAt(url)).toBe(T0);
    expect(overflowStartedAt(`https://pub.r2.dev/${ROOM}/live.m3u8`)).toBeNull();
  });

  it("is taken off the room, so new listeners stop being sent to it", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: url }]);
    const bucket = fakeBucket(keys);
    const lk = fakeEgress([]); // LiveKit lists nothing filming the room
    expect(await tendOverflowWith({ admin: db.admin, egress: lk.egress, hls, fetcher: bucket.fetcher }, ROOM, url, T0 + 5 * 60_000)).toBe("cleared");
    expect(db.rows[0].hls_url).toBeNull();
    expect([...bucket.files]).toEqual([`${ROOM}/index.m3u8`]);
    expect(db.events.map((e) => e.event)).toEqual(["overflow_broadcast_lost"]);
  });

  it("is left alone while something is filming it", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: url }]);
    const lk = fakeEgress([filming("EG_o", overflowFiles(ROOM, stamp).filenamePrefix)]);
    expect(await tendOverflowWith({ admin: db.admin, egress: lk.egress, hls }, ROOM, url, T0 + 5 * 60_000)).toBe("running");
    expect(db.rows[0].hls_url).toBe(url);
  });

  it("is given a minute to appear in LiveKit's list after starting", async () => {
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: url }]);
    const lk = fakeEgress([]);
    expect(await tendOverflowWith({ admin: db.admin, egress: lk.egress, hls }, ROOM, url, T0 + 20_000)).toBe("young");
    expect(db.rows[0].hls_url).toBe(url);
  });

  it("is no business of a recording's stream, or another room's", async () => {
    const recording = `https://pub.r2.dev/${ROOM}/live.m3u8`;
    const db = fakeAdmin([{ id: ROOM, status: "live", hls_url: recording }]);
    const lk = fakeEgress([]);
    expect(await tendOverflowWith({ admin: db.admin, egress: lk.egress, hls }, ROOM, recording, T0 + 5 * 60_000)).toBe("not_overflow");
    expect(await tendOverflowWith({ admin: db.admin, egress: lk.egress, hls }, OTHER, url, T0 + 5 * 60_000)).toBe("not_overflow");
    expect(db.rows[0].hls_url).toBe(recording);
  });
});

describe("sweepOverflowFiles", () => {
  it("deletes what streams left behind for rooms that are no longer live, and nothing else", async () => {
    const GONE = "99999999-8888-4777-8666-555555555555";
    const db = fakeAdmin([
      { id: ROOM, status: "live", hls_url: URL_A },
      { id: OTHER, status: "ended", hls_url: null },
    ]);
    const bucket = fakeBucket([
      `overflow/${ROOM}/a1/seg_00001.ts`,
      `overflow/${OTHER}/c3/seg_00001.ts`,
      `overflow/${OTHER}/c3/live.m3u8`,
      `overflow/${GONE}/d4/seg_00001.ts`, // its room was deleted
      `${OTHER}/index.m3u8`, // a recording
    ]);
    expect(await sweepOverflowFiles(db.admin, hls, { fetcher: bucket.fetcher })).toEqual({ rooms: 2, files: 3, failed: 0 });
    expect([...bucket.files].sort()).toEqual([`${OTHER}/index.m3u8`, `overflow/${ROOM}/a1/seg_00001.ts`].sort());
  });

  it("does nothing with an empty folder", async () => {
    const db = fakeAdmin([]);
    expect(await sweepOverflowFiles(db.admin, hls, { fetcher: fakeBucket([]).fetcher })).toEqual({ rooms: 0, files: 0, failed: 0 });
  });
});

describe("considerOverflow", () => {
  it("counts nothing for a room that could not be broadcast anyway", async () => {
    vi.stubEnv("HLS_S3_ENDPOINT", "");
    expect(await considerOverflow(ROOM, { status: "live", hls_url: URL_A }, ORIGIN)).toBe("streaming");
    expect(await considerOverflow(ROOM, { status: "ended", hls_url: null }, ORIGIN)).toBe("not_live");
    expect(await considerOverflow(ROOM, { status: "live", hls_url: null, is_private: true, access_mode: "followers" }, ORIGIN)).toBe("private");
    expect(await considerOverflow(ROOM, { status: "live", hls_url: null, is_private: false }, ORIGIN)).toBe("no_storage");
    vi.unstubAllEnvs();
  });
});
