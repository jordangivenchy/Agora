import { NextResponse } from "next/server";
import { hasAdminCredentials } from "@/lib/supabase-admin";
import { getAppConfig } from "@/lib/appConfig";
import { emailConfigured } from "@/lib/email";
import { newsConfigured } from "@/lib/news";
import { discordConfigured } from "@/lib/discord";
import { gateConfigured } from "@/lib/discordGate";
import { readHlsEnv } from "@/lib/recordingEgress";

/* Integration health: which optional backends are live. Safe to expose —
   booleans only, never values. Hit this after pasting a key into Vercel
   env to confirm the feature actually lit up (see docs/ACTIVATION.md). */

export async function GET() {
  let push = false;
  try {
    const cfg = await getAppConfig();
    push = Boolean(cfg.vapid_public_key && cfg.vapid_private_key);
  } catch {
    /* config table unreachable — leave false */
  }

  const ai = await probeAi();
  return NextResponse.json({
    ok: true,
    ai,
    supabaseAdmin: hasAdminCredentials(),
    livekit: Boolean(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET),
    email: emailConfigured(),
    news: newsConfigured(),
    posthog: Boolean(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID),
    /* Exactly what recording and the overflow broadcast read
       (lib/recordingEgress): all six settings, the region and the public
       address included. It used to check four, and read true with either
       of those two missing while nothing could be filmed. */
    hlsStorage: readHlsEnv() !== null,
    webPush: push,
    cron: Boolean(process.env.CRON_SECRET),
    discord: discordConfigured(),
    discordBot: Boolean(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_GUILD_ID),
    discordInteractions: Boolean(process.env.DISCORD_PUBLIC_KEY),
    discordGate: gateConfigured(),
    vercelWebhook: Boolean(process.env.VERCEL_WEBHOOK_SECRET),
  });
}


/* Live AI probe: a one-token Gemini call (cached 10 min) so /api/health
   shows whether the key actually works, not just whether it's set. */
let aiProbe: { at: number; result: { configured: boolean; provider: string | null; reachable: boolean; error: string | null } } | null = null;
async function probeAi() {
  const key = process.env.GEMINI_API_KEY;
  const configured = Boolean(key || process.env.ANTHROPIC_API_KEY);
  if (!key) return { configured, provider: process.env.ANTHROPIC_API_KEY ? "anthropic" : null, reachable: false, error: key ? null : "GEMINI_API_KEY missing" };
  if (aiProbe && Date.now() - aiProbe.at < 10 * 60_000) return aiProbe.result;
  const model = process.env.GEMINI_MODEL ?? "gemini-flash-latest";
  let result;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: ctrl.signal,
      body: JSON.stringify({ contents: [{ parts: [{ text: "ping" }] }], generationConfig: { maxOutputTokens: 1 } }),
    });
    clearTimeout(t);
    const text = res.ok ? null : (await res.text().catch(() => "")).slice(0, 200);
    result = { configured, provider: "gemini", reachable: res.ok, error: res.ok ? null : `Gemini ${res.status}: ${text}` };
  } catch (e) {
    result = { configured, provider: "gemini", reachable: false, error: e instanceof Error ? e.message : String(e) };
  }
  aiProbe = { at: Date.now(), result };
  return result;
}
