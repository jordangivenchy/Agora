import { notFound } from "next/navigation";
import RoomCamPreview from "@/components/agora/RoomCamPreview";

/* The room cam against every arrangement a recording can be filmed in,
   with a made-up audience: for looking at where the cam sits and how it
   looks, without a recording. On a development server only; anywhere
   else there is no such page.

   /dev/roomcam?people=1,2,3,4,5,6,7,8,9&screens=0&cols=3
     people   one frame for each number of people on stage
     screens  shared screens in every frame
     cols     frames across
     layout   centred = as recordings were filmed before the cam (no cam)
     big      1 = one frame at the recording's own size (1920×1080), with
              the real cam in it:
     n        people in the audience
     chat     chat lines a second
     emoji    reactions a second (one in five from the stage) */
export default async function RoomCamPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const q = await searchParams;
  const one = (key: string) => (Array.isArray(q[key]) ? q[key]?.[0] : q[key]) ?? "";
  const num = (key: string, fallback: number) => {
    const v = Number(one(key));
    return one(key) !== "" && Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  const people = (one("people") || "1,2,3,4,5,6,7,8,9")
    .split(",")
    .map((s) => Math.floor(Number(s)))
    .filter((v) => v >= 1 && v <= 9);
  return (
    <RoomCamPreview
      audience={Math.min(5000, num("n", 40))}
      chat={Math.min(20, num("chat", 0.7))}
      emoji={Math.min(20, num("emoji", 0))}
      people={people.length ? people : [1]}
      screens={Math.min(2, num("screens", 0))}
      cols={Math.max(1, Math.min(5, num("cols", 3)))}
      big={one("big") === "1"}
      layout={one("layout") === "centred" ? "centred" : "left"}
    />
  );
}
