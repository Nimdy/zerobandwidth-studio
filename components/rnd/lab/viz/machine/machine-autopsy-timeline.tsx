"use client";

import { useRef } from "react";
import type { MachineDeathView } from "@/lib/system/machine-view";
import { mibText } from "@/lib/system/machine-view";
import { machineTime, type MachineClock } from "@/lib/lab/viz/machine-format";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE MINUTES BEFORE A KILL, ON ONE CLOCK: the kept journal lines as ticks,
 * the Runs whose spans cover the kill as bars (by time overlap), and, where a
 * memwatch log covers those minutes, its samples: MemAvailable, the ComfyUI
 * process's RSS (solid where the sampler's pid IS the kernel's victim pid, an
 * exact join; dashed where it is another pid) and SwapFree on its own scale.
 * A Run's two admission readings are drawn where they belong: the reading at
 * submission as a dot at its submission time, and the lowest a poll saw as a
 * dashed level across the Run, because WHEN it was lowest was not recorded.
 *
 * Fixed height at every width (three Run rows are reserved; more are listed
 * under the chart), so it cannot feed a scroll/resize loop.
 */

const LEFT = 56;
const RIGHT = 10;
const AXIS_Y = 11;
const LINES_Y = 22;
const RUNS_TOP = 34;
const RUN_ROW = 14;
const RUN_ROWS = 3;
const MEM_TOP = RUNS_TOP + RUN_ROWS * RUN_ROW + 8;
const MEM_HEIGHT = 104;
const SWAP_TOP = MEM_TOP + MEM_HEIGHT + 14;
const SWAP_HEIGHT = 34;
const HEIGHT = SWAP_TOP + SWAP_HEIGHT + 16;
const MEM_SCALE_MB = 128 * 1024;

function path(points: readonly (readonly [number, number])[]): string {
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
}

/** Split a series where a sample has no value, so a gap is drawn as a gap. */
function segments(values: readonly { x: number; y: number | null }[]): [number, number][][] {
  const out: [number, number][][] = [];
  let current: [number, number][] = [];
  for (const value of values) {
    if (value.y === null) {
      if (current.length > 0) out.push(current);
      current = [];
    } else current.push([value.x, value.y]);
  }
  if (current.length > 0) out.push(current);
  return out;
}

export function MachineAutopsyTimeline({ death, clock }: { death: MachineDeathView; clock: MachineClock }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 620, 280, 1400);
  const start = death.memwatch.windowStartMs;
  const end = death.memwatch.windowEndMs;
  const killMs = Date.parse(death.at);
  const inner = Math.max(1, width - LEFT - RIGHT);
  const x = (ms: number) => LEFT + ((Math.min(end, Math.max(start, ms)) - start) / (end - start)) * inner;
  const memY = (mb: number) => MEM_TOP + MEM_HEIGHT - (Math.max(0, Math.min(MEM_SCALE_MB, mb)) / MEM_SCALE_MB) * MEM_HEIGHT;
  const points = death.memwatch.points;
  const victimPid = death.victim?.pid ?? death.summary?.pid ?? null;
  const swapMax = Math.max(1024, ...points.map((point) => point.swapFreeMb), ...points.map((point) => point.comfySwapMb ?? 0));
  const swapY = (mb: number) => SWAP_TOP + SWAP_HEIGHT - (Math.max(0, Math.min(swapMax, mb)) / swapMax) * SWAP_HEIGHT;
  const ticks: number[] = [];
  for (let at = Math.ceil(start / 120_000) * 120_000; at <= end; at += 120_000) ticks.push(at);
  const lines = death.lines.map((line) => ({ line, ms: Date.parse(line.at) })).filter((entry) => entry.ms >= start && entry.ms <= end);
  const available = segments(points.map((point) => ({ x: x(point.tMs), y: memY(point.memAvailableMb) })));
  const victimRss = segments(points.map((point) => ({ x: x(point.tMs), y: point.comfyRssMb !== null && point.comfyPid === victimPid ? memY(point.comfyRssMb) : null })));
  const otherRss = segments(points.map((point) => ({ x: x(point.tMs), y: point.comfyRssMb !== null && point.comfyPid !== victimPid ? memY(point.comfyRssMb) : null })));
  const swapFree = segments(points.map((point) => ({ x: x(point.tMs), y: swapY(point.swapFreeMb) })));
  const victimSwap = segments(points.map((point) => ({ x: x(point.tMs), y: point.comfySwapMb !== null && point.comfyPid === victimPid ? swapY(point.comfySwapMb) : null })));
  const runs = death.runs.slice(0, RUN_ROWS);

  return (
    <div ref={boxRef} className="min-w-0">
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`The minutes before kill ${death.index}: kept journal lines, the Runs covering it, and ${points.length} memwatch samples`} className="block">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={AXIS_Y + 3} y2={HEIGHT - 12} stroke="var(--color-line)" strokeWidth={1} />
            <text x={x(tick)} y={AXIS_Y} textAnchor="middle" fontSize={10} fill="var(--color-muted)">{machineTime(tick, clock).slice(0, 5)}</text>
          </g>
        ))}
        <text x={LEFT - 6} y={LINES_Y + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)">lines</text>
        {lines.map(({ line, ms }, index) => (
          <line key={`${line.stamp}-${index}`} x1={x(ms)} x2={x(ms)} y1={LINES_Y - 5} y2={LINES_Y + 5} stroke={line.identifier === "kernel" ? "var(--color-danger)" : "var(--color-muted)"} strokeWidth={1.5}>
            <title>{`${machineTime(ms, clock)} ${line.identifier}: ${line.message}`}</title>
          </line>
        ))}

        <text x={LEFT - 6} y={RUNS_TOP + 9} textAnchor="end" fontSize={10} fill="var(--color-muted)">Runs</text>
        {runs.length === 0 && <text x={LEFT + 4} y={RUNS_TOP + 9} fontSize={10} fontStyle="italic" fill="var(--color-muted)">no Run on the ledger covers the kill</text>}
        {runs.map((run, index) => {
          const y = RUNS_TOP + index * RUN_ROW;
          const runStart = run.startedAt ? Date.parse(run.startedAt) : start;
          const runEnd = run.endedAt ? Date.parse(run.endedAt) : end;
          const x0 = x(runStart);
          const x1 = Math.max(x0 + 2, x(runEnd));
          const submitted = run.admission.at ? Date.parse(run.admission.at) : null;
          const pre = run.telemetry?.preSubmitMemAvailableMb ?? null;
          const min = run.telemetry?.minMemAvailableMb ?? null;
          return (
            <g key={run.runId}>
              <title>{`${run.kind}${run.stage ? ` ${run.stage}` : ""} ${run.runId} (${run.packageId ?? "package not recorded"}): started ${run.startedAt ?? "?"}, ${run.endBasis === "finished" ? "finished" : "last updated"} ${run.endedAt ?? "?"}. Matched by time overlap.`}</title>
              <rect x={x0} y={y} width={x1 - x0} height={10} rx={2} fill="var(--color-accent-soft)" fillOpacity={0.45} stroke="var(--color-accent-soft)" />
              <text x={Math.min(x0 + 4, LEFT + inner - 120)} y={y + 8} fontSize={9} fill="var(--color-fg)">{run.runId.slice(0, 8)} {run.packageId ?? run.kind}</text>
              {submitted !== null && submitted >= start && submitted <= end && <line x1={x(submitted)} x2={x(submitted)} y1={y - 1} y2={MEM_TOP + MEM_HEIGHT} stroke="var(--color-accent-soft)" strokeDasharray="1 2" />}
              {pre !== null && submitted !== null && (
                <circle cx={x(submitted)} cy={memY(pre)} r={3.5} fill="var(--color-warm)">
                  <title>{`MemAvailable just before submission: ${mibText(pre)} (telemetry)`}</title>
                </circle>
              )}
              {min !== null && (
                <line x1={x0} x2={x1} y1={memY(min)} y2={memY(min)} stroke="var(--color-warm)" strokeWidth={1.5} strokeDasharray="5 3">
                  <title>{`The lowest MemAvailable a status poll saw during the Run: ${mibText(min)}. When it was lowest was not recorded, so it is drawn across the Run.`}</title>
                </line>
              )}
            </g>
          );
        })}

        <text x={LEFT - 6} y={MEM_TOP + 4} textAnchor="end" fontSize={10} fill="var(--color-muted)">128 GiB</text>
        <text x={LEFT - 6} y={MEM_TOP + MEM_HEIGHT} textAnchor="end" fontSize={10} fill="var(--color-muted)">0</text>
        <rect x={LEFT} y={MEM_TOP} width={inner} height={MEM_HEIGHT} fill="none" stroke="var(--color-line)" />
        {points.length === 0 && <text x={LEFT + inner / 2} y={MEM_TOP + MEM_HEIGHT / 2} textAnchor="middle" fontSize={10} fontStyle="italic" fill="var(--color-muted)">no memwatch sample in these minutes</text>}
        {available.map((segment, index) => <path key={`a${index}`} d={path(segment)} fill="none" stroke="var(--color-accent)" strokeWidth={1.5} />)}
        {victimRss.map((segment, index) => <path key={`v${index}`} d={path(segment)} fill="none" stroke="var(--color-warm)" strokeWidth={1.5} />)}
        {otherRss.map((segment, index) => <path key={`o${index}`} d={path(segment)} fill="none" stroke="var(--color-warm)" strokeWidth={1} strokeDasharray="3 2" />)}

        <text x={LEFT - 6} y={SWAP_TOP + 4} textAnchor="end" fontSize={10} fill="var(--color-muted)">{mibText(swapMax)}</text>
        <text x={LEFT - 6} y={SWAP_TOP + SWAP_HEIGHT} textAnchor="end" fontSize={10} fill="var(--color-muted)">swap 0</text>
        <rect x={LEFT} y={SWAP_TOP} width={inner} height={SWAP_HEIGHT} fill="none" stroke="var(--color-line)" />
        {swapFree.map((segment, index) => <path key={`s${index}`} d={path(segment)} fill="none" stroke="var(--color-brand-violet)" strokeWidth={1.5} />)}
        {victimSwap.map((segment, index) => <path key={`w${index}`} d={path(segment)} fill="none" stroke="var(--color-warm)" strokeWidth={1} />)}

        <line x1={x(killMs)} x2={x(killMs)} y1={AXIS_Y + 3} y2={HEIGHT - 12} stroke="var(--color-danger)" strokeWidth={2} />
        <text x={Math.min(x(killMs) + 3, LEFT + inner - 30)} y={HEIGHT - 2} fontSize={10} fontWeight={700} fill="var(--color-danger)">kill {death.index}</text>
      </svg>
    </div>
  );
}
