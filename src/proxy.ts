import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { BETA_COOKIE, admitPass, filmLinkOpens, passCookieOptions } from "@/lib/betaGate";
import { keyStillStands } from "@/lib/betaKeys";

/* Everything asks for the pass while the beta is closed — reading
   included. Opening a door for readers is src/lib/readingGate.ts away:
   it holds the list of what would open and the check that uses it, and
   the archive, sitemap and robots.txt it was written for are already
   here, waiting for the day that's wanted. */

/* Paths that must work without a beta pass: the gate itself, and endpoints
   hit by machines that carry their own auth (Apify webhook, Vercel cron)
   or by auth redirects landing from emails/OAuth. */
const BETA_EXEMPT = [
  "/beta",
  "/api/beta",
  "/api/webhook",
  "/api/cron",
  "/api/internal", // pg_net webhooks (room-ended, transcribe-replay) — Bearer-authed
  "/api/email", // one-click unsubscribe links land logged-out
  "/api/health", // integration status booleans only — needed for machine checks
  "/discord", // the door to the Discord server: visitors have no pass yet
  "/api/discord", // its OAuth round trip

  "/terms", // the documents people are asked to agree to: readable by anyone
  "/privacy",

  "/auth",
  "/app/open", // the phone app handing its login to the website inside it
  "/logo.png",
  "/push-sw.js", // the notifications worker: the browser refetches it to update, pass or no pass
];

/** A clip's upright page: what LiveKit's recorder is sent to film. */
const CLIP_FILM = /^\/clip\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/vertical\/?$/i;

export async function proxy(request: NextRequest) {
  /* A browser's pass, renewed on this visit: it goes out on whichever
     answer leaves here (lib/betaGate). */
  let renewedPass: string | null = null;
  const keepPass = (response: NextResponse) => {
    if (renewedPass) response.cookies.set(BETA_COOKIE, renewedPass, passCookieOptions());
    return response;
  };

  /* ── Closed-beta gate (armed only while BETA_INVITE_CODE is set) ── */
  const betaCode = process.env.BETA_INVITE_CODE;
  if (betaCode && request.method !== "OPTIONS") {
    const { pathname } = request.nextUrl;
    const sp = request.nextUrl.searchParams;
    /* A clip being filmed: LiveKit's recorder opening the clip's upright
       page. It can't hold a beta cookie either, so the site sends it
       with a link signed with the gate's own secret, for that one clip
       and five minutes (lib/betaGate, signFilmLink). Only opening the
       page is let through: nothing the page then asks the site for. */
    const filmed = request.method === "GET" && sp.get("film") === "1" ? CLIP_FILM.exec(pathname) : null;
    const exempt =
      BETA_EXEMPT.some((p) => pathname === p || pathname.startsWith(p + "/")) ||
      /* A room being filmed — LiveKit's recorder, or a host's own
         streaming app on their stream link — carries its own room token
         in the URL and can't hold a beta cookie. */
      (pathname.startsWith("/agora/") && sp.has("token") && sp.has("url")) ||
      (!!filmed && (await filmLinkOpens(betaCode, filmed[1], sp.get("until"), sp.get("sig"))));
    if (!exempt) {
      /* The browser carries the pass as a cookie; the phone app sends the
         same pass in a header, since it has no cookie jar. */
      const cookiePass = request.cookies.get(BETA_COOKIE)?.value;
      const pass = cookiePass ?? request.headers.get("x-agora-beta") ?? undefined;
      /* Opening a page keeps a browser's pass alive (the requests a page
         then makes ride on the fresh one). The app has no cookie jar: it
         renews its own when it opens (api/beta/pass). */
      const opensPage = request.method === "GET" && (request.headers.get("sec-fetch-dest") === "document" || (request.headers.get("accept") ?? "").includes("text/html"));
      const check = await admitPass(pass, betaCode, { mayRenew: keyStillStands, renew: !!cookiePass && opensPage });
      if (check.valid && cookiePass) renewedPass = check.renew;
      if (!check.valid) {
        const url = request.nextUrl.clone();
        url.pathname = "/beta";
        url.search = "";
        if (pathname !== "/") {
          url.searchParams.set("next", pathname + request.nextUrl.search);
        }
        return NextResponse.redirect(url);
      }
    }
  }

  /* Handle style: /@username is the public spelling of /users/username. */
  if (request.nextUrl.pathname.startsWith("/@")) {
    const url = request.nextUrl.clone();
    url.pathname = "/users/" + request.nextUrl.pathname.slice(2);
    return keepPass(NextResponse.rewrite(url));
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  /* Keep the session cookies fresh: this refreshes the tokens when they
     are about to expire (the only time it goes to the network) and
     otherwise verifies the JWT here, against the project's public
     signing key (cached ten minutes across requests). getUser() asked
     the auth server on every request — half a second of every page. */
  await supabase.auth.getClaims();

  return keepPass(supabaseResponse);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
