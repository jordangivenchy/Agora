import { describe, expect, it } from "vitest";
import { deleteBody, deleteErrors, deleteExpiredRecordings, deleteRoomFiles, readListing, roomFolder } from "./recordingRetention";
import { deletedNote, expiryLabel } from "./recordingExpiry";
import type { HlsEnv } from "./recordingEgress";

const ROOM = "3f2b1c9e-8a7d-4e6f-9b0a-1c2d3e4f5a6b";
const hls: HlsEnv = { endpoint: "acct.r2.cloudflarestorage.com", region: "auto", bucket: "recordings", accessKey: "AK", secret: "SK", publicBase: "https://pub.r2.dev" };

describe("roomFolder", () => {
  it("is the room's own folder, and nothing but a room id makes one", () => {
    expect(roomFolder(ROOM)).toBe(`${ROOM}/`);
    for (const bad of ["", "/", "..", "*", `${ROOM}/../other`, "not-a-uuid"]) expect(() => roomFolder(bad)).toThrow();
  });
});

describe("the bucket's XML", () => {
  it("reads a listing page and where the next starts", () => {
    const xml = `<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>${ROOM}/index.m3u8</Key></Contents><Contents><Key>${ROOM}/seg_1&amp;2.ts</Key></Contents><NextContinuationToken>abc+/=</NextContinuationToken></ListBucketResult>`;
    expect(readListing(xml)).toEqual({ keys: [`${ROOM}/index.m3u8`, `${ROOM}/seg_1&2.ts`], next: "abc+/=" });
    expect(readListing("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>")).toEqual({ keys: [], next: null });
  });

  it("writes a quiet delete, escaped, and reads what it couldn't delete", () => {
    expect(deleteBody(["a<b>&.ts"])).toBe('<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet><Object><Key>a&lt;b&gt;&amp;.ts</Key></Object></Delete>');
    expect(deleteErrors("<DeleteResult></DeleteResult>")).toEqual([]);
    expect(deleteErrors("<DeleteResult><Error><Key>x/y.ts</Key><Code>AccessDenied</Code></Error></DeleteResult>")).toEqual(["x/y.ts"]);
  });
});

/** A bucket in memory that answers ListObjectsV2 and DeleteObjects. */
function fakeBucket(keys: string[], opts: { refuse?: string } = {}) {
  const files = new Set(keys);
  const calls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method} ${url.search}`);
    expect((init?.headers as Record<string, string>).authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    if (init?.method === "GET") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const page = [...files].filter((k) => k.startsWith(prefix)).slice(0, 2);
      return new Response(`<ListBucketResult>${page.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
    }
    const asked = [...String(init?.body).matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]);
    const errors = asked.filter((k) => k === opts.refuse);
    for (const k of asked) if (!errors.includes(k)) files.delete(k);
    return new Response(`<DeleteResult>${errors.map((k) => `<Error><Key>${k}</Key></Error>`).join("")}</DeleteResult>`);
  }) as typeof fetch;
  return { files, calls, fetcher };
}

describe("deleteRoomFiles", () => {
  it("lists and deletes until the room's folder is empty, and leaves everything else", async () => {
    const other = "11111111-2222-4333-8444-555555555555/index.m3u8";
    const bucket = fakeBucket([`${ROOM}/index.m3u8`, `${ROOM}/seg_0.ts`, `${ROOM}/p2/seg_0.ts`, other]);
    expect(await deleteRoomFiles(hls, ROOM, bucket.fetcher)).toBe(3);
    expect([...bucket.files]).toEqual([other]);
    expect(bucket.calls.filter((c) => c.startsWith("POST"))).toEqual(["POST ?delete=", "POST ?delete="]);
  });

  it("stops with an error when the bucket won't delete a file", async () => {
    const bucket = fakeBucket([`${ROOM}/index.m3u8`], { refuse: `${ROOM}/index.m3u8` });
    await expect(deleteRoomFiles(hls, ROOM, bucket.fetcher)).rejects.toThrow(/couldn't delete 1/);
  });
});

describe("deleteExpiredRecordings", () => {
  function fakeAdmin(due: string[], forgetError?: string) {
    const forgotten: string[] = [];
    const query = {
      select: () => query,
      lte: () => query,
      is: () => query,
      not: () => query,
      order: () => query,
      limit: async () => ({ data: due.map((id) => ({ id })), error: null }),
    };
    const admin = {
      from: () => query,
      rpc: async (_fn: string, args: { p_room: string }) => {
        if (forgetError) return { error: { message: forgetError } };
        forgotten.push(args.p_room);
        return { error: null };
      },
    };
    return { admin: admin as unknown as Parameters<typeof deleteExpiredRecordings>[0], forgotten };
  }

  it("deletes the files, then the database half, room by room", async () => {
    const bucket = fakeBucket([`${ROOM}/index.m3u8`]);
    const { admin, forgotten } = fakeAdmin([ROOM, "bad id"]);
    const summary = await deleteExpiredRecordings(admin, hls, { fetcher: bucket.fetcher });
    expect(summary).toEqual({ deleted: 1, files: 1, failed: 1, left: 0 });
    expect(forgotten).toEqual([ROOM]);
  });

  it("counts a room as failed when the database half doesn't go through", async () => {
    const bucket = fakeBucket([`${ROOM}/index.m3u8`]);
    const { admin } = fakeAdmin([ROOM], "boom");
    expect(await deleteExpiredRecordings(admin, hls, { fetcher: bucket.fetcher })).toEqual({ deleted: 0, files: 1, failed: 1, left: 0 });
  });
});

describe("the page's words", () => {
  const now = Date.parse("2026-11-14T12:00:00Z");
  it("says when the recording goes", () => {
    expect(expiryLabel(null, now)).toBeNull();
    expect(expiryLabel("2026-11-14T08:00:00Z", now)).toBe("Deleted today");
    expect(expiryLabel("2026-11-15T09:00:00Z", now)).toBe("Deleted tomorrow");
    expect(expiryLabel("2026-11-17T12:00:00Z", now)).toBe("Deleted in 3 days");
    expect(expiryLabel("2026-12-14T12:00:00Z", now)).toBe("Deleted on Dec 14");
  });
  it("says it has gone", () => {
    expect(deletedNote("2026-12-14T12:00:00Z")).toBe("Recordings are kept for 30 days. This one was deleted on December 14, 2026, with its transcript. The discussion is still open.");
    expect(deletedNote(null)).toBe("Recordings are kept for 30 days. This one was deleted, with its transcript. The discussion is still open.");
    /* At its thirty days, the room's end known: the same words. */
    expect(deletedNote("2026-12-14T12:00:00Z", "2026-11-14T11:00:00Z")).toBe("Recordings are kept for 30 days. This one was deleted on December 14, 2026, with its transcript. The discussion is still open.");
    /* Well before them: its host deleted it (lib/recordingDelete). */
    expect(deletedNote("2026-12-10T18:00:00Z", "2026-12-09T20:00:00Z")).toBe("The host deleted this recording on December 10, 2026, with its transcript. The discussion is still open.");
  });
});
