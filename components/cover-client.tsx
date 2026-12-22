"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { makeCoverAction } from "@/lib/actions";

/** One tap makes the cover image for a story: icon, title, subtitle if needed. */
export function CoverButton({ itemId, coverUrl }: { itemId: string; coverUrl: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function make() {
    setBusy(true);
    setError(null);
    const r = await makeCoverAction(itemId);
    if (r.error) setError(r.error);
    else router.refresh();
    setBusy(false);
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      {coverUrl && (
        <a href={coverUrl} target="_blank" rel="noreferrer noopener" className="btn">
          Open the cover
        </a>
      )}
      <button type="button" className="btn" onClick={() => void make()} disabled={busy}>
        {busy ? "Making the cover…" : coverUrl ? "Remake the cover" : "Make the cover"}
      </button>
      {error && (
        <span className="font-mono text-[0.62rem] leading-relaxed text-[var(--tally)]">
          {error}
        </span>
      )}
    </span>
  );
}
