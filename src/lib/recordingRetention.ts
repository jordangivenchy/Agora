/* Recordings delete themselves 30 days after the room ends
   (20261114_recording_retention.sql). The daily maintenance job finds the
   ones whose time is up, deletes the room's folder from the recordings
   bucket (Cloudflare R2, spoken to as S3: list the folder, delete what's
   in it, until it's empty), then calls forget_recording for the
   database half — transcripts, fact checks and clips go, the room's page
   stays and says the recording is gone.

   The folder is exactly "<room id>/": a room id is checked to be a uuid
   before anything is listed, so nothing outside one room's folder can
   ever be touched. */

import { createHash } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase-admin";
import type { HlsEnv } from "@/lib/recordingEgress";
import { signS3Request } from "@/lib/s3Sign";

type Admin = ReturnType<typeof createAdminClient>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The bucket folder a room's recording lives in (lib/recordingParts). */
export function roomFolder(roomId: string): string {
  if (!UUID.test(roomId)) throw new Error(`not a room id: ${roomId}`);
  return `${roomId}/`;
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** What a ListObjectsV2 page says: its keys, and where the next page starts. */
export function readListing(xml: string): { keys: string[]; next: string | null } {
  const keys = [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => unescapeXml(m[1]));
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const token = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1];
  return { keys, next: truncated && token ? unescapeXml(token) : null };
}

/** The body of a DeleteObjects request (at most 1000 keys), quiet: the
    answer lists only what couldn't be deleted. */
export function deleteBody(keys: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${keys.map((k) => `<Object><Key>${escapeXml(k)}</Key></Object>`).join("")}</Delete>`;
}

/** The keys a DeleteObjects answer says it couldn't delete. */
export function deleteErrors(xml: string): string[] {
  return [...xml.matchAll(/<Error>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Error>/g)].map((m) => unescapeXml(m[1]));
}

type Fetch = typeof fetch;

function bucketUrl(hls: HlsEnv, query: Record<string, string>): string {
  const endpoint = (/^https?:\/\//.test(hls.endpoint) ? hls.endpoint : `https://${hls.endpoint}`).replace(/\/$/, "");
  const url = new URL(`${endpoint}/${hls.bucket}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url.toString();
}

async function signedFetch(hls: HlsEnv, method: string, url: string, body: string, headers: Record<string, string>, fetcher: Fetch): Promise<string> {
  const { host: _host, ...signed } = signS3Request({ method, url, body, headers, accessKey: hls.accessKey, secret: hls.secret, region: hls.region });
  void _host;
  const res = await fetcher(url, { method, headers: signed, body: method === "GET" ? undefined : body, cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} bucket: ${res.status} ${text.slice(0, 200)}`);
  return text;
}

/** Delete everything in a room's folder. Returns how many files went;
    throws if any couldn't be deleted (the job tries again next day). */
export async function deleteRoomFiles(hls: HlsEnv, roomId: string, fetcher: Fetch = fetch): Promise<number> {
  return deleteFolder(hls, roomFolder(roomId), fetcher);
}

/* The only folders anything here may empty: one room's recording
   ("<room id>/") and a room's overflow broadcast, or one start of it
   ("overflow/<room id>/", "overflow/<room id>/<stamp>/",
   lib/recordingParts). Anything else is refused before a key is listed. */
const FOLDER = /^(?:overflow\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:[a-z0-9]{1,24}\/)?$/i;

/** The first thousand keys under a folder (or under the overflow root,
    for the daily sweep of what a stream left behind). */
export async function listFolder(hls: HlsEnv, prefix: string, fetcher: Fetch = fetch): Promise<string[]> {
  if (prefix !== "overflow/" && !FOLDER.test(prefix)) throw new Error(`not a folder this may list: ${prefix}`);
  const listing = readListing(await signedFetch(hls, "GET", bucketUrl(hls, { "list-type": "2", prefix, "max-keys": "1000" }), "", {}, fetcher));
  return listing.keys.filter((k) => k.startsWith(prefix));
}

/** Delete everything under one folder. Returns how many files went;
    throws if any couldn't be deleted. */
export async function deleteFolder(hls: HlsEnv, prefix: string, fetcher: Fetch = fetch): Promise<number> {
  if (!FOLDER.test(prefix)) throw new Error(`not a folder this may empty: ${prefix}`);
  let deleted = 0;
  /* Listed afresh after each delete, until the folder is empty. */
  for (let round = 0; round < 50; round++) {
    const listing = readListing(await signedFetch(hls, "GET", bucketUrl(hls, { "list-type": "2", prefix, "max-keys": "1000" }), "", {}, fetcher));
    const keys = listing.keys.filter((k) => k.startsWith(prefix));
    if (keys.length === 0) return deleted;
    const body = deleteBody(keys);
    const md5 = createHash("md5").update(body).digest("base64");
    const answer = await signedFetch(hls, "POST", bucketUrl(hls, { delete: "" }), body, { "content-type": "application/xml", "content-md5": md5 }, fetcher);
    const failed = deleteErrors(answer);
    if (failed.length) throw new Error(`couldn't delete ${failed.length} file(s), e.g. ${failed[0]}`);
    deleted += keys.length;
  }
  throw new Error("folder still not empty after 50 rounds");
}

export interface RetentionSummary {
  /** Recordings deleted this run. */
  deleted: number;
  /** Files deleted from the bucket. */
  files: number;
  /** Recordings that couldn't be deleted; tried again next run. */
  failed: number;
  /** Still due, left for the next run (time or the cap ran out). */
  left: number;
}

/** The daily round: recordings whose time is up, oldest first. */
export async function deleteExpiredRecordings(admin: Admin, hls: HlsEnv, opts: { limit?: number; budgetMs?: number; fetcher?: Fetch } = {}): Promise<RetentionSummary> {
  const began = Date.now();
  const budget = opts.budgetMs ?? 40_000;
  const summary: RetentionSummary = { deleted: 0, files: 0, failed: 0, left: 0 };
  const { data, error } = await admin
    .from("debate_rooms")
    .select("id")
    .lte("recording_expires_at", new Date().toISOString())
    .is("recording_deleted_at", null)
    .not("recording_url", "is", null)
    .order("recording_expires_at", { ascending: true })
    .limit(opts.limit ?? 40);
  if (error) throw new Error(`due recordings: ${error.message}`);
  const due = (data ?? []) as Array<{ id: string }>;
  for (let i = 0; i < due.length; i++) {
    if (Date.now() - began > budget) {
      summary.left = due.length - i;
      break;
    }
    const roomId = due[i].id;
    try {
      summary.files += await deleteRoomFiles(hls, roomId, opts.fetcher);
      const { error: forgetErr } = await admin.rpc("forget_recording", { p_room: roomId });
      if (forgetErr) throw new Error(`forget_recording: ${forgetErr.message}`);
      summary.deleted += 1;
    } catch (e) {
      summary.failed += 1;
      console.error(`[retention] recording of ${roomId} was not deleted:`, e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
