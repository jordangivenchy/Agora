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
     chat    chat lines a second */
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
  return <CrowdPreview people={Math.min(5000, num("n", 40))} guests={Math.min(20000, num("guests", 0))} emoji={num("emoji", 0)} chat={num("chat", 0)} />;
}
