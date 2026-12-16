import { NextResponse } from "next/server";
import { videosOn } from "@/lib/videos/server";

/* GET /api/videos → { on }: whether the site takes videos in posts just
   now (the post window shows its Video button by it). */
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ on: videosOn() !== null });
}
