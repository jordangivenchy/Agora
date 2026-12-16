# Activation runbook — the three keys that finish the backend

Every code path below is already written, committed, and deployed with the
next push. Each feature activates the moment its environment variable
exists in Vercel (Project → Settings → Environment Variables → add to
Production → redeploy). Confirm activation at **`/api/health`** — the
matching flag flips to `true`.

## 1. Branded emails (Resend) — `email: true`

1. Sign up at resend.com (free tier is plenty for beta).
2. Domains → Add `agorasphere.net` → copy the DNS records it shows.
3. Add those records in Squarespace DNS (same place as the Vercel records).
4. API Keys → Create → add to Vercel as `RESEND_API_KEY`.
5. Optional: `EMAIL_FROM` (defaults to `AgoraSphere <no-reply@agorasphere.net>`).

Activates: password-changed security email, scheduled-debate reminder
email (the reminder pipeline already calls it — bell + push work today).

## 2. Personalization (PostHog) — `posthog: true`

Get from Alan: `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID` → add
both to Vercel. Activates the trait-refresh cron and retrieval
personalization (code has been inert-but-ready since the AI session).

## 3. HLS egress storage (S3) — `hlsStorage: true`

LiveKit's HLS egress writes stream segments to any S3-compatible bucket.

Supabase path (no new vendor): Dashboard → Project Settings → Storage →
**S3 access keys** → generate. Add to Vercel:

- `S3_ACCESS_KEY`, `S3_SECRET_KEY`
- `S3_ENDPOINT` (shown on the same Supabase page)
- `S3_REGION` (`us-east-1` for Supabase)
- `S3_BUCKET` (create a public `hls` bucket in Storage first)

Cloudflare R2 works identically (and has free egress) if preferred.

## 4. Discord, the beta server — `discord: true`

The site posts cards into the testers' Discord: one card per public room in
#live-now, rewritten as the room goes scheduled → live → ended → recorded;
a recording landing (#past-discussions); a post featured on the home page and
every production deploy (#announcements); call trouble as a room records it
and reports filed in the app (#team, `DISCORD_WEBHOOK_TEAM`, migration
`20260908_discord_team_alerts`); and a morning digest for the team (#team):
new bugs and feedback, keys, and the site's day in numbers. It also answers the "Get my beta key" button
and the `/beta` command with the invite code, for that person's eyes only.

**The key.** Testers never see the master code. The button (or `/beta`) mints
a one-time key for their Discord account (`beta_keys`, migration
`20260907_beta_keys`): it works once, on one device, dies after 48 hours
unused, and a person gets `BETA_KEYS_PER_TESTER` (default 3) in all. To cut
someone off: `update beta_keys set revoked_at = now() where discord_user_id = '…'`
(their passes run out within 30 days; suspending the account is immediate).
Rotating `BETA_INVITE_CODE` still ends every pass at once.

The database raises the room and post events (migrations `20260905_discord_notify`
and `20260906_discord_cards`, trigger → pg_net → `/api/internal/discord`).
Vercel raises deploys (`/api/webhook/vercel`). A cron writes the digest
(`/api/cron/discord-digest`, 14:00 UTC). Discord posts button presses and
commands to `/api/webhook/discord`. Nothing posts until the variables exist.

The quick way to build the server: make the empty server, invite a bot with
Administrator (scopes `bot` and `applications.commands`), and run
`node scripts/discord-setup.mjs` (the notes at the top of the file walk through
the bot token and server id). It builds the channels, roles, permissions,
Community mode, rules screening, welcome screen, onboarding, AutoMod, the
pinned cards, the command and the webhooks, and writes the values for step 1
to `.env.discord.local`. Safe to run again.

**The door.** Membership can be limited to a partner server's members
(`discordGate`). `DISCORD_GATE_GUILDS` lists the partner servers as
`id:Label:invite` (comma-separated; the id of a public server comes from
`https://discord.com/api/v10/invites/<code>`). `/discord` explains it and sends
the visitor through Discord's sign-in (scopes identify, guilds, guilds.join);
`/api/discord/callback` reads which servers they are in and, for a partner's
member, the bot adds them wearing the partner's role, and #team hears about it.
Then `node scripts/discord-setup.mjs` again: it makes the role, words the cards,
and deletes every invite link once `/api/health` says the door is live, so the
link in the partner's post (`https://agorasphere.net/discord`) is the only way
in. Turning it off is unsetting `DISCORD_GATE_GUILDS` and running the script
once more (it makes an invite again).

1. Add to Vercel (Production):
   - `DISCORD_WEBHOOK_LIVE`, `DISCORD_WEBHOOK_RECORDINGS`,
     `DISCORD_WEBHOOK_ANNOUNCEMENTS`, `DISCORD_WEBHOOK_TEAM` — the webhook URLs (by hand: channel →
     Edit channel → Integrations → Webhooks → New webhook → Copy webhook URL).
     One channel for everything: set only `DISCORD_WEBHOOK_URL`.
   - `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID` — for the digest (`discordBot`).
   - `DISCORD_PUBLIC_KEY` — Developer Portal → General Information → Public Key,
     for the key button and `/beta` (`discordInteractions`).
   - `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` — Developer Portal → OAuth2
     (Reset Secret to see one), and `DISCORD_GATE_GUILDS` — for the door
     (`discordGate`). Register `https://agorasphere.net/api/discord/callback`
     (and `http://localhost:3000/api/discord/callback` for the dev server)
     under OAuth2 → Redirects there.
   - `VERCEL_WEBHOOK_SECRET` — Team Settings → Webhooks → Create → event
     "Deployment Succeeded" → URL `https://agorasphere.net/api/webhook/vercel`
     → the secret it shows (`vercelWebhook`).
2. Redeploy, then `/api/health` → `discord: true` and the three flags above.
3. Developer Portal → General Information → **Interactions Endpoint URL** →
   `https://agorasphere.net/api/webhook/discord` → Save. Discord pings the
   route to check it; it only passes once step 2 is live.
4. Prove a webhook from a terminal (the URL is the secret — keep it out of
   chats and commits):

   ```bash
   curl -sS -X POST "$DISCORD_WEBHOOK_LIVE" -H 'Content-Type: application/json' \
     -d '{"username":"AgoraSphere","content":"Webhook connected."}'
   ```

The bot's avatar and the tile on every card is `public/mark-512.png`,
fetched by Discord from the production origin (PNGs bypass the beta gate).

## 5. The picture check (OpenAI) — `pictureCheck: true`

1. Sign in at platform.openai.com → API keys → Create new secret key.
2. Add it to Vercel as `OPENAI_API_KEY` → redeploy.

Only OpenAI's moderation model is used, which is free. Every picture added
on the website is then looked at before it goes up (`src/lib/pictures`):
nudity, gore and self-harm are refused, and one it isn't sure of goes up
and into the queue at `/mod`. Without the key pictures go up unchecked.

Not covered yet: the phone app writes to storage directly
(`mobile/src/postImages.ts`, `mobile/src/roomThumbnail.ts`,
`mobile/app/edit-profile.tsx`, `mobile/app/welcome.tsx`). It should send
the file to `POST /api/images?for=post|message|avatar|banner|thumbnail`
with its bearer token, `&room=<id>` for a thumbnail, and use the `url` it
gets back. Once it does, the upload rules on the three buckets can be
dropped, and nobody can go round the check.

### Videos in posts — `postVideos: true`

On by themselves once the picture check and the recordings' storage (3) are.
A post can carry a video of up to 2 minutes (`src/lib/videos`). The browser
cuts it and makes it 720p, sends it in 4 MB pieces to
`POST /api/videos/<id>/part/<n>`, and `POST /api/videos/<id>/finish` puts it
together, looks at a still every 2 seconds and at every cut, and only then
keeps it at `videos/<user>/<id>.mp4` in the bucket. Unlike pictures, no key
means no videos. 20 a day a person. The daily maintenance run deletes videos
that no post links to any more. Recordings of rooms are untouched by any of
this: they have no 2 minute limit.

OpenAI's free tier allows 250 checks a minute and 5,000 a day, which is about
80 full-length videos a day; past a minute's worth a video waits its turn.

The phone app shows such a post with the video's address as a plain link (it
opens the video in the browser). To play it there, the app needs what
`src/lib/videos/link.ts` does: `videoInBody` for the address, the picture and
the shape, and `stripVideoLink` for the words.

## Blocked words

One list, `src/lib/blockedTerms.json`, with a severity per term: 3 hate
(slurs, hate slogans, harassment), 2 obscene, 1 crude. Usernames, display
names, bios, room titles, community names and post titles refuse every term;
post bodies, comments, room chat, community descriptions and rules and the
room frame refuse severity ≥ `app_config.clean_body_min_severity` (default 2;
set it to 3 to let swearing through while slurs stay refused, and change
`BODY_MIN` in `src/lib/cleanText.ts` to match). The database is the gate
(`find_blocked_term`, triggers `trg_clean_text`, migration
`20260914_clean_text`): it folds leetspeak, accents, lookalike letters,
spaced-out and repeated letters, and matches whole words, so "class" and
"Scunthorpe" pass and "n1gg3r" and "f u c k" do not. The composers run the same
check first so the answer is instant. Room titles are also capped at 300
characters there. Direct messages and group chats are not filtered.

To change the list: edit the JSON, run `node scripts/blocked-terms-sql.mjs >
supabase/migrations/<date>_clean_text.sql`, apply it, and point the sync test
(`src/lib/__tests__/blockedTerms.sync.test.ts`) at the new file. Imports and
backfills can skip the gate with `set_config('agora.skip_clean', 'on', true)`.
Historical rows are not rewritten. The Discord server's AutoMod carries
Discord's own slur, profanity and sexual-content lists (the setup script).

## Also worth setting while you're in there

- `CRON_SECRET` — any long random string; Vercel then authenticates its
  own cron calls to `/api/cron/refresh-traits` and `/api/cron/maintenance`
  (both currently 503 without it).
