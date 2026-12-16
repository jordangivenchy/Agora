"use client";

/* /mod — the moderation queue.
   Lists user reports via mod_list_reports and resolves them via
   mod_resolve_report. A report of a post or a comment links to it, and
   mod_remove_reported takes it down (and closes the report). All three
   RPCs are gated server-side by
   assert_moderator(); the client-side gate here is UX only —
   non-moderators are bounced home before seeing an empty shell.

   Reports load in one call (all statuses, capped at 200) and are
   filtered client-side so the tab counts come for free. */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import RouteLoading from "@/components/RouteLoading";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import type { ModInitial, ModReport } from "@/lib/modData";
import { sessionUser } from "@/lib/session";
import { progressOnClick } from "@/lib/progress";
import { pathFor } from "@/lib/routes";
import { checked as byTheCheck } from "@/lib/pictures/report";

type Report = ModReport;

const STATUSES = ["open", "reviewed", "actioned", "dismissed"] as const;
type Status = (typeof STATUSES)[number];

const REASON_LABEL: Record<string, string> = {
  harassment: "Harassment",
  hate_speech: "Hate speech",
  threats_violence: "Threats / violence",
  spam: "Spam",
  sexual_content: "Sexual content",
  misinformation: "Misinformation",
  impersonation: "Impersonation",
  inappropriate_username: "Inappropriate username",
  other: "Other",
};

const STATUS_COLOR: Record<Status, string> = {
  open: "#f4d47c",
  reviewed: "#9cc4f0",
  actioned: "#97c459",
  dismissed: "#8b8b94",
};

const card: React.CSSProperties = {
  background: "rgba(18,18,24,0.92)",
  border: "0.5px solid #2e2e38",
  borderRadius: 12,
};

/** What a report is about, for its line: a post, a comment, or where a person was reported. */
function where(r: Report): string {
  return r.context === "post" ? "a post" : r.context === "comment" ? "a comment" : `in ${r.context}`;
}

/** The thread a reported post or comment is in, scrolled to the comment. */
function contentLink(r: Report): string | null {
  if (r.context !== "post" && r.context !== "comment") return null;
  return r.post_id ? pathFor.post(r.post_id, r.context === "comment" ? r.comment_id : null) : null;
}

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - +new Date(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function ModPage({ initial }: {
  /** The first view, fetched by the route on the server (already gated):
      the page renders with it at once and re-checks in the browser. */
  initial?: Extract<ModInitial, { status: "ok" }>;
}) {
  const [supabase] = useState(() => createClient());
  const router = useRouter();

  const [checked, setChecked] = useState(!!initial);
  const [reports, setReports] = useState<Report[]>(initial?.reports ?? []);
  const [tab, setTab] = useState<Status>("open");
  const [loadError, setLoadError] = useState<string | null>(initial?.loadError ?? null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("mod_list_reports", {
      p_status: null,
      p_limit: 200,
    });
    if (error) {
      // not_moderator lands here too — the redirect below already handled
      // the common case; this covers a mid-session revocation.
      setLoadError(error.message.includes("not_moderator")
        ? "You don't have moderator access."
        : error.message);
      return;
    }
    setLoadError(null);
    setReports((data ?? []) as Report[]);
  }, [supabase]);

  /* Gate: signed-in moderators only. Server enforces regardless. */
  useEffect(() => {
    (async () => {
      const { data: { user } } = await sessionUser(supabase);
      if (!user) { router.replace("/login"); return; }
      const { data: row } = await supabase
        .from("users").select("is_moderator").eq("id", user.id).maybeSingle();
      if (!row?.is_moderator) { router.replace("/"); return; }
      setChecked(true);
      load();
    })();
  }, [supabase, router, load]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { open: 0, reviewed: 0, actioned: 0, dismissed: 0 };
    for (const r of reports) c[r.status]++;
    return c;
  }, [reports]);

  const visible = useMemo(
    () => reports.filter((r) => r.status === tab),
    [reports, tab]
  );

  async function resolve(report: Report, status: Status) {
    setBusyId(report.id);
    setActionError(null);
    // Optimistic move; rolled back if the RPC fails.
    const prev = report.status;
    setReports((rs) => rs.map((r) => (r.id === report.id ? { ...r, status } : r)));
    const { error } = await supabase.rpc("mod_resolve_report", {
      p_report: report.id,
      p_status: status,
    });
    setBusyId(null);
    if (error) {
      setReports((rs) => rs.map((r) => (r.id === report.id ? { ...r, status: prev } : r)));
      setActionError(`Couldn't update report: ${error.message}`);
    }
  }

  /* Take a reported post or comment down. The server closes this report
     and any other open one about the same thing; mirror that here. */
  async function removeContent(report: Report) {
    const what = report.context === "comment" ? "comment" : "post";
    if (!confirm(what === "post" ? "Remove this post? Its comments go with it." : "Remove this comment? Replies to it go with it.")) return;
    setBusyId(report.id);
    setActionError(null);
    const { error } = await supabase.rpc("mod_remove_reported", { p_report: report.id });
    setBusyId(null);
    if (error) {
      setActionError(`Couldn't remove the ${what}: ${error.message}`);
      return;
    }
    const same = (r: Report) =>
      r.id === report.id ||
      (r.context === report.context &&
        (what === "comment" ? r.comment_id === report.comment_id : r.post_id === report.post_id));
    setReports((rs) => rs.map((r) => {
      if (!same(r)) return r;
      const close = r.id === report.id || r.status === "open" || r.status === "reviewed";
      return { ...r, content_gone: true, status: close ? "actioned" : r.status };
    }));
  }

  if (!checked) return <RouteLoading />;

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-primary, #0a0a0c)", fontFamily: "'DM Sans', sans-serif" }}>
      <div className="mx-auto px-4 py-6" style={{ maxWidth: 860 }}>

        {/* header */}
        <div className="flex items-center gap-3 mb-5 flex-wrap">
          <Link href="/" onClick={progressOnClick} style={{
            background: "transparent", border: "0.5px solid #3a3a42", color: "#c0c0c8",
            borderRadius: 9, padding: "6px 12px", fontSize: 12, textDecoration: "none",
          }}>
            ← Home
          </Link>
          <h1 className="m-0 text-[22px]" style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 800, color: "#f5f5f0" }}>
            Moderation
          </h1>
          <span className="text-[11px]" style={{ color: "#8b8b94" }}>
            Report queue · every action is audit-logged
          </span>
        </div>

        {(loadError || actionError) && (
          <p className="mb-4 px-4 py-2.5 rounded-lg text-[12px]"
            style={{ background: "#111114", border: "1px solid #26262e", color: "#ff8a80" }}>
            {loadError || actionError}
          </p>
        )}

        {/* status tabs */}
        <div className="flex gap-2 mb-4 flex-wrap">
          {STATUSES.map((s) => (
            <button
              key={s}
              onClick={() => setTab(s)}
              className="cursor-pointer text-[12px] px-3.5 py-1.5 rounded-full"
              style={{
                background: tab === s ? "rgba(255,255,255,0.1)" : "rgba(20,20,26,0.85)",
                border: "0.5px solid " + (tab === s ? "#4a4a54" : "#34343c"),
                color: tab === s ? "#f5f5f0" : "#c0c0c8",
                fontFamily: "inherit",
              }}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
              <span className="ml-1.5" style={{ color: STATUS_COLOR[s] }}>{counts[s]}</span>
            </button>
          ))}
          <button
            onClick={load}
            className="cursor-pointer text-[12px] px-3.5 py-1.5 rounded-full ml-auto"
            style={{ background: "transparent", border: "0.5px solid #34343c", color: "#8b8b94", fontFamily: "inherit" }}
          >
            ↻ Refresh
          </button>
        </div>

        {/* queue */}
        {visible.length === 0 ? (
          <div className="p-8 text-center" style={card}>
            <p className="m-0 text-[13px]" style={{ color: "#f5f5f0" }}>
              {tab === "open" ? "No open reports" : `No ${tab} reports`}
            </p>
            <p className="m-0 mt-1 text-[11px]" style={{ color: "#8b8b94" }}>
              {tab === "open" ? "The queue is clear." : "Nothing here yet."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {visible.map((r) => {
              const about = byTheCheck(r);
              return (
              <div key={r.id} className="p-4" style={card}>
                <div className="flex items-center gap-2.5 flex-wrap mb-2">
                  <span className="text-[10px] px-2 py-0.5 rounded-full"
                    style={{ background: "rgba(255,255,255,0.06)", border: `0.5px solid ${STATUS_COLOR[r.status]}55`, color: STATUS_COLOR[r.status] }}>
                    {REASON_LABEL[r.reason] ?? r.reason}
                  </span>
                  <span className="text-[11px]" style={{ color: "#8b8b94" }}>
                    {about ? `a ${about.what}` : where(r)} · {timeAgo(r.created_at)}
                  </span>
                </div>

                <p className="m-0 text-[13px]" style={{ color: "#f5f5f0" }}>
                  <a href={`/users/${r.reported_username}`} style={{ color: "#9cc4f0", textDecoration: "none" }}>
                    @{r.reported_username}
                  </a>
                  {about
                    ? <span style={{ color: "#8b8b94" }}> added a {about.what} the automatic check wasn&apos;t sure about</span>
                    : <><span style={{ color: "#8b8b94" }}> reported by </span>@{r.reporter_username}</>}
                </p>

                {about && (
                  /* A link, not the picture: it may be one nobody wants to
                     see without choosing to. */
                  <a href={about.url} target="_blank" rel="noopener noreferrer" className="inline-block mt-1.5 text-[12px]" style={{ color: "#9cc4f0" }}>
                    Open the {about.what}
                  </a>
                )}

                {r.description && !about && (
                  <p className="m-0 mt-1.5 text-[12px] leading-relaxed" style={{ color: "#c0c0c8" }}>
                    &ldquo;{r.description}&rdquo;
                  </p>
                )}

                {r.message_content && (
                  <p className="m-0 mt-1.5 text-[11px] px-3 py-2 rounded-lg"
                    style={{ background: "rgba(10,10,14,0.8)", border: "0.5px solid #2e2e38", color: "#9a9aa2", whiteSpace: "pre-line", maxHeight: 160, overflow: "auto" }}>
                    Reported {r.context === "post" ? "post" : r.context === "comment" ? "comment" : "message"}: &ldquo;{r.message_content}&rdquo;
                  </p>
                )}

                {contentLink(r) && (
                  <p className="m-0 mt-1.5 text-[11.5px]">
                    {r.content_gone ? (
                      <span style={{ color: "#8b8b94" }}>The {r.context} has been removed.</span>
                    ) : (
                      <a href={contentLink(r)!} target="_blank" rel="noopener" style={{ color: "#9cc4f0", textDecoration: "none" }}>
                        Open the {r.context} ↗
                      </a>
                    )}
                  </p>
                )}

                <div className="flex gap-2 mt-3 flex-wrap">
                  {contentLink(r) && !r.content_gone && (
                    <button onClick={() => removeContent(r)} disabled={busyId === r.id}
                      className="cursor-pointer text-[11px] px-3 py-1.5 rounded-lg"
                      style={{ background: "#111114", border: "1px solid #33333c", color: "#ff8a80", fontFamily: "inherit" }}>
                      Remove {r.context}
                    </button>
                  )}
                  {r.status !== "actioned" && (
                    <button onClick={() => resolve(r, "actioned")} disabled={busyId === r.id}
                      className="cursor-pointer text-[11px] px-3 py-1.5 rounded-lg"
                      style={{ background: "#111114", border: "1px solid #33333c", color: "#97c459", fontFamily: "inherit" }}>
                      Mark actioned
                    </button>
                  )}
                  {r.status === "open" && (
                    <button onClick={() => resolve(r, "reviewed")} disabled={busyId === r.id}
                      className="cursor-pointer text-[11px] px-3 py-1.5 rounded-lg"
                      style={{ background: "#111114", border: "1px solid #33333c", color: "#f5f5f0", fontFamily: "inherit" }}>
                      Mark reviewed
                    </button>
                  )}
                  {r.status !== "dismissed" && (
                    <button onClick={() => resolve(r, "dismissed")} disabled={busyId === r.id}
                      className="cursor-pointer text-[11px] px-3 py-1.5 rounded-lg"
                      style={{ background: "transparent", border: "0.5px solid #3a3a42", color: "#8b8b94", fontFamily: "inherit" }}>
                      Dismiss
                    </button>
                  )}
                  {r.status !== "open" && (
                    <button onClick={() => resolve(r, "open")} disabled={busyId === r.id}
                      className="cursor-pointer text-[11px] px-3 py-1.5 rounded-lg"
                      style={{ background: "transparent", border: "0.5px solid #3a3a42", color: "#8b8b94", fontFamily: "inherit" }}>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
