"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { optionTone } from "@/components/ui/primitives";
import { fetchMachineView } from "@/lib/lab/viz/machine-client";
import type { MachineView as MachineViewId } from "@/lib/lab/viz/viz-link";
import { machineClock, machineWhen } from "@/lib/lab/viz/machine-format";
import { machineReportCard, type MachineView } from "@/lib/system/machine-view";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { MachineLifeline } from "@/components/rnd/lab/viz/machine/machine-lifeline";
import { MachineReportCard } from "@/components/rnd/lab/viz/machine/machine-report-card";
import { MachineAutopsy } from "@/components/rnd/lab/viz/machine/machine-autopsy";
import { MachinePool } from "@/components/rnd/lab/viz/machine/machine-pool";

/**
 * MACHINE MODE: THE SPARK'S OWN RECORDS OF ITS MEMORY DEATHS (Visualize v2,
 * row 22, the Eight Deaths).
 *
 * The kernel kills a process when the box cannot find memory; the journal
 * keeps its own account of each kill, and systemd keeps one of every ComfyUI
 * life. The journal import saved those lines into the cockpit before the
 * journal rotated. This mode lays them out: every ComfyUI life with the kills
 * on it, the guardian's report card from the records alone, and each kill
 * opened as an autopsy.
 *
 * It reads one GET and changes nothing. What it shows are machine records
 * about the owner's box: they are never part of an export. Nothing here is
 * causal: a Run is placed beside a kill because its span covers the kill's
 * moment, and it says so.
 *
 * Its second view is THE POOL (v2 row 12): the unified memory by owner,
 * second by second, over one window (machine-pool.tsx), with a GET of its
 * own. Each view reads only when it is shown.
 */

export interface MachineModeProps {
  /** Which view: the deaths (default) or the Pool. */
  readonly view?: MachineViewId;
  /** The Pool's window (`run:<id>` or `log:<file>`); null for its default. */
  readonly poolWindow?: string | null;
  /** The shell's address writer; without it the view keeps its own state. */
  readonly onChange?: (view: MachineViewId, poolWindow: string | null) => void;
}

const VIEWS: readonly { id: MachineViewId; label: string; hint: string }[] = [
  { id: "deaths", label: "The deaths", hint: "Every kernel OOM kill as an autopsy, every ComfyUI life, and the guardian's report card" },
  { id: "pool", label: "The pool", hint: "Who holds the unified memory, second by second: the torch allocator, ComfyUI's pages, MemAvailable, and what nobody accounts for" },
];

export function MachineMode({ view: viewProp = "deaths", poolWindow: windowProp = null, onChange }: MachineModeProps) {
  const [localView, setLocalView] = useState<MachineViewId>(viewProp);
  const [localWindow, setLocalWindow] = useState<string | null>(windowProp);
  const current = onChange ? viewProp : localView;
  const poolWindow = onChange ? windowProp : localWindow;
  const change = (next: MachineViewId, window: string | null) => {
    if (onChange) onChange(next, window);
    else {
      setLocalView(next);
      setLocalWindow(window);
    }
  };
  return (
    <section aria-label="Machine mode" className="min-w-0 space-y-3">
      <div role="group" aria-label="The machine: the deaths or the pool" className="flex w-max gap-0.5 rounded-md border border-line bg-panel/60 p-0.5">
        {VIEWS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={current === entry.id}
            title={entry.hint}
            onClick={() => { if (current !== entry.id) change(entry.id, poolWindow); }}
            className={cn("focusable rounded px-2.5 py-0.5 text-meta font-semibold", optionTone(current === entry.id))}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {current === "pool"
        ? <MachinePool windowId={poolWindow} onWindowChange={(window) => change("pool", window)} />
        : <MachineDeaths onOpenPool={(window) => change("pool", window)} />}
    </section>
  );
}

function MachineDeaths({ onOpenPool }: { onOpenPool: (windowId: string) => void }) {
  const [view, setView] = useState<MachineView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchMachineView(controller.signal).then(
      (next) => {
        setView(next);
        setSelected((current) => current ?? next.deaths.at(-1)?.index ?? null);
      },
      (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => controller.abort();
  }, []);

  const card = useMemo(() => (view ? machineReportCard(view) : null), [view]);

  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">{error}</p>;
  if (!view || !card) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Reading the machine&apos;s records…</p>;

  const clock = machineClock(view.offsetMinutes);
  const journal = view.imports.filter((entry) => entry.kind === "journal");
  const memwatch = view.imports.filter((entry) => entry.kind === "memwatch");
  const death = view.deaths.find((entry) => entry.index === selected) ?? null;

  if (journal.length === 0) {
    return (
      <section aria-label="The deaths" className="space-y-2 rounded-lg border border-dashed border-line bg-panel/40 px-4 py-6">
        <h2 className="text-sm font-semibold text-fg">The machine</h2>
        <p className="max-w-3xl text-xs leading-relaxed text-fg/85">
          No journal import is in this cockpit yet, so there is nothing to lay out. The kernel&apos;s OOM kills and ComfyUI&apos;s lives are taken in by
          {" "}<span className="font-mono">POST /api/system/host-logs/journal</span>, with a <span className="font-mono">journalctl -o short-iso-precise</span> dump as its plain-text body (the API reference under Tools › API describes it); this page only reads.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="The deaths" className="min-w-0 space-y-3">
      <header className="space-y-1">
        <h2 className="text-sm font-semibold text-fg">The machine: {view.deaths.length === 8 ? "the eight deaths" : `${view.deaths.length} deaths`}, in the kernel&apos;s own words</h2>
        <p className="max-w-5xl text-xs leading-relaxed text-fg/85">
          Every time the Spark ran out of memory the kernel chose a process and killed it, and wrote down what it held. These are those records, kept from the system journal
          ({machineWhen(view.firstAt, clock)} to {machineWhen(view.lastAt, clock)}), laid beside every ComfyUI life systemd recorded, what the cockpit&apos;s ledger says was running,
          the memwatch samples of the minutes before, and what the guardian&apos;s records say it decided. Nothing here says why a death happened.
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
          <ProvenanceTag kind="journal" detail={journal.map((entry) => `${entry.sourceName}: imported ${entry.importedAt}, sha256 ${entry.contentSha256.slice(0, 12)}`).join("; ")} />
          <span>
            {journal.reduce((sum, entry) => sum + entry.rowsWritten, 0).toLocaleString("en-US")} kept lines from {journal.length} journal import{journal.length === 1 ? "" : "s"}
            {" "}({journal.reduce((sum, entry) => sum + entry.linesDropped, 0).toLocaleString("en-US")} other lines dropped unread)
          </span>
          <ProvenanceTag kind="memwatch" detail={memwatch.map((entry) => `${entry.sourceName}: ${entry.rowsWritten} samples`).join("; ") || "none imported"} />
          <span>{memwatch.reduce((sum, entry) => sum + entry.rowsWritten, 0).toLocaleString("en-US")} memwatch samples from {memwatch.length} log{memwatch.length === 1 ? "" : "s"}</span>
          <span className={view.selftest.ok ? "" : "font-semibold text-danger"}>
            · the kernel-record reader {view.selftest.ok ? "passed" : "FAILED"} its self-test ({view.selftest.checks.filter((check) => check.ok).length}/{view.selftest.checks.length} known answers{view.selftest.ok ? "" : `: ${view.selftest.checks.filter((check) => !check.ok).map((check) => check.name).join("; ")}`})
          </span>
          <span>· times in {clock.label}</span>
        </p>
      </header>
      <MachineLifeline view={view} selected={selected} onSelect={setSelected} />
      <MachineReportCard view={view} card={card} selected={selected} onSelect={setSelected} />
      {death && <MachineAutopsy view={view} death={death} onOpenPool={onOpenPool} />}
    </section>
  );
}
