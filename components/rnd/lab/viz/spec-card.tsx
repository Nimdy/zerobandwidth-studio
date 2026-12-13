"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import { benchLine, benchSpecRows } from "@/lib/lab/viz/bench-line";
import type { NegativeBranchFlight } from "@/lib/lab/viz/negative-branch";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { NegativeBranchCard } from "@/components/rnd/lab/viz/negative-branch-card";

/**
 * THE SPEC CARD: what ran, one row per recorded field with its writer, and
 * the one line a developer can paste. A field nothing recorded says "not
 * recorded"; nothing on this card is inferred. It opens on the branch that
 * never ran (Visualize v2, Prism beat 1): the negative's accounting beside
 * the take.
 */
export function SpecCard({
  bench,
  flight = null,
  take = null,
}: {
  bench: LabBench;
  flight?: (NegativeBranchFlight & { readonly record?: string }) | null;
  take?: { readonly atlasUrl: string; readonly atlas: LabPixelsMeta["atlas"] } | null;
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const rows = benchSpecRows(bench);
  const line = benchLine(bench);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <section aria-label="Spec card" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Spec · read from what ran</h3>
        <button type="button" onClick={() => void copy()} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-muted hover:border-line-strong hover:text-fg">
          {copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed: select the line" : "Copy benchmark line"}
        </button>
      </div>
      <NegativeBranchCard bench={bench} flight={flight} take={take} />
      <p className="select-all break-words rounded border border-line/60 bg-bg/70 px-2 py-1.5 font-mono text-2xs leading-relaxed text-fg/90">{line}</p>
      <dl className="grid gap-x-3 gap-y-1 text-meta sm:grid-cols-[minmax(7rem,auto)_minmax(0,1fr)]">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="pt-px text-muted">{row.label}</dt>
            <dd className="flex min-w-0 items-start gap-1.5">
              <span className={cn("min-w-0 break-words font-mono text-2xs leading-snug", row.recorded ? "text-fg/90" : "italic text-muted")}>{row.value}</span>
              <span className="ml-auto"><ProvenanceTag kind={row.provenance} detail={row.detail} /></span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
