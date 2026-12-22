import { NextResponse } from "next/server";
import { makeCoverAction } from "@/lib/actions";

/** Makes the cover for one story by id. Used for checks from outside the page. */
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const id = new URL(req.url).searchParams.get("item");
  if (!id) return NextResponse.json({ error: "item is required" }, { status: 400 });
  return NextResponse.json(await makeCoverAction(id));
}
