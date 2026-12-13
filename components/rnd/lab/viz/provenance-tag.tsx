"use client";

import { LAB_PROVENANCE, type LabProvenanceKind } from "@/lib/lab/viz/provenance";

/**
 * WHERE A LAYER COMES FROM, as a small tag beside it: receipt, flight, trace,
 * measured, telemetry, or depiction (drawn, not measured); a trainer's
 * preview carries the depiction's diamond too (drawn by a sampler, not a take). Colours are theme
 * tokens; the title says what the kind means and, when given, the writer.
 */
export function ProvenanceTag({ kind, detail }: { kind: LabProvenanceKind; detail?: string }) {
  const style = LAB_PROVENANCE[kind];
  const colour = `var(${style.token})`;
  return (
    <span
      title={detail ? `${style.meaning}. ${detail}` : style.meaning}
      data-provenance={kind}
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-px font-mono text-3xs uppercase leading-4 tracking-wider"
      style={{ color: colour, borderColor: `color-mix(in srgb, ${colour} 45%, transparent)`, background: `color-mix(in srgb, ${colour} 9%, transparent)` }}
    >
      {kind === "depiction" || kind === "preview" ? "◇ " : ""}
      {style.label}
    </span>
  );
}
