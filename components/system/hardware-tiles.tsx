"use client";

import { useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { SECTION_LABEL } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  formatNumber,
  memoryReading,
  meterTone,
  NOT_REPORTED,
  reported,
  swapUnderPressure,
  THRESHOLDS,
  type MemoryPool,
  type MeterTone,
  type SystemSnapshot,
} from "@/lib/system/system-health";

/**
 * THE MACHINE, AS LIVE INSTRUMENTS (System page; tiles 2026-11-16, instruments since the overhaul of 2026-11-17). The
 * four a producer watches while work runs are large: how busy the GPU is, how full the memory it works from is, how
 * hot it runs and what it draws. The CPU, the disk and (beside a discrete card) the host's memory sit below them,
 * smaller. Each instrument is a stat tile on the dataviz contract: a caps label, the value, one plain sentence, and a
 * meter whose fill carries severity (accent, warm, danger) over a track of its own colour, its thresholds marked
 * beneath it; most carry the last two minutes as a line.
 *
 * Motion is transform only: a meter's fill slides (translate) to its new value, and each trend slides one reading
 * left when the next arrives, as a scope does; both stop under prefers-reduced-motion (app/globals.css, zb-system).
 *
 * A value the route did not report says "not reported"; nothing here prints a missing reading as 0 or draws a meter for
 * it. On unified memory there is one Memory instrument, said to be shared with the CPU, and no separate GPU memory.
 */

/** One poll's reading for the trends; null where that poll reported nothing. */
export interface ReadingSample {
  readonly at: number;
  readonly cpu: number | null;
  readonly gpu: number | null;
  /** Share in use of the first memory pool: the unified pool, or the host's RAM beside a discrete card. */
  readonly memory: number | null;
  /** Share in use of a discrete card's own memory; null on unified memory. */
  readonly vram: number | null;
  readonly temp: number | null;
  readonly power: number | null;
}

/** The trend's readings from one snapshot, from the same readers the instruments show. */
export function readingSample(snapshot: SystemSnapshot, at: number): ReadingSample {
  const { gpu, hardware } = snapshot;
  const memory = memoryReading(snapshot);
  return {
    at,
    cpu: reported(hardware.cpu.loadPct),
    gpu: gpu.available ? reported(gpu.utilGpu) : null,
    memory: memory.system?.pct ?? null,
    vram: memory.gpu?.pct ?? null,
    temp: gpu.available ? reported(gpu.tempC) : null,
    power: gpu.available ? reported(gpu.powerW) : null,
  };
}

/** The trends' window: the page keeps two minutes of readings (app/system/page.tsx), and a line grows in from the right
 *  edge until it spans them. */
const TREND_MS = 120_000;

/* ------------------------------------------------------------------ the meter */

const TRACK: Record<MeterTone, string> = { normal: "bg-accent/15", warn: "bg-warm/15", hot: "bg-danger/15" };
const FILL: Record<MeterTone, string> = { normal: "bg-linear-to-r from-accent-soft to-accent", warn: "bg-warm", hot: "bg-danger" };
const TONE_WORD: Record<MeterTone, string | null> = { normal: null, warn: "High", hot: "Very high" };

interface Marks { readonly warn: number; readonly hot: number }

/**
 * A value against its whole, as a row of lit segments. The fill is the track's full width slid left by what is not
 * used, so its rounded end is always the value's and only a transform moves. Where the meter turns warm and where it
 * turns danger are marked beneath it. With no reading it draws an empty track and says nothing.
 */
function Meter({ value, max = 100, tone, label, valueText, marks, size = "lg" }: {
  value: number | null;
  max?: number;
  tone: MeterTone;
  label: string;
  valueText?: string;
  marks?: Marks;
  size?: "lg" | "sm";
}) {
  const height = size === "lg" ? "h-3" : "h-2";
  if (value === null) return <div aria-hidden className={cn("w-full rounded-full bg-line/40", height)} />;
  const shown = Math.min(max, Math.max(0, value));
  const pct = (shown / max) * 100;
  return (
    <div className={cn("relative min-w-0", marks && "pb-2.5")}>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={shown} aria-valuetext={valueText ?? `${formatNumber(value)}%`}
        className={cn("zb-sys-segments w-full overflow-hidden rounded-full", height, TRACK[tone])}>
        <div className={cn("zb-sys-fill h-full w-full rounded-full", FILL[tone])} style={{ transform: `translate3d(${(pct - 100).toFixed(2)}%, 0, 0)` }} />
      </div>
      {marks && (
        <>
          <span aria-hidden title={`Reads high above ${marks.warn}`} className="absolute bottom-0 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-warm/70" style={{ left: `${(marks.warn / max) * 100}%` }} />
          <span aria-hidden title={`Reads very high above ${marks.hot}`} className="absolute bottom-0 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-danger/80" style={{ left: `${(marks.hot / max) * 100}%` }} />
        </>
      )}
    </div>
  );
}

/** A state word beside the instrument's label, as the services say theirs: an icon and a word, never colour alone. */
function ToneBadge({ tone, word }: { tone: MeterTone; word?: string }) {
  const text = word ?? TONE_WORD[tone];
  if (!text || tone === "normal") return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider", tone === "hot" ? "bg-danger/10 text-danger" : "bg-warm/10 text-warm")}>
      <span aria-hidden>⚠</span>{text}
    </span>
  );
}

/* ------------------------------------------------------------------ the trend */

/**
 * The last two minutes on a fixed scale (an auto-scaled line makes a flat 3% look like a storm), the newest reading at
 * the right edge: one 2px line over a 10% wash, broken where a poll reported nothing, the newest point lit with a halo,
 * a hairline at the floor and halfway. Pointing at it reads the nearest reading and how long ago it was taken; its
 * words for assistive technology name the low, the high and now. Every reading is also in Every reading.
 */
function Trend({ samples, pick, name, unit, max, size = "lg" }: {
  samples: readonly ReadingSample[];
  pick: (sample: ReadingSample) => number | null;
  name: string;
  /** Printed after a number: "%", " °C", " W". */
  unit: string;
  max: number;
  size?: "lg" | "sm";
}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = samples.map(pick);
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2) return <p className="text-2xs text-muted">The trend line starts after a few readings.</p>;
  const W = 240, H = 60, PAD = 4;
  const last = samples[samples.length - 1].at;
  const x = (index: number) => W * (1 - Math.min(TREND_MS, last - samples[index].at) / TREND_MS);
  const y = (value: number) => PAD + (1 - Math.min(max, Math.max(0, value)) / max) * (H - 2 * PAD);
  let line = "", area = "", run: number[] = [];
  const flush = () => {
    if (run.length > 1) {
      line += run.map((index, k) => `${k ? "L" : "M"}${x(index).toFixed(1)},${y(values[index] as number).toFixed(1)}`).join("");
      area += `M${x(run[0]).toFixed(1)},${(H - PAD).toFixed(1)}${run.map((index) => `L${x(index).toFixed(1)},${y(values[index] as number).toFixed(1)}`).join("")}L${x(run[run.length - 1]).toFixed(1)},${(H - PAD).toFixed(1)}Z`;
    }
    run = [];
  };
  values.forEach((value, index) => { if (value === null) flush(); else run.push(index); });
  flush();
  const lastIndex = values.findLastIndex((value) => value !== null);
  /* The width of one reading, by which the line slides in from the right as the next arrives. */
  const step = samples.length > 1 ? (W * (last - samples[samples.length - 2].at)) / TREND_MS : 0;
  const point = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = last - (1 - (event.clientX - box.left) / Math.max(1, box.width)) * TREND_MS;
    let nearest = lastIndex;
    values.forEach((value, index) => {
      if (value !== null && Math.abs(samples[index].at - at) < Math.abs(samples[nearest].at - at)) nearest = index;
    });
    setHover(nearest);
  };
  const shown = hover !== null && values[hover] !== null ? hover : null;
  const span = last - samples[0].at;
  const minutes = Math.max(1, Math.round(span / 60_000));
  const lately = minutes === 1 ? "minute" : `${minutes} minutes`;
  const label = `${name} over the last ${lately}: low ${formatNumber(Math.min(...known))}${unit}, high ${formatNumber(Math.max(...known))}${unit}, now ${formatNumber(values[lastIndex])}${unit}.`;
  const dot = (index: number, className: string, halo = false) => (
    <span aria-hidden className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${(x(index) / W) * 100}%`, top: `${(y(values[index] as number) / H) * 100}%` }}>
      {halo && <span className="zb-hdr-halo absolute inset-0 rounded-full bg-accent" />}
      <span className={cn("absolute inset-0 rounded-full ring-2 ring-panel", className)} />
    </span>
  );
  return (
    <div className="min-w-0" data-system-trend={name}>
      <div className={cn("relative", size === "lg" ? "h-20" : "h-11")}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}
          className="absolute inset-0 block h-full w-full cursor-crosshair overflow-visible text-accent" onPointerMove={point} onPointerLeave={() => setHover(null)}>
          <line x1={0} x2={W} y1={H - PAD} y2={H - PAD} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--color-line)" strokeOpacity={0.45} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <g key={last} className="zb-sys-scroll" style={{ "--zb-sys-step": `${step.toFixed(2)}px` } as CSSProperties}>
            <path d={area} fill="currentColor" fillOpacity={0.1} />
            <path d={line} fill="none" stroke="currentColor" strokeOpacity={0.85} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>
          {shown !== null && <line x1={x(shown)} x2={x(shown)} y1={0} y2={H} stroke="var(--color-fg)" strokeOpacity={0.4} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {dot(lastIndex, "bg-accent", true)}
        {shown !== null && shown !== lastIndex && dot(shown, "bg-fg")}
      </div>
      <p className="mt-1.5 flex min-w-0 justify-between gap-3 text-2xs text-muted">
        <span className="truncate">
          {shown !== null
            ? `${formatNumber(values[shown])}${unit} · ${Math.round((last - samples[shown].at) / 1000)} s ago`
            : `Last ${lately} · low ${formatNumber(Math.min(...known))}${unit} · high ${formatNumber(Math.max(...known))}${unit}`}
        </span>
        <span className="shrink-0 font-mono text-muted/80">{`scale ${formatNumber(max)}${unit}`}</span>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ the instrument */

/* Small line glyphs beside each instrument's label: decoration, never the only word. */
const GLYPHS: Record<string, ReactNode> = {
  gpu: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="10" cy="12" r="3" /><path d="M16 10h2M16 14h2M6 18v2M10 18v2M14 18v2" /></>,
  memory: <><rect x="3" y="7" width="18" height="9" rx="1.5" /><path d="M7 10v3M11 10v3M15 10v3M5 16v2M19 16v2" /></>,
  temperature: <><path d="M12 14.5V5a2 2 0 1 0-4 0v9.5a4 4 0 1 0 4 0z" transform="translate(2 0)" /><path d="M12 9v6" /></>,
  power: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  cpu: <><rect x="6" y="6" width="12" height="12" rx="1.5" /><rect x="9.5" y="9.5" width="5" height="5" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></>,
  disk: <><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
};

function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {GLYPHS[name]}
    </svg>
  );
}

/** The big number: proportional figures in the studio's ink, its unit and its whole beside it in the muted ink. */
function Value({ value, unit, of, words, size }: {
  /** The number as it should read; null reads "not reported". */
  value: string | null;
  unit?: string;
  of?: string;
  /** In place of a number: "No reading", "…". */
  words?: string;
  size: "lg" | "sm";
}) {
  if (words) return <p className={cn("flex min-w-0 items-end font-semibold tracking-tight text-muted", size === "lg" ? "h-14 text-3xl" : "h-10 text-2xl")}>{words}</p>;
  if (value === null) return <p className={cn("flex min-w-0 items-end text-lg text-muted", size === "lg" ? "h-14" : "h-10")}>{NOT_REPORTED}</p>;
  return (
    <p className={cn("flex min-w-0 flex-wrap items-baseline gap-x-2", size === "lg" ? "min-h-14" : "min-h-10")}>
      <span className={cn("bg-linear-to-br from-fg via-fg to-accent bg-clip-text pb-[0.06em] font-semibold leading-none tracking-tighter text-transparent", size === "lg" ? "text-5xl @md:text-6xl" : "text-4xl")}>{value}</span>
      {unit && <span className={cn("font-medium text-muted", size === "lg" ? "text-2xl" : "text-lg")}>{unit}</span>}
      {of && <span className={cn("text-muted", size === "lg" ? "text-base" : "text-sm")}>{of}</span>}
    </p>
  );
}

/** Label, value, meter, words, then the trend: every instrument in a row puts its meter and trend at the same height. */
function Instrument({ name, glyph, label, badge, value, meter, detail, size = "lg", children }: {
  name: string;
  glyph: keyof typeof GLYPHS;
  label: ReactNode;
  badge?: ReactNode;
  value: ReactNode;
  meter: ReactNode;
  detail?: ReactNode;
  size?: "lg" | "sm";
  children?: ReactNode;
}) {
  return (
    <article data-system-tile={name} className={cn("zb-sys-glass @container flex h-full min-w-0 flex-col rounded-2xl", size === "lg" ? "gap-3 p-5 sm:p-6" : "gap-2.5 p-4 sm:p-5")}>
      <div className="flex h-5 min-w-0 items-center justify-between gap-2">
        <p className={cn(SECTION_LABEL, "flex min-w-0 items-center gap-2")}><Glyph name={glyph} /><span className="truncate">{label}</span></p>
        {badge}
      </div>
      {value}
      {meter}
      {detail && <div className="min-w-0 text-meta leading-snug text-muted">{detail}</div>}
      {children && <div className="mt-auto min-w-0 pt-1">{children}</div>}
    </article>
  );
}

const gb = (value: number, places: number) => `${formatNumber(value, places)} GB`;
const used = (pool: MemoryPool, places: number) => formatNumber(pool.usedGB, places);
const whole = (pool: MemoryPool, places: number) => `of ${gb(pool.totalGB, places)}`;
const MEMORY_MARKS: Marks = { warn: THRESHOLDS.memory.warn, hot: THRESHOLDS.memory.hot };

/** A power line's scale: the card's limit when it reports one, otherwise the next 50 W above the highest reading (at least 100 W). */
function powerScale(limit: number | null, history: readonly ReadingSample[]): number {
  if (limit !== null && limit > 0) return limit;
  const highest = Math.max(0, ...history.map((sample) => sample.power ?? 0));
  return Math.max(100, Math.ceil((highest * 1.1) / 50) * 50);
}

/** Every instrument for one snapshot; before the first reading, the same instruments say they are reading. */
export function HardwareTiles({ snapshot, history }: { snapshot: SystemSnapshot | null; history: readonly ReadingSample[] }) {
  if (!snapshot) {
    const reading = (name: string, glyph: keyof typeof GLYPHS, label: string, size: "lg" | "sm") => (
      <Instrument key={name} name={name} glyph={glyph} label={label} size={size} value={<Value value={null} words="…" size={size} />}
        detail="Waiting for the first reading" meter={<Meter value={null} tone="normal" label={label} size={size} />} />
    );
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          {reading("gpu", "gpu", "GPU", "lg")}{reading("memory", "memory", "Memory", "lg")}{reading("gpu-sensors", "temperature", "GPU temperature", "lg")}{reading("gpu-power", "power", "GPU power", "lg")}
        </div>
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">{reading("cpu", "cpu", "CPU", "sm")}{reading("disk", "disk", "Disk", "sm")}</div>
      </div>
    );
  }
  const { gpu, hardware } = snapshot;
  const memory = memoryReading(snapshot);
  const unified = memory.kind === "unified";
  const wsl = snapshot.platform?.topology === "wsl2";
  const silent = !gpu.available;
  const silentWords = "Read from the GPU, which did not answer.";

  const gpuPct = gpu.available ? reported(gpu.utilGpu) : null;
  const gpuTile = (
    <Instrument key="gpu" name="gpu" glyph="gpu" label="GPU"
      value={<Value value={gpuPct === null ? null : formatNumber(gpuPct)} unit="%" words={silent ? "No reading" : undefined} size="lg" />}
      meter={<Meter value={gpuPct} tone="normal" label="GPU busy" />}
      detail={silent
        ? <p>{`The GPU did not answer (nvidia-smi gave no reading${gpu.detail ? `: ${gpu.detail}` : ""}).`}</p>
        : <>
          <p className="truncate text-fg/85" title={gpu.name}>{gpu.name ?? "GPU"}</p>
          <p>{unified ? "Works from the unified memory, shared with the CPU" : "Share of time the GPU was working"}</p>
        </>}>
      {gpu.available && <Trend samples={history} pick={(sample) => sample.gpu} name="GPU busy" unit="%" max={100} />}
    </Instrument>
  );

  const system = memory.system;
  const memTone = meterTone(system?.pct ?? null, THRESHOLDS.memory.warn, THRESHOLDS.memory.hot);
  const swap = memory.swapUsedGB;
  const swapTone: MeterTone = swapUnderPressure(memory) ? "warn" : "normal";
  const memorySize = unified ? "lg" : "sm";
  const memoryTile = (
    <Instrument key="memory" name="memory" glyph="memory" size={memorySize} label={unified ? "Memory · CPU and GPU" : "System memory"}
      value={<Value value={system ? used(system, unified ? 1 : 0) : null} of={system ? whole(system, unified ? 1 : 0) : undefined} size={memorySize} />}
      badge={swapTone === "warn" ? <ToneBadge tone="warn" word="Swapping" /> : <ToneBadge tone={memTone} />}
      meter={<Meter value={system?.pct ?? null} tone={memTone} label={unified ? "Unified memory in use" : "System memory in use"} marks={MEMORY_MARKS} size={memorySize} />}
      detail={<>
        {unified && <p className="text-fg/85">Unified memory, shared with the CPU: the GPU has no separate pool.</p>}
        <p>{system ? `${gb(system.freeGB, unified ? 1 : 0)} free` : "Free memory not reported"}{` · swap ${swap === null ? NOT_REPORTED : gb(swap, 0)}`}{wsl && !unified ? " · inside the WSL virtual machine" : ""}</p>
      </>}>
      {system && <Trend samples={history} pick={(sample) => sample.memory} name={unified ? "Unified memory in use" : "System memory in use"} unit="%" max={100} size={memorySize} />}
    </Instrument>
  );

  const vram = memory.gpu;
  const vramTone = meterTone(vram?.pct ?? null, THRESHOLDS.memory.warn, THRESHOLDS.memory.hot);
  const vramTile = unified ? null : (
    <Instrument key="vram" name="gpu-memory" glyph="memory" label="GPU memory"
      value={<Value value={vram ? used(vram, 1) : null} of={vram ? whole(vram, 1) : undefined} words={silent ? "No reading" : undefined} size="lg" />}
      badge={<ToneBadge tone={vramTone} />}
      meter={<Meter value={vram?.pct ?? null} tone={vramTone} label="GPU memory in use" marks={MEMORY_MARKS} />}
      detail={<p>{silent ? silentWords : vram ? `Dedicated memory on the card · ${gb(vram.freeGB, 1)} free` : "nvidia-smi reported no memory figures."}</p>}>
      {vram && <Trend samples={history} pick={(sample) => sample.vram} name="GPU memory in use" unit="%" max={100} />}
    </Instrument>
  );

  const temp = gpu.available ? reported(gpu.tempC) : null;
  const tempTone = meterTone(temp, THRESHOLDS.temperature.warn, THRESHOLDS.temperature.hot);
  const fan = gpu.available ? reported(gpu.fanPct) : null;
  const tempTile = (
    <Instrument key="temperature" name="gpu-sensors" glyph="temperature" label="GPU temperature"
      value={<Value value={temp === null ? null : formatNumber(temp)} unit="°C" words={silent ? "No reading" : undefined} size="lg" />}
      badge={<ToneBadge tone={tempTone} word={tempTone === "hot" ? "Very hot" : "Hot"} />}
      meter={<Meter value={temp} max={100} tone={tempTone} label="GPU temperature" valueText={temp === null ? undefined : `${formatNumber(temp)} °C`}
        marks={{ warn: THRESHOLDS.temperature.warn, hot: THRESHOLDS.temperature.hot }} />}
      detail={<p>{silent ? silentWords : fan === null ? "Fan speed not reported by this GPU" : `Fan ${formatNumber(fan)}%`}</p>}>
      {temp !== null && <Trend samples={history} pick={(sample) => sample.temp} name="GPU temperature" unit=" °C" max={100} />}
    </Instrument>
  );

  const power = gpu.available ? reported(gpu.powerW) : null;
  const limit = gpu.available ? reported(gpu.powerLimitW) : null;
  const powerTile = (
    <Instrument key="power" name="gpu-power" glyph="power" label="GPU power"
      value={<Value value={power === null ? null : formatNumber(power)} unit="W" of={power !== null && limit !== null ? `of ${formatNumber(limit)} W` : undefined} words={silent ? "No reading" : undefined} size="lg" />}
      meter={power !== null && limit === null
        ? <div aria-hidden className="h-3" />
        : <Meter value={power !== null && limit !== null && limit > 0 ? power : null} max={limit ?? 100} tone="normal" label="GPU power against its limit"
          valueText={power === null ? undefined : `${formatNumber(power)} W`} />}
      detail={<p>{silent ? silentWords : power === null ? "Power draw not reported by this GPU" : limit === null ? "What the GPU draws now. It reports no power limit, so there is no meter against one." : "What the GPU draws now, against its power limit"}</p>}>
      {power !== null && <Trend samples={history} pick={(sample) => sample.power} name="GPU power" unit=" W" max={powerScale(limit, history)} />}
    </Instrument>
  );

  const cpuPct = reported(hardware.cpu.loadPct);
  const cpuTone = meterTone(cpuPct, THRESHOLDS.cpu.warn, THRESHOLDS.cpu.hot);
  const cpuTile = (
    <Instrument key="cpu" name="cpu" glyph="cpu" label="CPU" size="sm"
      value={<Value value={cpuPct === null ? null : formatNumber(cpuPct)} unit="%" size="sm" />}
      badge={<ToneBadge tone={cpuTone} />}
      meter={<Meter value={cpuPct} tone={cpuTone} label="CPU load" marks={{ warn: THRESHOLDS.cpu.warn, hot: THRESHOLDS.cpu.hot }} size="sm" />}
      detail={<>
        <p>{`Load ${formatNumber(hardware.cpu.load1, 2)} across ${formatNumber(hardware.cpu.cores)} cores (1-minute average)`}</p>
        {/* Node reads "unknown" for the model on the Spark's Arm cores (os.cpus()), so a name that says nothing is not shown. */}
        {!/^(unknown|cpu)?$/i.test(hardware.cpu.model.trim()) && <p className="truncate" title={hardware.cpu.model}>{hardware.cpu.model}</p>}
      </>}>
      <Trend samples={history} pick={(sample) => sample.cpu} name="CPU load" unit="%" max={100} size="sm" />
    </Instrument>
  );

  const disk = hardware.disk;
  const diskTone = meterTone(disk ? disk.usedPct : null, THRESHOLDS.disk.warn, THRESHOLDS.disk.hot);
  const diskTile = (
    <Instrument key="disk" name="disk" glyph="disk" label="Disk" size="sm"
      value={<Value value={disk ? formatNumber(disk.usedGB) : null} of={disk ? `of ${gb(disk.totalGB, 0)}` : undefined} size="sm" />}
      badge={<ToneBadge tone={diskTone} />}
      meter={<Meter value={disk ? disk.usedPct : null} tone={diskTone} label="Disk in use" marks={{ warn: THRESHOLDS.disk.warn, hot: THRESHOLDS.disk.hot }} size="sm" />}
      detail={<p>{disk ? `${gb(disk.totalGB - disk.usedGB, 0)} free on ${disk.mount}` : "df gave no reading for the home folder"}</p>} />
  );

  /* The four a producer watches while work runs, then the rest. Unified memory is the GPU's own pool, so it is one of
     the four; beside a discrete card the card's memory is, and the host's RAM sits with the CPU and the disk. */
  const primary = [gpuTile, unified ? memoryTile : vramTile, tempTile, powerTile];
  const secondary = unified ? [cpuTile, diskTile] : [cpuTile, memoryTile, diskTile];
  return (
    <div className="min-w-0 space-y-4">
      <div className="grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-2">{primary}</div>
      <div className={cn("grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-2", secondary.length === 3 && "@4xl:grid-cols-3 @2xl:[&>*:last-child]:col-span-2 @4xl:[&>*:last-child]:col-span-1")}>{secondary}</div>
    </div>
  );
}
