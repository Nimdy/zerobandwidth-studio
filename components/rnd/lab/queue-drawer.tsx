"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SectionLabel } from "@/components/ui/primitives";
import {
  summarizeLabQueue,
  type LabQueueChain,
  type LabQueueItem,
  type LabQueueSnapshot,
} from "@/lib/lab/lab-queue";

/**
 * THE QUEUE, FROM EVERY TAB.
 *
 * One line always visible (what the card is doing), the rows on demand. It
 * reads the same `GET /api/queue` the project queue panel reads, so a Lab run
 * is seen exactly where a production batch is seen and "never --sync while a
 * batch is running" covers Lab work without a second list.
 *
 * Read-only on purpose. Stopping work stays on the owners that already hold
 * the stop switch; a second stop button here would be a second claim on the
 * same row.
 *
 * Running Upscale and Video -> Video chains are listed too (GET
 * /api/lab/chains?running=1): between windows and during their CPU master
 * they have no queue row, and a sync would stop them.
 *
 * COMPACT, ON COMPARE (review, 2026-09-26): the same line as a chip in the
 * tab row, and its rows open OVER the page under the chip instead of pushing
 * the page down, so opening the queue never moves the stage the takes are
 * fitted to. The rows are placed against the chip's positioned parent (the
 * Lab's tab row), right-aligned and never wider than it, so they stay on the
 * screen whether the chip ends the row or has wrapped under the tabs; right-
 * aligned to the chip itself, they ran off the left edge at 960 px. The chip
 * keeps to the row's right end (ml-auto) even when it wraps, so they open
 * directly under it. The chip always starts closed (a remembered open state
 * would cover the takes on arrival) and closes on Esc or a press outside it.
 */

const OPEN_STORAGE_KEY = "zb.rnd.lab.queue-open";
const CARD_TONE = { busy: "bg-warm", idle: "bg-good", unknown: "bg-danger" } as const;

function readOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(OPEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(OPEN_STORAGE_KEY, open ? "1" : "0");
  } catch {
    /* only the convenience is lost */
  }
}

export function LabQueueDrawer({ compact = false }: { readonly compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const chipRef = useRef<HTMLElement | null>(null);
  const [snapshot, setSnapshot] = useState<LabQueueSnapshot | null>(null);
  const [chains, setChains] = useState<LabQueueChain[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await fetch("/api/queue", { cache: "no-store" });
      if (!response.ok) throw new Error(`queue answered ${response.status}`);
      setSnapshot((await response.json()) as LabQueueSnapshot);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "the queue could not be read");
    }
    try {
      const response = await fetch("/api/lab/chains?running=1", { cache: "no-store" });
      if (response.ok) {
        const body = (await response.json()) as { chains: { chainId: string; label: string; step: string; stalled: boolean; windowsDone: number; windows: readonly unknown[] }[] };
        setChains(body.chains.map((chain) => ({ chainId: chain.chainId, label: chain.label, step: chain.step, stalled: chain.stalled, windowsDone: chain.windowsDone, windowCount: chain.windows.length })));
      }
    } catch {
      /* the queue line above is the one that must not lie; the chains are read again next time */
    }
  };

  useEffect(() => {
    if (!compact) setOpen(readOpen());
  }, []);

  /* The chip's rows cover the page, so Esc or a press anywhere outside the chip closes them. */
  useEffect(() => {
    if (!compact || !open) return;
    const view = globalThis.window;
    if (!view) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => {
      const chip = chipRef.current;
      if (chip && event.target && chip.contains(event.target as Node)) return;
      setOpen(false);
    };
    view.addEventListener("keydown", onKey);
    view.addEventListener("pointerdown", onPointer);
    return () => {
      view.removeEventListener("keydown", onKey);
      view.removeEventListener("pointerdown", onPointer);
    };
  }, [compact, open]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), open ? 4_000 : 15_000);
    return () => clearInterval(timer);
  }, [open]);

  const summary = summarizeLabQueue(snapshot, chains);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!compact) rememberOpen(next);
  };
  const headline = error ? `The queue could not be read: ${error}` : summary.headline;

  return (
    <section ref={chipRef} data-lab-queue={compact ? "chip" : "drawer"} className={cn("rounded-lg border border-line bg-panel/50", compact && "ml-auto min-w-[12rem] max-w-[28rem] flex-1")}>
      <button type="button" onClick={toggle} aria-expanded={open} title={compact ? headline : undefined} className={cn("focusable flex w-full min-w-0 items-center gap-2 px-3 text-left hover:bg-panel-2/40", compact ? "py-1.5" : "py-2")}>
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", CARD_TONE[summary.card])} />
        <SectionLabel as="span" className="shrink-0">Queue</SectionLabel>
        <span className="min-w-0 flex-1 truncate text-meta text-fg/90">{headline}</span>
        <span className="shrink-0 text-meta text-muted">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div data-lab-queue-rows className={cn("space-y-3 px-3 py-2.5", compact ? "absolute right-0 top-full z-30 mt-1 max-h-[min(32rem,70dvh)] w-[min(36rem,100%)] overflow-y-auto rounded-lg border border-line bg-panel shadow-xl" : "border-t border-line")}>
          <QueueRows title="Lab" rows={summary.lab} empty="No Lab run is queued or running." />
          <QueueRows title="Production" rows={summary.production} empty="No production job is on the card." />
          <QueueRows title="Planning passes · CPU, not the card" rows={summary.cpu} empty="No planning pass." />
          <div>
            <SectionLabel as="h3">Lab chains · Upscale and Video → Video</SectionLabel>
            {summary.chains.length === 0 ? (
              <p className="mt-1 text-meta text-muted/80">No chain is running.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {summary.chains.map((chain) => (
                  <li key={chain.chainId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta">
                    <span className={cn("uppercase tracking-wider", chain.stalled ? "text-warm" : "text-accent")}>{chain.stalled ? "stalled" : chain.step}</span>
                    <span className="text-fg/90">{chain.label}</span>
                    {chain.windowCount > 0 && <span className="font-mono text-2xs text-muted">{chain.windowsDone}/{chain.windowCount} windows</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-2xs leading-relaxed text-muted">
            A Lab render waits its turn behind production work and never interrupts it. Before new code is synced to this machine, this list must show no GPU row and no running chain.
          </p>
        </div>
      )}
    </section>
  );
}

function QueueRows({ title, rows, empty }: { title: string; rows: readonly LabQueueItem[]; empty: string }) {
  return (
    <div>
      <SectionLabel as="h3">{title}</SectionLabel>
      {rows.length === 0 ? (
        <p className="mt-1 text-meta text-muted/80">{empty}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {rows.map((row, index) => (
            <li key={row.jobId ?? row.promptId ?? `${title}-${index}`} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta">
              <span className={cn("uppercase tracking-wider", row.status === "running" ? "text-accent" : "text-muted")}>
                {row.stopRequested ? "stopping" : row.status}
              </span>
              <span className="text-fg/90">{row.kind}</span>
              <span className="min-w-0 truncate font-mono text-2xs text-muted">{row.shotLabel ?? row.resourceId ?? row.promptId ?? ""}</span>
              {row.waiting && <span className="w-full text-2xs text-warm">{row.waiting}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
