"use client";

import { useMemo, useRef } from "react";
import type { MachineView } from "@/lib/system/machine-view";
import { machineClock, machineDay, machineDuration, machineWhen, type MachineClock } from "@/lib/lab/viz/machine-format";
import { BAR_MAX_PX, MARKER_GAP_PX, MARKER_LEVELS, lifeBarHeight, lifeToken, lifelineAxis, stackMarkers } from "@/lib/lab/viz/machine-lifeline";
import { machineMidnights } from "@/lib/lab/viz/machine-format";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * EVERY COMFYUI LIFE, WITH THE DEATHS ON IT. One linear clock over the whole
 * journal record: a bar per life (systemd's Started line to the line that
 * ended it, as tall as the unit's memory peak), the kernel's kills as numbered
 * markers joined to the life each ended, the one kill outside ComfyUI on its
 * own lane, and under them which other records exist when (the Run ledger,
 * admission readings, the memwatch logs, the flight records), so a death with
 * nothing beside it shows WHY there is nothing: no record was being kept.
 *
 * Drawn in the CSS pixels it is given, at a height that never depends on the
 * width (lib/lab/viz/machine-lifeline.ts).
 */

const LEFT = 96;
const RIGHT = 12;
const AXIS_Y = 14;
const MARKERS_TOP = 26;
const MARKER_R = 7;
const KILLS_HEIGHT = MARKER_LEVELS * MARKER_GAP_PX;
const COMFY_BASE = MARKERS_TOP + KILLS_HEIGHT + 8 + BAR_MAX_PX;
const NEXT_Y = COMFY_BASE + 16;
const RECORDS_TOP = NEXT_Y + 16;
const RECORD_ROW = 13;
const RECORD_ROWS = 4;
const HEIGHT = RECORDS_TOP + RECORD_ROWS * RECORD_ROW + 6;

function Lane({ y, label }: { y: number; label: string }) {
  return <text x={LEFT - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize={10} fill="var(--color-muted)">{label}</text>;
}

export function MachineLifeline({ view, selected, onSelect }: { view: MachineView; selected: number | null; onSelect: (death: number) => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 1100, 320, 4000);
  const clock: MachineClock = machineClock(view.offsetMinutes);
  const geometry = useMemo(() => {
    const first = view.firstAt ? Date.parse(view.firstAt) : Date.now();
    const last = view.lastAt ? Date.parse(view.lastAt) : first + 1;
    const pad = Math.max(60_000, (last - first) * 0.01);
    const axis = lifelineAxis(first - pad, last + pad, width, LEFT, RIGHT);
    const xs = view.deaths.map((death) => axis.x(Date.parse(death.at)));
    const levels = stackMarkers(xs);
    return { axis, xs, levels, first, last };
  }, [view, width]);
  const { axis, xs, levels, last } = geometry;
  const days = machineMidnights(axis.startMs, axis.endMs, clock);
  const dayStride = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor((axis.right - axis.left) / 44))));
  const markerY = (level: number) => MARKERS_TOP + MARKER_R + level * MARKER_GAP_PX;

  const records: { label: string; spans: { start: number; end: number; title: string }[]; kind: "ledger" | "telemetry" | "memwatch" | "flight" }[] = [
    { label: "Run ledger", kind: "ledger", spans: view.ledger.firstRunAt ? [{ start: Date.parse(view.ledger.firstRunAt), end: last, title: `The cockpit's Run ledger on this database begins ${machineWhen(view.ledger.firstRunAt, clock)}` }] : [] },
    { label: "admission read", kind: "telemetry", spans: view.ledger.firstTelemetryReadingAt ? [{ start: Date.parse(view.ledger.firstTelemetryReadingAt), end: last, title: `Runs carry MemAvailable read just before submission from ${machineWhen(view.ledger.firstTelemetryReadingAt, clock)}` }] : [] },
    { label: "memwatch", kind: "memwatch", spans: view.imports.filter((entry) => entry.kind === "memwatch" && entry.firstAt && entry.lastAt).map((entry) => ({ start: Date.parse(entry.firstAt!), end: Date.parse(entry.lastAt!), title: `${entry.sourceName}: ${machineWhen(entry.firstAt, clock)} to ${machineWhen(entry.lastAt, clock)}, ${entry.rowsWritten.toLocaleString("en-US")} samples` })) },
    { label: "flight records", kind: "flight", spans: view.ledger.firstFlightAt && view.ledger.lastFlightAt ? [{ start: Date.parse(view.ledger.firstFlightAt), end: Date.parse(view.ledger.lastFlightAt), title: `Lab flight records span ${machineWhen(view.ledger.firstFlightAt, clock)} to ${machineWhen(view.ledger.lastFlightAt, clock)}` }] : [] },
  ];

  return (
    <section aria-label="ComfyUI lives" className="space-y-1.5 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Every ComfyUI life, and the deaths on it</h3>
        <span className="flex flex-wrap items-center gap-1">
          <ProvenanceTag kind="journal" detail="lives from systemd's Started, Stopping, Stopped, exit, result and Consumed lines; kills from the kernel's own OOM lines" />
          <ProvenanceTag kind="ledger" detail="where the Run ledger, admission readings and flight records begin" />
          <ProvenanceTag kind="memwatch" detail="the spans the imported memwatch logs cover" />
        </span>
      </div>
      <div ref={boxRef} className="min-w-0">
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${view.lives.length} ComfyUI lives and ${view.deaths.length} kernel OOM kills, ${machineWhen(view.firstAt, clock)} to ${machineWhen(view.lastAt, clock)}`} className="block">
          {days.map((day, index) => (
            <g key={day}>
              <line x1={axis.x(day)} x2={axis.x(day)} y1={AXIS_Y + 4} y2={HEIGHT - 4} stroke="var(--color-line)" strokeWidth={1} />
              {index % dayStride === 0 && <text x={axis.x(day) + 3} y={AXIS_Y} fontSize={10} fill="var(--color-muted)">{machineDay(day, clock)}</text>}
            </g>
          ))}
          <Lane y={MARKERS_TOP + KILLS_HEIGHT / 2} label="kernel kills" />
          <Lane y={COMFY_BASE - BAR_MAX_PX / 2} label="ComfyUI lives" />
          <Lane y={NEXT_Y} label="Next (killed)" />
          <line x1={LEFT} x2={axis.right} y1={COMFY_BASE} y2={COMFY_BASE} stroke="var(--color-line-strong)" strokeWidth={1} />
          <line x1={LEFT} x2={axis.right} y1={NEXT_Y} y2={NEXT_Y} stroke="var(--color-line)" strokeWidth={1} strokeDasharray="2 3" />

          {view.lives.map((life) => {
            const start = life.startedAt ? Date.parse(life.startedAt) : axis.startMs;
            const end = life.endedAt ? Date.parse(life.endedAt) : last;
            const x0 = axis.x(start);
            const x1 = Math.max(x0 + 2, axis.x(end));
            const bar = lifeBarHeight(life.consumed?.memoryPeakBytes ?? null);
            const colour = `var(${lifeToken(life.label)})`;
            const title = [
              `ComfyUI life ${life.index + 1} (${life.label ?? "no label"}): ${life.startedAt ? machineWhen(life.startedAt, clock) : "began before the first kept line"} to ${life.endedAt ? machineWhen(life.endedAt, clock) : "no end line in the record"}`,
              life.startedAt && life.endedAt ? `lived ${machineDuration((Date.parse(life.endedAt) - Date.parse(life.startedAt)) / 1000)}` : null,
              life.end === "stopped" ? "stopped by systemd" : life.end === "killed" ? `main process killed (${life.exit?.status ?? "status not recorded"}), systemd's result '${life.result ?? "none"}'` : life.end === "exited" ? `main process exited (${life.exit?.status ?? "?"})` : null,
              life.consumed ? `systemd: ${life.consumed.cpuText ?? "?"} CPU, memory peak ${life.consumed.memoryPeakText ?? "not printed"}, swap peak ${life.consumed.swapPeakText ?? "not printed"}` : "systemd printed no Consumed line",
              life.switch ? `matched by time to a memory-mode switch ${life.switch.from} to ${life.switch.to} (${life.switch.reason}), issued ${life.switch.leadSeconds.toFixed(2)} s before its Stopping line` : null,
              life.death ? `ended in kernel kill ${life.death} (matched by time)` : null,
            ].filter(Boolean).join("\n");
            return (
              <g key={life.index}>
                <title>{title}</title>
                <rect
                  x={x0}
                  y={COMFY_BASE - bar.px}
                  width={x1 - x0}
                  height={bar.px}
                  fill={bar.recorded ? colour : "none"}
                  fillOpacity={bar.recorded ? 0.55 : undefined}
                  stroke={colour}
                  strokeWidth={1}
                  strokeDasharray={bar.recorded ? undefined : "2 2"}
                />
                {life.end === "killed" && !life.death && <text x={x1} y={COMFY_BASE - bar.px - 3} textAnchor="middle" fontSize={10} fill="var(--color-warm)">×</text>}
                {life.switch && <rect x={x1 - 2.5} y={COMFY_BASE + 3} width={5} height={5} transform={`rotate(45 ${x1} ${COMFY_BASE + 5.5})`} fill="var(--color-brand-magenta)" />}
                {!life.endedAt && <text x={x1 + 3} y={COMFY_BASE - 3} fontSize={10} fill="var(--color-muted)">…</text>}
              </g>
            );
          })}

          {view.deaths.map((death, index) => {
            const x = xs[index];
            const y = markerY(levels[index]);
            const target = death.comfy ? COMFY_BASE - 1 : NEXT_Y;
            const isSelected = selected === death.index;
            const label = `Kill ${death.index}: ${death.victim?.comm ?? "?"} pid ${death.victim?.pid ?? death.summary?.pid ?? "?"} in ${death.unit ?? "an unknown cgroup"}, ${machineWhen(death.at, clock)}`;
            return (
              <g
                key={death.index}
                role="button"
                tabIndex={0}
                aria-label={`${label}. Open its autopsy.`}
                aria-pressed={isSelected}
                className="cursor-pointer focus:outline-none"
                onClick={() => onSelect(death.index)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(death.index); } }}
              >
                <title>{label}</title>
                <line x1={x} x2={x} y1={y + MARKER_R} y2={target} stroke="var(--color-danger)" strokeWidth={isSelected ? 2 : 1} strokeOpacity={0.8} />
                {!death.comfy && <circle cx={x} cy={NEXT_Y} r={3} fill="var(--color-danger)" />}
                <circle cx={x} cy={y} r={MARKER_R} fill={isSelected ? "var(--color-danger)" : "var(--color-bg)"} stroke="var(--color-danger)" strokeWidth={isSelected ? 2.5 : 1.5} />
                <text x={x} y={y + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight={700} fill={isSelected ? "var(--color-bg)" : "var(--color-danger)"}>{death.index}</text>
              </g>
            );
          })}

          {records.map((row, index) => {
            const y = RECORDS_TOP + index * RECORD_ROW + RECORD_ROW / 2;
            const token = row.kind === "memwatch" ? "--color-good" : row.kind === "flight" ? "--color-brand-violet" : row.kind === "telemetry" ? "--color-warm" : "--color-accent-soft";
            return (
              <g key={row.label}>
                <Lane y={y} label={row.label} />
                {row.spans.length === 0 && <text x={LEFT} y={y} dominantBaseline="middle" fontSize={10} fill="var(--color-muted)" fontStyle="italic">none in this database</text>}
                {row.spans.map((span) => {
                  const x0 = axis.x(span.start);
                  return (
                    <g key={`${span.start}-${span.end}`}>
                      <title>{span.title}</title>
                      <rect x={x0} y={y - 3} width={Math.max(2, axis.x(span.end) - x0)} height={6} rx={1.5} fill={`var(${token})`} fillOpacity={0.7} />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-2xs leading-snug text-muted">
        Times in {clock.label}. A bar is one ComfyUI process life, from systemd&apos;s Started line to the line that ended it, labelled by the description on its <em>Started</em> line
        (<span style={{ color: "var(--color-accent)" }}>studio</span>, <span style={{ color: "var(--color-warm)" }}>d0</span>, <span style={{ color: "var(--color-brand-violet)" }}>d1</span>)
        and as tall as the unit&apos;s memory peak systemd printed when it ended (0 to 128 GiB; dashed where it printed none). A numbered marker is a kernel OOM kill, joined to the life it fell inside by time;
        × a life whose process was killed by a signal with no kernel kill in the record; ◆ a stop matched by time to the studio&apos;s memory-mode switch journal. Markers are stacked only where they would overlap.
      </p>
    </section>
  );
}
