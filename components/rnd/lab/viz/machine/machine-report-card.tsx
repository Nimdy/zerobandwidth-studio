"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { kibText, mibText, type MachineReportCard as ReportCard, type MachineView } from "@/lib/system/machine-view";
import { machineClock, machineWhen } from "@/lib/lab/viz/machine-format";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE GUARDIAN'S REPORT CARD, from the records alone. For each kill: what the
 * ledger says was running (by time overlap), whether those Runs' rows record
 * a submission (the guardian's check precedes every submission) or a refusal
 * (a Workflow Package Run settles with the terminal kind guardian-refused; a
 * render-stage Run fails with the guardian's sentence in last_error, found by
 * exact phrase), and what each read just before it was submitted against the
 * floors this build computes. Beside it the refusals on
 * record, and every Run that carries an admission reading as a dot: what was
 * available at submission against the lowest a status poll saw. No verdict on
 * the guardian is drawn: the card says what the records hold, and where they
 * hold nothing.
 */

const PLOT_HEIGHT = 250;
const PAD_LEFT = 40;
const PAD_BOTTOM = 30;
const PAD_TOP = 10;
const PAD_RIGHT = 12;
const SCALE_GIB = 128;

function ranText(row: ReportCard["rows"][number], view: MachineView): string {
  switch (row.ran) {
    case "not-comfy": return `not ComfyUI: ${row.unit ?? "an unknown cgroup"}`;
    case "before-ledger": return `nothing recorded: the Run ledger here begins ${machineWhen(view.ledger.firstRunAt, machineClock(view.offsetMinutes))}`;
    case "no-run": return "no Run on the ledger covers it";
    default: return row.runs.map((id) => id.slice(0, 8)).join(", ");
  }
}

function NearMissPlot({ view, card, selected, onSelect }: { view: MachineView; card: ReportCard; selected: number | null; onSelect: (death: number) => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 460, 260, 560);
  const plotWidth = width - PAD_LEFT - PAD_RIGHT;
  const plotHeight = PLOT_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const x = (gib: number) => PAD_LEFT + (Math.max(0, Math.min(SCALE_GIB, gib)) / SCALE_GIB) * plotWidth;
  const y = (gib: number) => PAD_TOP + plotHeight - (Math.max(0, Math.min(SCALE_GIB, gib)) / SCALE_GIB) * plotHeight;
  const ticks = [0, 32, 64, 96, 128];
  const floors = [
    { gib: view.floors.hostGib, label: `host ${view.floors.hostGib}`, token: "--color-danger" },
    { gib: view.floors.ltxGib, label: `LTX ${view.floors.ltxGib}`, token: "--color-warm" },
    { gib: view.floors.ltxBf16Gib, label: `BF16 ${view.floors.ltxBf16Gib}`, token: "--color-warm" },
  ];
  const survivor = card.closestSurvivor;
  return (
    <div ref={boxRef} className="min-w-0">
      <svg width={width} height={PLOT_HEIGHT} viewBox={`0 0 ${width} ${PLOT_HEIGHT}`} role="img" aria-label={`${view.nearMisses.length} Runs with an admission reading: MemAvailable at submission against the lowest a status poll saw`} className="block">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={PAD_TOP} y2={PAD_TOP + plotHeight} stroke="var(--color-line)" strokeWidth={1} />
            <line x1={PAD_LEFT} x2={PAD_LEFT + plotWidth} y1={y(tick)} y2={y(tick)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={x(tick)} y={PAD_TOP + plotHeight + 12} textAnchor="middle" fontSize={10} fill="var(--color-muted)">{tick}</text>
            <text x={PAD_LEFT - 4} y={y(tick) + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)">{tick}</text>
          </g>
        ))}
        <text x={PAD_LEFT + plotWidth / 2} y={PLOT_HEIGHT - 3} textAnchor="middle" fontSize={10} fill="var(--color-muted)">MemAvailable just before submission, GiB</text>
        <text x={10} y={PAD_TOP + plotHeight / 2} textAnchor="middle" fontSize={10} fill="var(--color-muted)" transform={`rotate(-90 10 ${PAD_TOP + plotHeight / 2})`}>lowest a poll saw, GiB</text>
        <line x1={x(0)} y1={y(0)} x2={x(SCALE_GIB)} y2={y(SCALE_GIB)} stroke="var(--color-line-strong)" strokeWidth={1} strokeDasharray="3 3" />
        {floors.map((floor, index) => (
          <g key={floor.label}>
            <line x1={x(floor.gib)} x2={x(floor.gib)} y1={PAD_TOP} y2={PAD_TOP + plotHeight} stroke={`var(${floor.token})`} strokeWidth={1} strokeDasharray="4 3" />
            <text x={x(floor.gib) + 2} y={PAD_TOP + 9 + index * 10} fontSize={9} fill={`var(${floor.token})`}>{floor.label}</text>
          </g>
        ))}
        {view.nearMisses.filter((dot) => dot.death === null).map((dot) => (
          <circle key={dot.runId} cx={x(dot.preSubmitMb / 1024)} cy={y(dot.minMb / 1024)} r={2.4} fill="var(--color-accent)" fillOpacity={0.55}>
            <title>{`${dot.kind}${dot.stage ? ` ${dot.stage}` : ""} ${dot.runId.slice(0, 8)} (${dot.status}): ${mibText(dot.preSubmitMb)} at submission, lowest ${mibText(dot.minMb)}${dot.minSwapFreeMb !== null ? `, SwapFree lowest ${mibText(dot.minSwapFreeMb)}` : ""}`}</title>
          </circle>
        ))}
        {survivor && (
          <circle cx={x(survivor.preSubmitMb / 1024)} cy={y(survivor.minMb / 1024)} r={6} fill="none" stroke="var(--color-good)" strokeWidth={1.5}>
            <title>{`The closest call on record whose span covers no kill: ${survivor.runId.slice(0, 8)}, lowest ${mibText(survivor.minMb)}`}</title>
          </circle>
        )}
        {view.nearMisses.filter((dot) => dot.death !== null).map((dot) => {
          const cx = x(dot.preSubmitMb / 1024);
          const cy = y(dot.minMb / 1024);
          const on = selected === dot.death;
          return (
            <g key={dot.runId} role="button" tabIndex={0} aria-label={`Run ${dot.runId.slice(0, 8)}, whose span covers kill ${dot.death}. Open its autopsy.`} className="cursor-pointer focus:outline-none"
              onClick={() => onSelect(dot.death!)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(dot.death!); } }}>
              <title>{`Run ${dot.runId.slice(0, 8)} (${dot.kind}${dot.stage ? ` ${dot.stage}` : ""}): ${mibText(dot.preSubmitMb)} at submission, lowest ${mibText(dot.minMb)}; its span covers kill ${dot.death}`}</title>
              <path d={`M ${cx - 5} ${cy - 5} L ${cx + 5} ${cy + 5} M ${cx + 5} ${cy - 5} L ${cx - 5} ${cy + 5}`} stroke="var(--color-danger)" strokeWidth={on ? 3 : 2} />
              <text x={cx + 7} y={cy - 5} fontSize={10} fontWeight={700} fill="var(--color-danger)">{dot.death}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function MachineReportCard({ view, card, selected, onSelect }: { view: MachineView; card: ReportCard; selected: number | null; onSelect: (death: number) => void }) {
  const clock = machineClock(view.offsetMinutes);
  const refusals = card.refusalsByKind + card.refusalsByPhrase;
  const survivor = card.closestSurvivor;
  return (
    <section aria-label="The guardian's report card" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The guardian&apos;s report card</h3>
        <span className="flex flex-wrap items-center gap-1">
          <ProvenanceTag kind="journal" detail="the kills" />
          <ProvenanceTag kind="ledger" detail="the Runs whose spans cover each kill, and whether their rows record a submission or a refusal" />
          <ProvenanceTag kind="telemetry" detail="each Run's MemAvailable just before submission and the lowest a status poll saw" />
          <ProvenanceTag kind="code" detail={view.floors.note} />
        </span>
      </div>
      <p className="text-xs leading-relaxed text-fg/90">
        The kernel killed <strong>{card.kills}</strong> processes to free memory: <strong>{card.comfyKills}</strong> ComfyUI
        {card.kills - card.comfyKills > 0 ? <>, {card.kills - card.comfyKills} {view.deaths.filter((death) => !death.comfy).map((death) => death.unit ?? "unknown").join(", ")}</> : null}.
        {" "}For <strong>{card.withRun}</strong> of the {card.comfyKills} ComfyUI deaths the ledger holds the Run that was running (matched by time overlap), and <strong>{card.admittedDeaths}</strong> of those {card.withRun} Runs were admitted: their rows record a submission.
        {card.beforeLedger > 0 && <> {card.beforeLedger} came before the Run ledger on this database begins ({machineWhen(view.ledger.firstRunAt, clock)}), so nothing records what ran.</>}
        {card.noRun > 0 && <> {card.noRun} fell while no Run on the ledger was running.</>}
        {" "}Refusals on record: <strong>{refusals}</strong> of {card.runsOnLedger.toLocaleString("en-US")} Runs
        {" "}({card.refusalsByKind} with the terminal kind <span className="font-mono">guardian-refused</span>; {card.refusalsByPhrase} whose error holds one of the guardian&apos;s refusal sentences and whose row records no submission, found by exact phrase: {view.refusals.phrases.map((phrase) => `"${phrase.trim()}"`).join(", ")}; a render-stage Run records a refusal only that way).
      </p>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,35rem)]">
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-left text-2xs">
            <caption className="sr-only">One row per kernel OOM kill</caption>
            <thead className="text-3xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-1 pr-2 font-semibold">Kill</th>
                <th scope="col" className="py-1 pr-2 font-semibold">When ({clock.label.split(",")[0]})</th>
                <th scope="col" className="py-1 pr-2 font-semibold">Victim</th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">RSS</th>
                <th scope="col" className="py-1 pr-2 font-semibold">Running then</th>
                <th scope="col" className="py-1 pr-2 font-semibold">Guardian</th>
                <th scope="col" className="py-1 font-semibold">At submission</th>
              </tr>
            </thead>
            <tbody>
              {card.rows.map((row) => {
                const death = view.deaths.find((entry) => entry.index === row.death)!;
                const on = selected === row.death;
                return (
                  <tr key={row.death} className={cn("border-b border-line/50 align-top", on && "bg-danger/10")}>
                    <td className="py-1 pr-2">
                      <button type="button" aria-pressed={on} onClick={() => onSelect(row.death)} className={cn("focusable rounded border px-1.5 font-mono font-semibold", on ? "border-danger bg-danger text-bg" : "border-danger/60 text-danger hover:bg-danger/10")}>
                        {row.death}
                      </button>
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2 font-mono text-fg/85">{machineWhen(row.at, clock)}</td>
                    <td className="py-1 pr-2 text-fg/85">{death.victim?.comm ?? "?"} <span className="font-mono text-muted">{death.victim?.pid ?? death.summary?.pid ?? "?"}</span></td>
                    <td className="whitespace-nowrap py-1 pr-2 text-right font-mono text-fg/85">{view.selftest.ok ? kibText(death.victim?.rssKb ?? null) : "withheld"}</td>
                    <td className="py-1 pr-2 text-fg/85">{ranText(row, view)}</td>
                    <td className="py-1 pr-2 text-fg/85">{row.ran !== "run" ? "—" : row.refused > 0 ? `refused ${row.refused}${row.refusedByPhrase > 0 ? ` (${row.refusedByPhrase === row.refused ? "" : `${row.refusedByPhrase} `}by the sentence in last_error, exact phrase)` : ""}` : row.admitted > 0 ? "admitted" : "no submission recorded"}</td>
                    <td className="py-1 text-fg/85">
                      {row.preSubmitMb === null
                        ? <span className="text-muted">{row.ran === "run" ? "not recorded" : "—"}</span>
                        : <>{mibText(row.preSubmitMb)}{row.aboveFloors === null ? "" : row.aboveFloors ? " (above both floors)" : " (below a floor)"}</>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="min-w-0 space-y-1">
          <NearMissPlot view={view} card={card} selected={selected} onSelect={onSelect} />
          <p className="text-2xs leading-snug text-muted">
            Every Run whose telemetry carries both readings ({view.nearMisses.length.toLocaleString("en-US")}, from {machineWhen(view.ledger.firstTelemetryReadingAt, clock)}): what was available just before its submission against the lowest a status poll saw while it ran,
            box-wide. The polls come every 1.5 s, so the lowest is a floor on how low it went, not the true minimum. ✕ a Run whose span covers a kill; the dashed verticals are this build&apos;s floors for the Spark profile
            (a load under the engine floor is refused, under the host floor it waits up to {view.floors.hostWaitSeconds} s and then proceeds).
            {survivor && <> Ringed: the lowest any Run went whose span covers no kill, {survivor.runId.slice(0, 8)} ({survivor.kind}{survivor.stage ? ` ${survivor.stage}` : ""}), {mibText(survivor.minMb)}.</>}
          </p>
        </div>
      </div>
    </section>
  );
}
