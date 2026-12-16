/* Where uploaded videos are kept: the recordings' bucket (Cloudflare R2),
   in two folders of their own.

     videos/<whose>/<which>.mp4, .jpg     looked at, and in posts
     videos-parts/<whose>/<which>/<n>     pieces on their way in

   Nothing here can name a file outside those two. Server-only. */

import { createHash } from "node:crypto";
import type { HlsEnv } from "@/lib/recordingEgress";
import { deleteBody, deleteErrors } from "@/lib/recordingRetention";
import { signS3Request } from "@/lib/s3Sign";
import { videoPath } from "./link";
import type { createAdminClient } from "@/lib/supabase-admin";

type Admin = ReturnType<typeof createAdminClient>;

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY = new RegExp(`^(?:videos/${ID}/${ID}\\.(?:mp4|jpg)|videos-parts/${ID}/${ID}/\\d{1,2})$`);
const FOLDER = new RegExp(`^(?:videos|videos-parts)/(?:${ID}/(?:${ID}/)?)?$`);

export const partKey = (uid: string, id: string, n: number) => `videos-parts/${uid}/${id}/${n}`;
export const partsFolder = (uid: string, id?: string) => `videos-parts/${uid}/${id ? `${id}/` : ""}`;
export const videosFolder = (uid: string) => `videos/${uid}/`;
export const videoKey = (uid: string, id: string, kind: "mp4" | "jpg") => `videos/${uid}/${id}.${kind}`;

async function ask(env: HlsEnv, method: "GET" | "PUT" | "POST", path: string, body: string | Uint8Array = "", headers: Record<string, string> = {}): Promise<Response> {
  const endpoint = (/^https?:\/\//.test(env.endpoint) ? env.endpoint : `https://${env.endpoint}`).replace(/\/$/, "");
  const url = `${endpoint}/${env.bucket}${path}`;
  const { host: _host, ...signed } = signS3Request({ method, url, body, headers, accessKey: env.accessKey, secret: env.secret, region: env.region });
  void _host;
  const res = await fetch(url, { method, headers: signed, body: method === "GET" ? undefined : (body as BodyInit), cache: "no-store" });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0] || "bucket"}: ${res.status} ${(await res.text()).slice(0, 160)}`);
  return res;
}

const mine = (key: string) => { if (!KEY.test(key)) throw new Error(`not a video's file: ${key}`); return key; };

export async function putFile(env: HlsEnv, key: string, bytes: Uint8Array, type: string): Promise<void> {
  /* A video never changes once it is up: browsers may keep it. */
  await ask(env, "PUT", `/${mine(key)}`, bytes, { "content-type": type, "cache-control": key.startsWith("videos/") ? "public, max-age=31536000, immutable" : "no-store" });
}

export async function getFile(env: HlsEnv, key: string): Promise<Buffer> {
  return Buffer.from(await (await ask(env, "GET", `/${mine(key)}`)).arrayBuffer());
}

export type Kept = { key: string; at: number };

/** What a ListObjectsV2 page says, with when each file was put there. */
export function readKept(xml: string): { files: Kept[]; next: string | null } {
  const files = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].flatMap((m) => {
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(m[1])?.[1];
    const at = Date.parse(/<LastModified>([\s\S]*?)<\/LastModified>/.exec(m[1])?.[1] ?? "");
    return key && KEY.test(key) && Number.isFinite(at) ? [{ key, at }] : [];
  });
  const next = /<IsTruncated>\s*true/i.test(xml) ? /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] ?? null : null;
  return { files, next: next && next.replace(/&amp;/g, "&") };
}

export async function listFiles(env: HlsEnv, folder: string, from: string | null = null): Promise<{ files: Kept[]; next: string | null }> {
  if (!FOLDER.test(folder)) throw new Error(`not a videos' folder: ${folder}`);
  const q = new URLSearchParams({ "list-type": "2", prefix: folder, "max-keys": "1000", ...(from ? { "continuation-token": from } : {}) });
  return readKept(await (await ask(env, "GET", `?${q}`)).text());
}

export async function deleteFiles(env: HlsEnv, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const body = deleteBody(keys.map(mine));
  const answer = await (await ask(env, "POST", "?delete=", body, { "content-type": "application/xml", "content-md5": createHash("md5").update(body).digest("base64") })).text();
  const failed = deleteErrors(answer);
  if (failed.length) throw new Error(`couldn't delete ${failed.length} file(s), e.g. ${failed[0]}`);
}

const DAY = 24 * 60 * 60 * 1000;

/** The daily tidy: pieces that never became a video, and videos whose
    post has gone (deleted, or taken down). A video a day old that no
    post links to goes; one whose posts couldn't be looked up stays. */
export async function sweepVideos(admin: Admin, env: HlsEnv, opts: { budgetMs?: number; now?: number } = {}): Promise<{ parts: number; videos: number }> {
  const began = Date.now();
  const old = (opts.now ?? began) - DAY;
  const inTime = () => Date.now() - began < (opts.budgetMs ?? 20_000);
  const done = { parts: 0, videos: 0 };

  for (let from: string | null = null, more = true; more && inTime();) {
    const page = await listFiles(env, "videos-parts/", from);
    const stale = page.files.filter((f) => f.at < old).map((f) => f.key);
    await deleteFiles(env, stale);
    done.parts += stale.length;
    from = page.next;
    more = from !== null;
  }

  for (let from: string | null = null, more = true; more && inTime();) {
    const page = await listFiles(env, "videos/", from);
    for (const { key, at } of page.files) {
      if (at >= old || !key.endsWith(".mp4")) continue;
      if (!inTime()) break;
      const [, uid, id] = key.slice(0, -4).split("/");
      const { count, error } = await admin.from("community_posts").select("id", { count: "exact", head: true }).ilike("body", `%${videoPath(uid, id)}%`);
      if (error || count !== 0) continue;
      await deleteFiles(env, [key, key.replace(/mp4$/, "jpg")]);
      done.videos++;
    }
    from = page.next;
    more = from !== null;
  }
  return done;
}
