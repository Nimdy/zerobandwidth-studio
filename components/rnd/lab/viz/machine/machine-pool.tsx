"use client";

import { useEffect, useMemo, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { fetchPoolView } from "@/lib/lab/viz/pool-client";
import { machineClock, machineDuration, machineTime, machineWhen, type MachineClock } from "@/lib/lab/viz/machine-format";
import { POOL_DRAWN_CHECK_PREFIX, POOL_SEGMENT_STYLE, POOL_STATE_STYLE, poolReadoutRows, poolWorstColumn } from "@/lib/lab/viz/pool-chart";
import {
  POOL_DISJOINT,
  POOL_HOLD_MS,
  poolClosureSummary,
  poolColumns,
  poolCounterDelta,
  poolPartitionCheck,
  poolPinsFromLog,
  type PoolPin,
} from "@/lib/system/pool-ledger";
import { gemmaHypothesisCard, type PoolView, type PoolWindowChoice } from "@/lib/system/pool-view";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { PoolChart } from "@/components/rnd/lab/viz/machine/machine-pool-chart";

/**
 * THE POOL (Visualize v2 row 12, merged with "Who Holds the Box"): one
 * ledger of the Spark's unified memory, by owner, second by second, over one
 * window, from the counters the cockpit recorded. Each flight seal's torch
 * series gives ComfyUI's allocator; the memwatch logs give ComfyUI's resident
 * pages and MemAvailable; MemTotal is read on this host now. Whatever those do
 * not account for is drawn as its own UNATTRIBUTED band, computed, never
 * hidden or spread; where MemAvailable was not read the remainder is NOT READ.
 * MemAvailable hangs down from the MemTotal line in every second, so the
 * floors read against its lower edge; where the counters pass MemTotal the
 * second is ACCOUNTING OPEN and the stretch the owners and MemAvailable both
 * claim is hatched over them, each band still at the height it was read.
 *
 * One GET per window. Choosing a window is the only request; hovering and the
 * scrub move the readout. Nothing here is causal, and the one question the
 * view raises about the text encoder is labelled a hypothesis with the
 * evidence each way.
 */

const GIB = 1024;

function gib(mb: number | null, digits = 1): string {
  return mb === null ? "not read" : `${(mb / GIB).toFixed(digits)} GiB`;
}

function windowLabel(choice: PoolWindowChoice, clock: MachineClock): string {
  if (choice.kind === "log") return `${choice.sourceName} · ${machineWhen(choice.startAt, clock)} to ${machineTime(Date.parse(choice.endAt), clock)} · the whole log`;
  const what = choice.packageId ?? (choice.stage ? `${choice.runKind} ${choice.stage}` : choice.runKind ?? "a prompt");
  const reads = [choice.torch ? "torch" : null, choice.memwatch ? "memwatch" : null].filter(Boolean).join(" + ");
  return `${machineWhen(choice.startAt, clock)} · ${what} · ${choice.memoryMode ?? "mode not recorded"}${choice.status && choice.status !== "succeeded" ? ` · ${choice.status}` : ""} · ${reads}`;
}

function pinText(pin: PoolPin): string {
  if (pin.kind === "load") return `${pin.model ?? "a model"} loaded${pin.mb !== null ? ` ${pin.mb.toLocaleString("en-US", { minimumFractionDigits: 2 })} MB` : ""}${pin.fullLoad === false ? " (partially)" : ""}`;
  if (pin.kind === "sampler") return `sampler bar ${pin.steps ?? "?"} complete${pin.secondsPerStep !== null ? `, ${pin.secondsPerStep.toFixed(2)} s/step` : ""}`;
  if (pin.kind === "executed") return `prompt executed${pin.seconds !== null ? ` in ${pin.seconds.toFixed(1)} s` : ""}`;
  if (pin.kind === "unload") return `unloaded partially${pin.mb !== null ? `, ${pin.mb.toLocaleString("en-US")} MB freed` : ""}`;
  return `${pin.steps ?? "?"} models unloaded`;
}

export function MachinePool({ windowId, onWindowChange }: { windowId: string | null; onWindowChange: (windowId: string | null) => void }) {
  const [view, setView] = useState<PoolView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fetchPoolView(windowId, controller.signal).then(
      (next) => { setView(next); setHover(null); setPinned(null); },
      (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => controller.abort();
  }, [windowId]);

  const win = view?.window ?? null;
  const totalMb = win?.totalRefusal ? null : view?.total.mb ?? null;
  const columns = useMemo(() => (win ? poolColumns(win.series, win.startMs, win.endMs, totalMb) : []), [win, totalMb]);
  const summary = useMemo(() => poolClosureSummary(columns, totalMb), [columns, totalMb]);
  const partition = useMemo(() => poolPartitionCheck(), []);
  const pins = useMemo(() => (win ? win.logs.flatMap((log) => poolPinsFromLog(log.lines, log.promptId)) : []), [win]);
  const worst = useMemo(() => poolWorstColumn(columns), [columns]);
  const card = useMemo(() => (view ? gemmaHypothesisCard(view.hypothesis) : null), [view]);

  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">{error}</p>;
  if (!view || !card) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Reading the pool&apos;s records…</p>;

  const clock = machineClock(view.offsetMinutes);
  const withheld = !view.selftest.ok || !partition.ok || summary.failed > 0;
  const drawnChecks = view.selftest.checks.filter((check) => check.name.startsWith(POOL_DRAWN_CHECK_PREFIX)).length;
  const cursor = hover ?? pinned ?? worst;
  const column = cursor >= 0 ? columns[cursor] ?? null : null;
  const rows = column ? poolReadoutRows(column) : [];
  const nearPin = column ? pins.reduce<PoolPin | null>((best, pin) => (Math.abs(pin.tMs - column.tMs) <= 5_000 && (!best || Math.abs(pin.tMs - column.tMs) < Math.abs(best.tMs - column.tMs)) ? pin : best), null) : null;
  const nearDelta = nearPin && nearPin.kind === "load" && win ? poolCounterDelta(win.series, "torchReservedMb", nearPin.requestedMs ?? nearPin.tMs, nearPin.tMs) : null;
  const groups: { label: string; entries: PoolWindowChoice[] }[] = [
    { label: "Renders with a flight record (the torch series)", entries: view.windows.filter((entry) => entry.kind === "run" && entry.torch) },
    { label: "Renders a memwatch log covers", entries: view.windows.filter((entry) => entry.kind === "run" && !entry.torch && entry.memwatch) },
    { label: "Whole memwatch logs", entries: view.windows.filter((entry) => entry.kind === "log") },
  ].filter((group) => group.entries.length > 0);
  const selectedId = win?.id ?? "";
  const writers = win ? [...new Set(win.series.map((series) => series.writer))] : [];

  return (
    <section aria-label="The pool" className="min-w-0 space-y-3">
      <header className="space-y-1">
        <h2 className="text-sm font-semibold text-fg">The pool: who holds the Spark&apos;s memory, second by second</h2>
        <p className="max-w-5xl text-xs leading-relaxed text-fg/85">
          On the GB10 the GPU and the CPU share one pool of memory, and no single counter says who holds it. This lays the counters the cockpit recorded side by side, one
          column a second, stacked into a column as tall as MemTotal: ComfyUI&apos;s torch allocator from each flight record, ComfyUI&apos;s own resident pages and MemAvailable from
          the memwatch logs. What they do not account for is drawn as its own band, <strong className="text-warm">UNATTRIBUTED</strong>, and never spread over the others. Where
          MemAvailable was not read the remainder holds free memory too and is drawn as <em>not read</em>. MemAvailable hangs down from the MemTotal line in every second, so its lower edge is where
          the floors are read; where the counters pass MemTotal the second is <strong className="text-danger">ACCOUNTING OPEN</strong>: the owners still stack up from zero and MemAvailable still hangs
          from the line, each at the height it was read, and the stretch both claim is hatched over them.
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
          <ProvenanceTag kind="flight" detail="torch reserved and active: each prompt's flight seal (the status polls' /system_stats readings), and ComfyUI's own log lines" />
          <ProvenanceTag kind="memwatch" detail="MemAvailable and ComfyUI's VmRSS: the hand-run sampler, every 2 s" />
          <ProvenanceTag kind="telemetry" detail="each Run's MemAvailable just before its submission, and the lowest a status poll saw" />
          <ProvenanceTag kind="ledger" detail="the Runs whose spans meet the window, by time" />
          <ProvenanceTag kind="journal" detail="ComfyUI's lives and the kernel's kills" />
          <ProvenanceTag kind="code" detail={`${view.total.detail} The floors are this build's Spark constants.`} />
          <span className={view.selftest.ok && partition.ok ? "" : "font-semibold text-danger"}>
            the ledger {view.selftest.ok && partition.ok ? "passed" : "FAILED"} its self-test ({view.selftest.checks.filter((check) => check.ok).length}/{view.selftest.checks.length} known answers, two of them a double count it must refuse{drawnChecks > 0 ? `, ${drawnChecks} the drawing's, among them an open second whose MemAvailable clears a floor` : ""}{partition.ok ? "" : `; partition: ${partition.detail}`})
          </span>
        </p>
      </header>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor="machine-pool-window" className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Window</label>
        <Select id="machine-pool-window" aria-label="The Pool's window" size="sm" inline className="min-w-0 max-w-full flex-1 font-mono" value={selectedId} onChange={(event) => onWindowChange(event.target.value || null)}>
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.entries.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.id === view.defaultWindowId ? "★ " : ""}{windowLabel(entry, clock)}</option>
              ))}
            </optgroup>
          ))}
        </Select>
        {view.defaultWindowId && <span className="text-2xs text-muted">★ the default: the last render with a flight record</span>}
      </div>

      {view.windowRefusal && <p className="rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-meta text-danger">{view.windowRefusal}</p>}

      {!win ? (
        <p className="rounded-lg border border-dashed border-line bg-panel/40 px-4 py-6 text-xs text-muted">No window is on record: no flight record kept a torch series, and no memwatch log was imported.</p>
      ) : withheld ? (
        <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">
          The ledger FAILED its own checks, so its columns are withheld here: {[...view.selftest.checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.detail}`), partition.ok ? null : partition.detail, summary.firstFailure].filter(Boolean).join("; ")}
        </p>
      ) : (
        <div className="min-w-0 space-y-2 rounded-lg border border-line bg-panel/60 p-3">
          <p className="text-2xs leading-snug text-fg/85">
            {machineWhen(new Date(win.startMs).toISOString(), clock)} to {machineTime(win.endMs, clock)} ({machineDuration((win.endMs - win.startMs) / 1000)}, {summary.columns.toLocaleString("en-US")} seconds):{" "}
            <span style={{ color: "var(--color-good)" }}>{summary.closed.toLocaleString("en-US")} close on MemTotal</span>
            {summary.open > 0 && <>, <strong className="text-danger">{summary.open.toLocaleString("en-US")} ACCOUNTING OPEN</strong> (the counters pass MemTotal by up to {gib(summary.maxOverlapMb)})</>}
            {summary.notRead > 0 && <>, {summary.notRead.toLocaleString("en-US")} with MemAvailable not read</>}
            {summary.noTotal > 0 && <>, {summary.noTotal.toLocaleString("en-US")} with no MemTotal</>}
            {summary.empty > 0 && <>, {summary.empty.toLocaleString("en-US")} with nothing read</>}
            . Read here: {writers.length > 0 ? writers.map((writer) => (writer === "flight" ? "the torch series" : "memwatch")).join(" and ") : "nothing"}.
            {totalMb === null && <strong className="text-danger"> {win.totalRefusal ?? view.total.detail}</strong>}
          </p>
          <PoolChart
            columns={columns}
            startMs={win.startMs}
            endMs={win.endMs}
            totalMb={totalMb}
            hostFloorGib={view.floors.hostGib}
            runs={win.runs}
            lives={win.lives}
            kills={win.kills}
            switches={win.switches}
            pins={pins}
            clock={clock}
            cursor={cursor}
            onHover={setHover}
            label={`The pool from ${machineWhen(new Date(win.startMs).toISOString(), clock)}: ${summary.columns} seconds, ${summary.closed} closed, ${summary.open} open, ${summary.notRead} with MemAvailable not read`}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor="machine-pool-second" className="text-2xs text-muted">Second</label>
            <input
              id="machine-pool-second"
              type="range"
              aria-label="The second the readout shows"
              min={0}
              max={Math.max(0, columns.length - 1)}
              step={1}
              value={Math.max(0, cursor)}
              onChange={(event) => { setPinned(Number(event.target.value)); setHover(null); }}
              className="min-w-0 flex-1 accent-[var(--color-accent)]"
            />
          </div>
          <div aria-live="polite" className="grid min-w-0 gap-x-4 gap-y-0.5 text-2xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <p className="font-mono text-fg sm:col-span-2">
              {column ? (
                <>
                  {machineWhen(new Date(column.tMs).toISOString(), clock)} ({new Date(column.tMs).toISOString().slice(11, 19)}Z) ·{" "}
                  <span style={{ color: `var(${POOL_STATE_STYLE[column.state].token})` }}>{POOL_STATE_STYLE[column.state].label}</span>
                  {column.bucketed ? " · a merged torch bucket stands for this second" : ""}
                </>
              ) : "no second"}
            </p>
            {rows.map((row) => (
              <p key={row.id} className="flex min-w-0 items-baseline gap-1.5">
                <span aria-hidden className="inline-block size-2 shrink-0 rounded-sm" style={{ background: row.id === "overlap" ? "var(--color-danger)" : `var(${POOL_SEGMENT_STYLE[row.id].token})` }} />
                <span className="shrink-0 text-fg">{row.label}</span>
                <span className="shrink-0 font-mono text-fg">{gib(row.mb, 2)}</span>
                <span className="min-w-0 truncate text-muted" title={`${row.note}${row.source ? ` · ${row.source}` : ""}`}>{row.writer ?? "no writer"}{row.source ? ` · ${row.source.length > 20 ? row.source.slice(0, 8) : row.source}` : ""} · {row.note}</span>
              </p>
            ))}
            <p className="min-w-0 truncate text-muted sm:col-span-2" title={nearPin ? pinText(nearPin) : undefined}>
              {nearPin
                ? <>ComfyUI&apos;s log, {((nearPin.tMs - (column?.tMs ?? 0)) / 1000).toFixed(1)} s from this second: {pinText(nearPin)}{nearDelta ? ` · torch reserved ${Math.round(nearDelta.beforeMb).toLocaleString("en-US")} → ${Math.round(nearDelta.afterMb).toLocaleString("en-US")} MiB at the nearest samples either side of its request and load lines (by time)` : ""}</>
                : "no ComfyUI log line within 5 s of this second"}
            </p>
          </div>
        </div>
      )}

      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="How the pool is read" className="min-w-0 space-y-1.5 rounded-lg border border-line bg-panel/60 p-3 text-2xs leading-snug">
          <h3 className="font-semibold uppercase tracking-[0.14em] text-muted">How it is read</h3>
          <ul className="space-y-0.5">
            {(["torch-active", "torch-cache", "comfy-rss", "unattributed", "not-read", "available"] as const).map((id) => (
              <li key={id} className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span aria-hidden className="inline-block h-2.5 w-4 shrink-0 rounded-sm" style={{ background: `var(${POOL_SEGMENT_STYLE[id].token})`, opacity: POOL_SEGMENT_STYLE[id].hatch ? 0.7 : Math.max(0.45, POOL_SEGMENT_STYLE[id].alpha) }} />
                <span className="text-fg">{POOL_SEGMENT_STYLE[id].label}</span>
                <ProvenanceTag kind={id === "torch-active" || id === "torch-cache" ? "flight" : id === "comfy-rss" || id === "available" ? "memwatch" : "code"} detail={id === "unattributed" ? "arithmetic: MemTotal minus every counter read, where MemAvailable was read" : id === "not-read" ? "arithmetic: MemTotal minus the counters read, where MemAvailable was not" : undefined} />
                <span className="text-muted">
                  {id === "torch-active" ? "ComfyUI's live tensors" : id === "torch-cache" ? "blocks the allocator holds and is not using" : id === "comfy-rss" ? "ComfyUI's own resident pages, its file pages included" : id === "unattributed" ? "held, but by no counter read here: the kernel, the planner and helper brains, Next, CUDA outside torch, page cache nobody split" : id === "not-read" ? "free memory and everything else, where MemAvailable was not read" : "what the kernel says could be had, hung down from the MemTotal line in every second; the bright line is its lower edge"}
                </span>
              </li>
            ))}
            <li className="flex flex-wrap items-center gap-1.5"><span aria-hidden className="inline-block h-2.5 w-4 shrink-0 rounded-sm border border-danger/60" style={{ background: "repeating-linear-gradient(45deg, var(--color-danger) 0 1.5px, transparent 1.5px 5px)" }} /><span className="text-fg">claimed twice</span><ProvenanceTag kind="code" detail="arithmetic on the counters read" /><span className="text-muted">ACCOUNTING OPEN: the owners, stacked up from zero, and MemAvailable, hung down from MemTotal, both claim this stretch, so at least this much is counted by two counters at once. It is hatched over both; each still shows at the height it was read</span></li>
            <li className="flex flex-wrap items-center gap-1.5"><span className="text-fg">dashed lines</span><ProvenanceTag kind="code" detail="the Spark profile's floors as this build computes them" /><span className="text-muted">the host floor ({view.floors.hostGib} GiB free) across the window, and each Run&apos;s load floor over its span, measured down from MemTotal as MemAvailable is hung: where MemAvailable&apos;s lower edge reaches below a line, that much was free, in an ACCOUNTING OPEN second too. The guardian compares them with MemAvailable when it admits a load, not while a render runs</span></li>
            <li className="flex flex-wrap items-center gap-1.5"><span className="text-fg">● and dotted line</span><ProvenanceTag kind="telemetry" /><span className="text-muted">a Run&apos;s MemAvailable just before its submission (at the time its row records), and the lowest a status poll saw during it (its time was not recorded, so it is drawn across the Run)</span></li>
            <li className="flex flex-wrap items-center gap-1.5"><span className="text-fg">pins above</span><ProvenanceTag kind="flight" detail="the seal's kept log lines" /><span className="text-muted">ComfyUI&apos;s own log: model loads, sampler bars, the prompt&apos;s end</span></li>
            <li className="flex flex-wrap items-center gap-1.5"><span className="text-fg">the strip under the columns</span><span className="text-muted">did the second add up: {(["closed", "open", "not-read", "empty"] as const).map((state) => POOL_STATE_STYLE[state].label).join(", ")}</span></li>
            <li className="flex flex-wrap items-center gap-1.5"><ProvenanceTag kind="depiction" detail="the order the bands are stacked in, MemAvailable hung from the MemTotal line, and the hatching" /><span className="text-muted">the stacking order, MemAvailable hung from the MemTotal line and the hatching are layout; every height is a recorded number or arithmetic on recorded numbers</span></li>
          </ul>
          <p className="text-muted">
            A second shows each counter&apos;s sample nearest to it within {(POOL_HOLD_MS / 1000).toFixed(1)} s; farther than that it is a gap, never an interpolation. With more seconds than pixels, a pixel shows one of its seconds
            (an open one first, else the one with the least MemAvailable), never an average.
          </p>
          <p className="text-muted">
            Disjoint by construction or by assumption: {POOL_DISJOINT.map((entry) => `${entry.pair} (${entry.basis === "construction" ? "by construction" : "by assumption"}: ${entry.note})`).join("; ")}.
          </p>
        </section>

        <div className="min-w-0 space-y-3">
          <section aria-label="Hypothesis: is the text encoder resident twice" className="min-w-0 space-y-1.5 rounded-lg border border-dashed border-warm/60 bg-panel/60 p-3 text-2xs leading-snug">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-warm/60 px-1.5 py-px font-mono text-3xs uppercase tracking-wider text-warm">hypothesis, not a finding</span>
              <h3 className="text-xs font-semibold text-fg">{card.question}</h3>
            </div>
            <p className="font-semibold text-fg">What points toward it</p>
            {card.forEvidence.length > 0 ? <ul className="list-disc space-y-0.5 pl-4 text-fg/85">{card.forEvidence.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="italic text-muted">nothing on record</p>}
            <p className="font-semibold text-fg">What points against it, or leaves it open</p>
            <ul className="list-disc space-y-0.5 pl-4 text-fg/85">{card.againstEvidence.map((line) => <li key={line}>{line}</li>)}</ul>
            <p className="font-semibold text-fg">What would settle it</p>
            <ul className="list-disc space-y-0.5 pl-4 text-muted">{card.wouldSettle.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>
          <section aria-label="What the record does not hold" className="min-w-0 space-y-1 rounded-lg border border-line bg-panel/60 p-3 text-2xs leading-snug">
            <h3 className="font-semibold uppercase tracking-[0.14em] text-muted">Not in the record</h3>
            <ul className="list-disc space-y-0.5 pl-4 text-fg/85">{view.unrecorded.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>
        </div>
      </div>
    </section>
  );
}
