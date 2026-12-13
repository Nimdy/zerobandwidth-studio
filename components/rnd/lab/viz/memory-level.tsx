"use client";

import { useEffect, useRef, useState } from "react";
import type { LabBench } from "@/lib/lab/viz/bench-types";
import { gibText } from "@/lib/lab/viz/bench-telemetry";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE MEMORY LEVEL: how far the Spark's unified memory fell while this Run
 * ran. BOX-WIDE: the level is MemAvailable, the whole machine's, helpers
 * included, so the fall is what the box drew during the Run, not a bill for
 * the Run alone.
 *
 * Two readings are the Run's own telemetry: what was available just before
 * submission, and the lowest any status poll saw during the Run. The fall is
 * drawn once when the card arrives, because WHEN the lowest came was not
 * recorded (the v2 series will). Beside it, the guardian's two floors as THIS
 * build computes them for the Run's load (its profile, its constants, an env
 * override: not a record of the Run's day), and the model manifest's file
 * bytes from the receipt as a ghost column: files, not measured residency.
 *
 * Laid out in the CSS pixels it is given (useChartWidth): labels are 10 px on
 * a phone as on a desktop.
 */

const MIB_PER_GIB = 1024;
const TOP = 16;
const BOTTOM = 214;
const HEIGHT = 234;
const FONT = 10;

export function MemoryLevel({ bench, reducedMotion = false }: { bench: LabBench; reducedMotion?: boolean }) {
  const memory = bench.telemetry.memory;
  const floors = bench.floors;
  const manifestGib = bench.manifest.totalBytes === null ? null : bench.manifest.totalBytes / 1024 ** 3;
  const pre = memory?.preSubmitMemAvailableMb ?? null;
  const min = memory?.minMemAvailableMb ?? null;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 370, 240, 440);
  const [drained, setDrained] = useState(reducedMotion);
  useEffect(() => {
    if (reducedMotion) { setDrained(true); return; }
    setDrained(false);
    const handle = globalThis.requestAnimationFrame?.(() => setDrained(true));
    return () => { if (handle !== undefined) globalThis.cancelAnimationFrame?.(handle); };
  }, [bench.runId, reducedMotion]);

  if (pre === null || min === null) {
    return (
      <section aria-label="Memory level" className="space-y-1 rounded-lg border border-line bg-panel/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Memory level</h3>
          <ProvenanceTag kind="telemetry" detail={bench.telemetry.source} />
        </div>
        <p className="text-meta italic text-muted">not recorded: this Run&apos;s telemetry holds no MemAvailable before submission and at its lowest (only the Spark records them, from 2026-09-26).</p>
      </section>
    );
  }

  const narrow = width < 340;
  const columnX = 28;
  const columnWidth = narrow ? 70 : 96;
  const ghostX = columnX + columnWidth + 10;
  const labelX = ghostX + 22;
  const values = [pre / MIB_PER_GIB, manifestGib ?? 0, (memory?.peakInUseMb ?? 0) / MIB_PER_GIB];
  const scaleMax = Math.max(32, Math.ceil(Math.max(...values) / 16) * 16);
  const yOf = (gib: number) => BOTTOM - (Math.max(0, Math.min(scaleMax, gib)) / scaleMax) * (BOTTOM - TOP);
  const preGib = pre / MIB_PER_GIB;
  const minGib = min / MIB_PER_GIB;
  const level = drained ? minGib : preGib;
  const engineFloorGib = floors ? floors.engineMinFreeBytes / 1024 ** 3 : null;
  const hostFloorGib = floors ? floors.hostMinAvailableGb : null;
  const transition = reducedMotion ? undefined : "y 1400ms cubic-bezier(0.2, 0, 0, 1), height 1400ms cubic-bezier(0.2, 0, 0, 1)";
  /* Each label sits at its own value, pushed apart only as far as it must be to stay readable; its leader line points back to the value. */
  const wanted = [
    { key: "pre", gib: preGib, text: `${gibText(pre)} at submit`, colour: "var(--color-accent)" },
    { key: "min", gib: minGib, text: narrow ? `${gibText(min)} lowest` : `${gibText(min)} lowest · fell ${gibText(pre - min)}`, colour: "var(--color-fg)" },
    ...(engineFloorGib !== null ? [{ key: "engine", gib: engineFloorGib, text: `load floor ${engineFloorGib.toFixed(0)} GiB`, colour: "var(--color-warm)" }] : []),
    ...(hostFloorGib !== null ? [{ key: "host", gib: hostFloorGib, text: `host floor ${hostFloorGib} GiB`, colour: "var(--color-danger)" }] : []),
  ].map((entry) => ({ ...entry, y: yOf(entry.gib), at: yOf(entry.gib) })).sort((left, right) => left.y - right.y);
  const GAP = 14;
  for (let index = 1; index < wanted.length; index += 1) wanted[index].at = Math.max(wanted[index].at, wanted[index - 1].at + GAP);
  const overflow = wanted.length > 0 ? wanted[wanted.length - 1].at - (BOTTOM + 4) : 0;
  if (overflow > 0) for (const entry of wanted) entry.at -= overflow;
  for (let index = wanted.length - 2; index >= 0; index -= 1) wanted[index].at = Math.min(wanted[index].at, wanted[index + 1].at - GAP);
  const belowFloor = engineFloorGib !== null && minGib < engineFloorGib;

  return (
    <section aria-label="Memory level" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Memory level · MemAvailable, box-wide</h3>
        <span className="flex flex-wrap gap-1">
          <ProvenanceTag kind="telemetry" detail="the level: MemAvailable, box-wide (the Spark's one pool, helpers included); extremes only" />
          <ProvenanceTag kind="code" detail="the two floors: the guardian's own functions for this Run's load, as THIS build computes them (its profile, its constants, an env override), not a record of the Run's day" />
          <ProvenanceTag kind="receipt" detail="the ghost column: the model manifest's file bytes, from the receipt" />
        </span>
      </div>
      <div ref={boxRef} className="w-full max-w-[440px]">
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`Box-wide MemAvailable fell from ${gibText(pre)} just before submission to ${gibText(min)} at its lowest while the Run ran: the whole machine drew ${gibText(pre - min)}, helpers included.`} className="block max-w-full">
          <rect x={columnX} y={TOP} width={columnWidth} height={BOTTOM - TOP} rx={4} fill="none" stroke="var(--color-line-strong)" />
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <text key={fraction} x={columnX - 5} y={yOf(scaleMax * fraction) + 3.5} textAnchor="end" fill="var(--color-muted)" fontSize={FONT} fontFamily="var(--font-mono)">{Math.round(scaleMax * fraction)}</text>
          ))}
          {/* What the box drew: the band between the two readings. */}
          <rect x={columnX + 1} y={yOf(preGib)} width={columnWidth - 2} height={Math.max(0, yOf(minGib) - yOf(preGib))} fill="var(--color-accent)" fillOpacity={0.14} />
          <line x1={columnX} x2={columnX + columnWidth} y1={yOf(preGib)} y2={yOf(preGib)} stroke="var(--color-accent)" strokeDasharray="3 3" />
          {/* The level: available memory, drained from before submission to the lowest reading. */}
          <rect x={columnX + 1} width={columnWidth - 2} style={{ y: yOf(level), height: BOTTOM - yOf(level), transition }} fill="var(--color-accent)" fillOpacity={0.55} />
          {engineFloorGib !== null && <line x1={columnX - 4} x2={columnX + columnWidth + 4} y1={yOf(engineFloorGib)} y2={yOf(engineFloorGib)} stroke="var(--color-warm)" strokeDasharray="5 3" />}
          {hostFloorGib !== null && <line x1={columnX - 4} x2={columnX + columnWidth + 4} y1={yOf(hostFloorGib)} y2={yOf(hostFloorGib)} stroke="var(--color-danger)" strokeDasharray="2 3" />}
          {manifestGib !== null && (
            <rect x={ghostX} y={yOf(manifestGib)} width={12} height={BOTTOM - yOf(manifestGib)} fill="none" stroke="var(--color-brand-violet)" strokeDasharray="3 2" />
          )}
          {wanted.map((entry) => (
            <g key={entry.key}>
              <polyline points={`${columnX + columnWidth + 6},${entry.y} ${labelX - 8},${entry.y} ${labelX - 3},${entry.at}`} fill="none" stroke={entry.colour} strokeOpacity={0.6} />
              <text x={labelX} y={entry.at + 3.5} fill={entry.colour} fontSize={FONT} fontFamily="var(--font-mono)">{entry.text}</text>
            </g>
          ))}
          <text x={columnX} y={HEIGHT - 3} fill="var(--color-muted)" fontSize={FONT} fontFamily="var(--font-mono)">GiB · 0 at the bottom</text>
        </svg>
      </div>
      <ul className="space-y-0.5 text-2xs leading-snug text-muted">
        <li><span className="text-fg/85">Box-wide MemAvailable fell {gibText(pre - min)}</span> while the Run ran: {gibText(pre)} just before submission, {gibText(min)} at the lowest of {memory?.memorySamples ?? "an unrecorded number of"} status polls (a dip shorter than a poll can be missed). The whole machine drew it, helpers included.</li>
        {belowFloor && (
          <li className="text-warm">The lowest reading, {gibText(min)}, is below the {engineFloorGib!.toFixed(0)} GiB load floor: the guardian checks that floor before it loads a model, not while the Run samples.</li>
        )}
        <li>SwapFree lowest: {memory?.minSwapFreeMb != null ? gibText(memory.minSwapFreeMb) : "not recorded"}.{memory?.minSwapFreeMb === 0 ? " Zero: the next spike would have had nowhere to go." : ""}</li>
        {floors && <li>Floors, as this build computes them ({floors.profile}): load {gibText(floors.engineMinFreeBytes / 1_048_576)} ({floors.engineRule}); host {floors.hostMinAvailableGb} GiB ({floors.hostRule}). Not a record of the Run&apos;s day.</li>}
        {manifestGib !== null && <li><span style={{ color: "var(--color-brand-violet)" }}>Ghost column</span>: the manifest&apos;s {bench.manifest.artifacts.length} weights files, {(bench.manifest.totalBytes! / 1e9).toFixed(1)} GB: file bytes, not measured residency.</li>}
        {memory?.peakInUseMb != null && <li>Box-wide peak in use {gibText(memory.peakInUseMb)}: the whole pool, which saturates near its size and is not this Run&apos;s cost.</li>}
      </ul>
    </section>
  );
}
