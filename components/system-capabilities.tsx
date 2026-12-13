"use client";

import { useState } from "react";
import { LabEnginesTab } from "@/components/rnd/lab/engines-tab";
import { PanelTitle, PILL, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/* What the report holds for each workflow, said before it is read. */
const HOLDS = ["Runs here or not", "Model files", "Memory policy", "Recorded Runs"] as const;

/**
 * WHAT THIS MACHINE CAN MAKE (System page; a readable panel since the overhaul of 2026-11-17). System and Lab use the
 * same package, file and per-Run evidence reader. It is read on request, never on arrival: it checks every workflow's
 * dependencies.
 */
export function SystemCapabilities() {
  const [open, setOpen] = useState(false);
  return (
    <section aria-labelledby="system-capabilities-title" className="zb-sys-glass min-w-0 rounded-2xl p-5 sm:p-6">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 flex-[1_1_24rem]">
          <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-accent">What this machine can make</p>
          <PanelTitle as="h3" id="system-capabilities-title" className="mt-1">Workflow capabilities</PanelTitle>
          <p className="mt-1 text-meta leading-relaxed text-muted">Which render workflows this machine can run: their host scope, model files, memory policy and recorded Runs. Read on request: it checks every workflow&apos;s dependencies.</p>
          <ul aria-label="What the report holds for each workflow" className="mt-3 flex min-w-0 flex-wrap gap-1.5">
            {HOLDS.map((hold) => <li key={hold} className={cn(PILL, "px-2.5 py-0.5 text-2xs text-fg/80")}>{hold}</li>)}
          </ul>
        </div>
        <button type="button" aria-expanded={open} aria-controls="system-workflow-capabilities"
          onClick={() => setOpen((value) => !value)}
          className={buttonClass(open ? "subtle" : "primary", "md", "shrink-0")}>
          {open ? "Hide workflow capabilities" : "Read workflow capabilities"}
        </button>
      </div>
      {open && <div id="system-workflow-capabilities" className="mt-5 min-w-0 border-t border-line/70 pt-5"><LabEnginesTab /></div>}
    </section>
  );
}
