import { notFound } from "next/navigation";
import TablePreview from "@/components/agora/TablePreview";

/* The roundtable (a prototype room format) with a made-up panel talking
   at it: the table, the audience's gallery and the camera's cuts,
   without a call, an account or the database. On a development server
   only; anywhere else there is no such page.

   /dev/table?n=5&audience=40
     n         people at the table, 2 to 8
     audience  people listening, seated in the gallery
     at        hold the picture at this second of the scripted talk
               (0 to 44): the shot is the one the rules give there
     form      1 = the "Start a room" form over it, to look at the
               format choice (there while lib/features ROUNDTABLE is on;
               do not press Create: it would make a real room) */
export default async function TablePreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const q = await searchParams;
  const num = (key: string, fallback: number | null) => {
    const raw = Array.isArray(q[key]) ? q[key]?.[0] : q[key];
    const v = Number(raw);
    return raw != null && raw !== "" && Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return <TablePreview people={Math.max(2, Math.min(8, Math.round(num("n", 5) ?? 5)))} audience={Math.min(5000, Math.round(num("audience", 40) ?? 40))} at={num("at", null)} form={num("form", 0) === 1} />;
}
