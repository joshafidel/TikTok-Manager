import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, items } from "@/db";
import { ensurePool, writeNextScripts } from "@/lib/pool";

/**
 * Fills one account's ten from outside the page: ?channel=tally. With
 * &force=1 everything in it that was not typed in by hand goes first. Writes
 * as many scripts as fit in one run; call again to finish the rest.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const q = new URL(req.url).searchParams;
  const channelId = q.get("channel");
  if (!channelId)
    return NextResponse.json({ error: "channel is required" }, { status: 400 });

  if (q.get("force") === "1") {
    await db
      .update(items)
      .set({
        archived: true,
        archivedReason: "stale",
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(items.channelId, channelId),
          eq(items.archived, false),
          eq(items.fromUser, false),
        ),
      );
  }

  const started = Date.now();
  const filled = await ensurePool(channelId);
  let written = 0;
  let remaining = -1;
  let error: string | undefined;
  while (Date.now() - started < 230_000) {
    const r = await writeNextScripts(channelId);
    written += r.written;
    remaining = r.remaining;
    error = r.error;
    if (r.remaining === 0 || r.written === 0) break;
  }
  return NextResponse.json({
    channelId,
    added: filled.added,
    written,
    remaining,
    error,
  });
}
