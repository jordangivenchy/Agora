import { notFound } from "next/navigation";
import CrowdPreview from "@/components/agora/CrowdPreview";

/* A room's bowl with a made-up crowd in it, for looking at what is drawn
   over the crowd (emoji out of a figure, a chat line over one) without
   a call, an account or the database. On a development server only;
   anywhere else there is no such page.

   /dev/crowd?n=40&guests=10&emoji=6&chat=1
     n       people with accounts in the seats
     guests  people without, drawn as figures with no name
     emoji   reactions a second, from people picked at random
     chat    chat lines a second
     about   1 = the chat beside the bowl with what the call is about on
             top of it (a short one), 2 = a long one, host = as the host
             sees it before writing any
     invite  1 = the "invited you to join" card, refused = the same card
             after the invite could not be taken
     stage   queue = a room run as a line (four hands up in the aisle,
             someone at the mic), panel = the same hands staying seated,
             legacy = a database without the mode; each with the host's
             controls over it
     move    seconds a beat: the line walks up, the mic spot lights while
             its holder talks, and a listener sits down each beat (for
             n of 30 or more, without `stage`) */
export default async function CrowdPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const q = await searchParams;
  const num = (key: string, fallback: number) => {
    const v = Number(Array.isArray(q[key]) ? q[key]?.[0] : q[key]);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return <CrowdPreview people={Math.min(5000, num("n", 40))} guests={Math.min(20000, num("guests", 0))} emoji={num("emoji", 0)} chat={num("chat", 0)} about={String((Array.isArray(q.about) ? q.about[0] : q.about) ?? "")} invite={String((Array.isArray(q.invite) ? q.invite[0] : q.invite) ?? "")} stage={String((Array.isArray(q.stage) ? q.stage[0] : q.stage) ?? "")} move={num("move", 0)} />;
}
