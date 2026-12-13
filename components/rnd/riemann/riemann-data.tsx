"use client";
import * as React from "react";
import { Segmented, Select, buttonClass, chipClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice } from "@/components/ui/workbench";
import { ExternalLink, FactList, SCROLL_X, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { ByteHistogram, Cell, Eyebrow, HUE_VAR, MiniWave, SampleNote, Tag, TechDetails, WaveformPlot, type Hue } from "@/components/rnd/riemann/riemann-instruments";
import { compressionRunsOf, useExperimentRevisions, usePreviews, useRawReports, useResultsIndex, type Loaded } from "@/components/rnd/riemann/use-riemann-results";
import { PRIME_COUNTS, ZETA_ZERO_ORDINATES } from "@/lib/riemann/sources/reference-data";
import { formatBytes, formatBytesShort, formatWhen, newIdempotencyKey, operationAvailability, type CapabilitiesView } from "@/lib/riemann/ui/view-model";
import { artifactFamily, artifactTitle, buildFixtureRequest, describeProvenance, generatorFamilies, type DatasetView, type FixtureRequest, type RevisionEntryView, type ServerArtifact } from "@/lib/riemann/ui/bench";
import { entropyReading, sampleWords, waveformFacts, type PreviewView } from "@/lib/riemann/ui/preview";
import { measuredSizes, type MeasuredSize } from "@/lib/riemann/ui/export-flow";
import { heldOutLedger } from "@/lib/riemann/ui/experiment-flow";
import { H_CMP_2_RULE } from "@/lib/riemann/benchmarks/h-cmp-2";
import { reportObject, shortArm } from "@/lib/riemann/ui/report-charts";
import { byteTickLabel, logTicks } from "@/lib/riemann/ui/chart";
import { riemannHref } from "@/lib/riemann/ui/links";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { RiemannStorage } from "@/components/rnd/riemann/riemann-storage";

/**
 * DATA: a scientific dataset library. The browser on the left (search, family and split facets, datasets as compact
 * groups with a sparkline per file); the DATA LANDSCAPE (every source by size and the byte entropy of its bounded
 * preview — where a byte coder can and cannot help); the selected source as its real waveform envelope, byte histogram
 * and entropy (GET /api/riemann/artifacts/[id]/preview, first 16 MiB at most, said so), with what a benchmark measured
 * for these exact bytes; and an inspector with provenance, the preservation boundary (a held-out file's ledger) and
 * the actions. Identifiers sit behind "Hashes and identifiers". Upload and fixture creation stay, compact.
 */

/* A Studio artifact (still, clip, take, master, song, Run receipt) is resolved on Exports, through its Studio owner. */
const RESOLVE_NOTE = "Copies a Studio still, clip, take, master, song or Run receipt in by its Studio identity. Manual only; the original is never changed.";
const PREVIEW_CAP = 60;

/** Where an input sits in the registered datasets: its entry (family, split, group) and the dataset and revision. */
export interface Placement { readonly entry: RevisionEntryView; readonly dataset: DatasetView }

export function placements(datasets: readonly DatasetView[]): Map<string, Placement> {
  const map = new Map<string, Placement>();
  for (const dataset of datasets) for (const entry of dataset.latestRevision?.entryList ?? []) if (!map.has(entry.artifactId)) map.set(entry.artifactId, { entry, dataset });
  return map;
}

const SPLIT_WORDS: Readonly<Record<string, string>> = { held_out: "held-out", train: "train", development: "development" };
const splitHue = (split: string | null | undefined): Hue => (split === "held_out" ? "accent" : split === "train" ? "neutral" : split === "development" ? "good" : "violet");

// ── Add data (compact) ────────────────────────────────────────────────────────────────────────────────────────────

function ActionCell({ children, note, noteId, tone = "muted" }: { children: React.ReactNode; note: React.ReactNode; noteId: string; tone?: "muted" | "unavailable" }) {
  return (
    <div className="grid min-w-0 grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-2">
      <span className="min-w-0 [&>button]:w-full">{children}</span>
      <p id={noteId} className="min-w-0 break-words text-meta leading-snug text-muted">{tone === "unavailable" ? <><span className="font-semibold text-fg/80">Unavailable:</span> {note}</> : note}</p>
    </div>
  );
}

function DisabledButton({ label, describedBy }: { label: string; describedBy: string }) {
  return <button type="button" disabled aria-describedby={describedBy} className={buttonClass("subtle", "xs", "cursor-not-allowed opacity-50")}>{label}</button>;
}

function UploadCell({ capabilities, lab, onFile }: { capabilities: CapabilitiesView; lab: RiemannLabState; onFile: (file: File) => void }) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const ready = capabilities.connection === "ready" && capabilities.enabled !== false;
  const busy = lab.upload.phase === "creating" || lab.upload.phase === "sending";
  if (!ready) {
    return (
      <ActionCell noteId="riemann-upload-reason" tone="unavailable" note={capabilities.connection === "ready" ? (capabilities.enabledReason ?? "Riemann Lab is disabled on this installation.") : (capabilities.connectionReason ?? "Reading capabilities.")}>
        <DisabledButton label="Upload file" describedBy="riemann-upload-reason" />
      </ActionCell>
    );
  }
  return (
    <ActionCell noteId="riemann-upload-bound" note={<>Exact immutable bytes{capabilities.maxUploadBytes !== null ? `, at most ${formatBytesShort(String(capabilities.maxUploadBytes))}` : ""}; nothing is overwritten.</>}>
      <button type="button" disabled={busy} aria-describedby="riemann-upload-bound" onClick={() => inputRef.current?.click()} className={buttonClass("primary", "xs")}>{busy ? "Uploading…" : "Upload file"}</button>
      <input ref={inputRef} type="file" hidden tabIndex={-1} aria-hidden disabled={busy}
        onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) onFile(file); }} />
    </ActionCell>
  );
}

interface FrozenFixture { readonly request: FixtureRequest; readonly key: string }

/** Generate one seeded synthetic fixture: generator, seed and size within the generator's own bound. */
function FixtureForm({ lab, onCreated, onClose }: { lab: RiemannLabState; onCreated: (artifact: ServerArtifact) => void; onClose: () => void }) {
  const generators = lab.generators.phase === "ready" ? lab.generators.items : [];
  const [generatorId, setGeneratorId] = React.useState("");
  const [seed, setSeed] = React.useState("1");
  const [size, setSize] = React.useState("65536");
  const [frozen, setFrozen] = React.useState<FrozenFixture | null>(null);
  const generator = generators.find((entry) => entry.generatorId === generatorId) ?? generators[0] ?? null;
  const built = buildFixtureRequest(generator, seed, size);
  const busy = lab.fixture.phase === "working";
  const change = (apply: () => void) => { apply(); setFrozen(null); };
  if (lab.generators.phase === "loading" || lab.generators.phase === "idle") return <LoadingLine>Reading the fixture generators.</LoadingLine>;
  if (lab.generators.phase === "unreadable") return <Notice tone="warning" title="Fixture generators could not be read">{lab.generators.reason}</Notice>;
  if (generators.length === 0) return <Notice tone="warning" title="No fixture generators">The generator route answered with an empty list, so no fixture can be made here.</Notice>;
  const create = async () => {
    const request = frozen ?? (built.ok ? { request: built.request, key: newIdempotencyKey() } : null);
    if (!request) return;
    setFrozen(request);
    const artifact = await lab.createFixture(request.request, request.key);
    if (artifact) { setFrozen(null); onCreated(artifact); }
  };
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-brand-violet/40 bg-panel/70 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <legend className="px-1 text-meta font-semibold text-fg">Create a seeded synthetic fixture</legend>
      {/* Each field's accessible name is its own short label; what it means is attached as its description. */}
      <div className="flex min-w-0 flex-col gap-1 text-meta">
        <label htmlFor="riemann-fixture-generator" className="font-semibold text-muted">Generator</label>
        <Select id="riemann-fixture-generator" aria-describedby="riemann-fixture-generator-help" size="sm" className="min-w-0" value={generator?.generatorId ?? ""} onChange={(event) => { const value = event.currentTarget.value; change(() => setGeneratorId(value)); }}>
          {generators.map((entry) => <option key={entry.generatorId} value={entry.generatorId}>{entry.generatorId} v{entry.version} · {entry.family}</option>)}
        </Select>
        <span id="riemann-fixture-generator-help" className="break-words text-muted">{generator ? `${generator.description} Family: ${generator.family}. ${generator.maxBytes !== null ? `At most ${formatBytes(generator.maxBytes.toString())}.` : "No maximum stated."}` : "Choose a generator."}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-meta">
        <label htmlFor="riemann-fixture-seed" className="font-semibold text-muted">Seed</label>
        <input id="riemann-fixture-seed" aria-describedby="riemann-fixture-seed-help" value={seed} inputMode="numeric" onChange={(event) => { const value = event.currentTarget.value; change(() => setSeed(value)); }} spellCheck={false} className="focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-fg" />
        <span id="riemann-fixture-seed-help" className="text-muted">A whole number. The same generator, seed and size give the same bytes.</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-meta">
        <label htmlFor="riemann-fixture-size" className="font-semibold text-muted">Size (bytes)</label>
        <input id="riemann-fixture-size" aria-describedby="riemann-fixture-size-help" value={size} inputMode="numeric" onChange={(event) => { const value = event.currentTarget.value; change(() => setSize(value)); }} className="focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-fg" />
        <span id="riemann-fixture-size-help" className="text-muted">{/^\d{1,18}$/.test(size.trim()) ? formatBytes(String(BigInt(size.trim()))) : "A whole number of bytes"}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-2 md:col-span-3">
        {!built.ok && <ul className="list-disc pl-4 text-meta text-warm">{built.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        {lab.fixture.phase === "failed" && <Notice tone="error" title="No fixture was created">{lab.fixture.message}</Notice>}
        {busy && <LoadingLine>{lab.fixture.message}</LoadingLine>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!built.ok || busy} onClick={() => { void create(); }} className={buttonClass("primary", "sm")}>{busy ? "Generating…" : "Generate fixture"}</button>
          <button type="button" onClick={onClose} className={buttonClass("ghost", "sm")}>Close</button>
          {built.ok && <span className="break-words text-meta text-muted">{`Sends POST /api/riemann/fixtures with ${built.request.generatorId}, seed ${built.request.seed}, ${formatBytes(built.request.byteLength)}.`}</span>}
        </div>
      </div>
    </fieldset>
  );
}

// ── The landscape ─────────────────────────────────────────────────────────────────────────────────────────────────

type ColourBy = "split" | "family";
const FAMILY_HUES: readonly Hue[] = ["accent", "violet", "good", "warm", "danger"];

interface LandscapePoint { readonly artifact: ServerArtifact; readonly bytes: number; readonly entropy: number; readonly label: string; readonly pcm: boolean; readonly hue: Hue }

function Landscape({ points, selectedId, onSelect, pending, colourBy, families }: { points: readonly LandscapePoint[]; selectedId: string | null; onSelect: (artifact: ServerArtifact) => void; pending: number; colourBy: ColourBy; families: readonly string[] }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const height = width < 560 ? 240 : 290;
  const left = 46;
  const right = 18;
  const top = 12;
  const bottom = 40;
  const plotW = Math.max(60, width - left - right);
  const plotH = height - top - bottom;
  const sizes = points.map((p) => p.bytes);
  const ticks = sizes.length ? logTicks(Math.max(1, Math.min(...sizes)), Math.max(2, ...sizes)) : [1e3, 1e4, 1e5, 1e6];
  const lo = Math.log10(ticks[0]);
  const hi = Math.log10(ticks[ticks.length - 1]);
  const x = (bytes: number) => left + 8 + ((Math.log10(Math.max(1, bytes)) - lo) / Math.max(1e-9, hi - lo)) * (plotW - 16);
  const y = (entropy: number) => top + plotH - (entropy / 8.4) * plotH;
  const placed: { x: number; y: number; w: number }[] = [];
  const labelAll = points.length <= 26 && width >= 560;
  const ordered = [...points].sort((a, b) => y(a.entropy) - y(b.entropy));
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="group"
        aria-label={points.length ? `Data landscape: ${points.length} sources by file size (log scale) and byte entropy of the bytes read (bits per byte, 0 to 8)` : "Data landscape: no source has a readable preview yet"}>
        <rect x={left} y={y(8.4)} width={plotW} height={y(7.6) - y(8.4)} fill="var(--color-danger)" opacity={0.07} />
        <text x={left + 8} y={y(7.6) - 5} fontSize={10.5} fill="var(--color-danger)">≈ 8 bits/byte: no byte-level redundancy left</text>
        {[0, 2, 4, 6, 8].map((v) => (
          <g key={v}><line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeOpacity={0.45} /><text x={left - 7} y={y(v) + 3.5} fontSize={10.5} textAnchor="end" fill="var(--color-muted)">{v}</text></g>
        ))}
        {ticks.map((t) => <text key={t} x={x(t)} y={height - bottom + 15} fontSize={10.5} textAnchor="middle" fill="var(--color-muted)">{byteTickLabel(t)}</text>)}
        <text x={left + plotW / 2} y={height - 6} fontSize={11} textAnchor="middle" fill="var(--color-muted)">file size (log scale, decimal units)</text>
        <text x={12} y={top + plotH / 2} fontSize={11} textAnchor="middle" fill="var(--color-muted)" transform={`rotate(-90 12 ${top + plotH / 2})`}>entropy (bits / byte)</text>
        {points.length === 0 && <text x={left + plotW / 2} y={top + plotH / 2} fontSize={13} textAnchor="middle" fill="var(--color-fg)">{pending ? `Reading ${pending} ${pending === 1 ? "preview" : "previews"}…` : "No source has a readable preview yet"}</text>}
        {ordered.map((p) => {
          const cx = x(p.bytes);
          const cy = y(p.entropy);
          const on = p.artifact.artifactId === selectedId;
          const fill = HUE_VAR[p.hue];
          const select = () => onSelect(p.artifact);
          let label: React.ReactNode = null;
          if (labelAll || on) {
            const w = p.label.length * 6 + 6;
            let lx = cx + 10;
            if (lx + w > left + plotW) lx = cx - 10 - w;
            let ly = cy + 4;
            for (let k = 0; k < 30; k += 1) { const hit = placed.find((q) => Math.abs(q.y - ly) < 11 && lx < q.x + q.w && lx + w > q.x); if (!hit) break; ly = hit.y + 11; }
            placed.push({ x: lx, y: ly, w });
            label = <text x={lx} y={ly} fontSize={10.5} fontWeight={on ? 650 : 400} fill={on ? "var(--color-fg)" : "var(--color-muted)"}>{p.label}</text>;
          }
          return (
            <g key={p.artifact.artifactId} role="button" tabIndex={0} aria-pressed={on} aria-label={`${p.label}: ${formatBytes(String(p.bytes))}, entropy ${p.entropy.toFixed(3)} bits per byte`}
              onClick={select} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } }} className="cursor-pointer outline-none [&:focus-visible>.ring]:stroke-accent">
              <circle className="ring" cx={cx} cy={cy} r={11} fill="transparent" stroke={on ? "var(--color-fg)" : "transparent"} strokeWidth={1.5} />
              {p.pcm ? <circle cx={cx} cy={cy} r={on ? 6.5 : 5} fill={fill} stroke="var(--color-bg)" strokeWidth={2} />
                : <rect x={cx - 4.5} y={cy - 4.5} width={9} height={9} transform={`rotate(45 ${cx} ${cy})`} fill={fill} stroke="var(--color-bg)" strokeWidth={2} />}
              {label}
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-meta text-muted">
        {colourBy === "split"
          ? (["held_out", "train", "development", null] as const).map((split) => <span key={split ?? "none"} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: HUE_VAR[splitHue(split)] }} />{split ? SPLIT_WORDS[split] : "not in a dataset"}</span>)
          : families.map((family, i) => <span key={family} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: HUE_VAR[FAMILY_HUES[i % FAMILY_HUES.length]] }} />{family}</span>)}
        <span className="inline-flex items-center gap-1.5">● PCM audio · ◆ other bytes</span>
        {pending > 0 && points.length > 0 && <span>{pending} more {pending === 1 ? "preview" : "previews"} reading</span>}
      </div>
    </div>
  );
}

// ── The selected source ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * What benchmarks measured for these exact bytes: the baseline (zstd L3) against the H-CMP-2 candidate when it ran on
 * them, else against the smallest other arm — each with the run that measured it. None without the baseline.
 */
function measuredLine(sizes: ReadonlyMap<string, MeasuredSize>): { base: MeasuredSize; best: MeasuredSize } | null {
  const base = sizes.get("zstd/v1@3");
  if (!base) return null;
  const others = [...sizes.values()].filter((size) => size.armId !== base.armId);
  const best = sizes.get(H_CMP_2_RULE.candidateArm) ?? others.reduce<MeasuredSize | null>((a, b) => (a === null || b.outputBytes < a.outputBytes ? b : a), null);
  return best ? { base, best } : null;
}

function ComparisonBars({ sizes, original }: { sizes: ReadonlyMap<string, MeasuredSize>; original: number }) {
  const rows = [...sizes.values()].sort((a, b) => a.outputBytes - b.outputBytes).slice(0, 6);
  const max = Math.max(original, ...rows.map((r) => r.outputBytes));
  return (
    <ul className="space-y-1.5" aria-label="Complete artifact bytes measured for this file, per arm">
      {rows.map((row) => (
        <li key={row.armId} className="grid min-w-0 grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-center gap-2 text-meta">
          <span className="truncate text-right text-fg/85" title={row.armId}>{shortArm(row.armId)}</span>
          <span className="h-3 rounded" style={{ width: `${Math.max(2, (row.outputBytes / max) * 100).toFixed(1)}%`, background: row.armId === "zstd/v1@3" ? "var(--color-warm)" : row.armId.startsWith("research:") ? "var(--color-accent)" : "var(--color-brand-violet)" }} />
          <span className="tabular-nums text-muted">{((row.outputBytes / original) * 100).toFixed(1)}%</span>
        </li>
      ))}
    </ul>
  );
}

function SourcePreview({ artifact, preview, placement, sizes }: { artifact: ServerArtifact; preview: Loaded<PreviewView> | undefined; placement: Placement | undefined; sizes: ReadonlyMap<string, MeasuredSize> }) {
  const view = preview?.phase === "ready" ? preview.value : null;
  const split = placement?.entry.split ?? null;
  const hue: Hue = view?.waveform ? "accent" : "violet";
  const measured = measuredLine(sizes);
  const entropy = view ? entropyReading(view.byteStats.entropyBitsPerByte) : null;
  const tags = [
    ...(view?.waveform ? waveformFacts(view.waveform) : view?.kind === "tensor" ? [`safetensors · ${view.tensors?.count ?? 0} tensors`] : view?.adapter.detected ? [`${view.adapter.detected} (adapter refused)`] : []),
    ...(placement ? [placement.entry.family] : []),
    ...(split ? [SPLIT_WORDS[split] ?? split] : []),
  ];
  return (
    <Cell id="riemann-selected-source" title="Selected source" hue={hue}>
      <div className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="break-words text-xl font-semibold tracking-tight text-fg">{artifactTitle(artifact)}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">{tags.map((tag) => <Tag key={tag} hue={tag === "held-out" ? "warm" : hue}>{tag}</Tag>)}</div>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold tabular-nums text-fg">{Number(artifact.byteLength).toLocaleString("en-US")} <span className="text-meta font-normal text-muted">bytes</span></p>
            <p className="text-meta text-muted">SHA-256 recorded at ingest{view ? ` · ${sampleWords(view.sample)}` : ""}</p>
          </div>
        </div>
        {!preview || preview.phase === "idle" || preview.phase === "loading" ? <LoadingLine>Reading this source&apos;s bounded preview.</LoadingLine>
          : preview.phase === "unreadable" ? <Notice tone="warning" title="No preview">{preview.reason} Size, provenance and identity below are the artifact record&apos;s own.</Notice>
            : view && (
              <>
                <SampleNote preview={view} />
                {view.waveform && view.waveform.envelope[0]?.length ? <WaveformPlot waveform={view.waveform} complete={view.sample.complete} />
                  : view.tensors ? (
                    <div className={`${SCROLL_X} rounded-md border border-line/60`}>
                      <table className="w-full text-left text-meta">
                        <caption className="sr-only">Tensors in this safetensors file with their shapes and statistics</caption>
                        <thead><tr className="text-muted"><th scope="col" className="px-2 py-1">Tensor</th><th scope="col" className="px-2 py-1">dtype</th><th scope="col" className="px-2 py-1">Shape</th><th scope="col" className="px-2 py-1">min / mean / max</th><th scope="col" className="px-2 py-1">Range <span className="font-normal">(shared axis)</span></th></tr></thead>
                        <tbody>{(() => {
                          const rows = view.tensors.items.slice(0, 12);
                          const known = rows.flatMap((t) => (t.stats && t.stats.min !== null && t.stats.max !== null ? [t.stats.min, t.stats.max] : []));
                          const lo = known.length ? Math.min(...known) : 0;
                          const hi = known.length ? Math.max(...known) : 1;
                          const x = (v: number) => (hi === lo ? 60 : 4 + ((v - lo) / (hi - lo)) * 112);
                          return rows.map((t) => (
                            <tr key={t.name} className="border-t border-line/60"><td className="break-all px-2 py-1 font-mono text-fg/90">{t.name}</td><td className="px-2 py-1">{t.dtype}</td><td className="px-2 py-1 font-mono">[{t.shape.join(" × ")}]</td>
                              <td className="px-2 py-1 font-mono">{t.stats && t.stats.min !== null ? `${t.stats.min.toPrecision(4)} / ${t.stats.mean?.toPrecision(4)} / ${t.stats.max?.toPrecision(4)}${t.stats.nanCount || t.stats.infCount ? ` · ${t.stats.nanCount} NaN, ${t.stats.infCount} ±∞` : ""}` : "not computed"}</td>
                              <td className="px-2 py-1">{t.stats && t.stats.min !== null && t.stats.max !== null ? (
                                <svg width={120} height={12} aria-hidden className="block"><line x1={4} x2={116} y1={6} y2={6} stroke="var(--color-line)" /><line x1={x(t.stats.min)} x2={x(t.stats.max)} y1={6} y2={6} stroke="var(--color-brand-violet)" strokeWidth={4} strokeLinecap="round" />{t.stats.mean !== null && <circle cx={x(t.stats.mean)} cy={6} r={2.5} fill="var(--color-fg)" />}</svg>
                              ) : null}</td></tr>
                          ));
                        })()}</tbody>
                      </table>
                      {view.tensors.items.length > 12 || view.tensors.truncated ? <p className="px-2 py-1 text-meta text-muted">{view.tensors.count} tensors; the first 12 listed.</p> : null}
                    </div>
                  ) : <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-meta text-muted">{view.adapter.refusal ? `The ${view.adapter.detected ?? "format"} adapter refused these bytes (${view.adapter.refusal.code}): ${view.adapter.refusal.detail}` : "No typed adapter recognises these bytes, so they are shown as a byte distribution only."}</p>}
              </>
            )}
        <div className="flex min-w-0 flex-wrap gap-x-8 gap-y-2">
          {entropy && <div><Eyebrow>Entropy</Eyebrow><p className="text-xl font-semibold tabular-nums text-fg">{entropy.value} <span className="text-meta font-normal text-muted">bits/byte</span></p></div>}
          {view && <div><Eyebrow>Zero / printable bytes</Eyebrow><p className="text-xl font-semibold tabular-nums text-fg">{(view.byteStats.zeroFraction * 100).toFixed(1)}% <span className="text-muted">/</span> {(view.byteStats.printableFraction * 100).toFixed(1)}%</p></div>}
          {measured && (
            <div className="min-w-0">
              <Eyebrow>Measured in {measured.base.hypothesisId ?? "a benchmark"} · run {measured.base.runId.slice(0, 8)}</Eyebrow>
              <p className="break-words text-xl font-semibold tabular-nums text-fg">{measured.base.outputBytes.toLocaleString("en-US")} → {measured.best.outputBytes.toLocaleString("en-US")} <span className="text-meta font-normal text-muted">bytes · zstd L3 → {shortArm(measured.best.armId)}</span></p>
            </div>
          )}
        </div>
      </div>
      {view && (
        <div className="-mx-3 -mb-3 mt-3 grid min-w-0 grid-cols-1 border-t border-line/70 sm:-mx-3.5 sm:-mb-3.5 lg:grid-cols-[1.25fr_1fr_1fr]">
          <div className="min-w-0 p-3"><p className="mb-1 text-meta font-semibold text-fg">Byte distribution <span className="font-normal text-muted">· 256 values, log count</span></p><ByteHistogram stats={view.byteStats} hue={hue} /></div>
          <div className="min-w-0 border-t border-line/70 p-3 lg:border-l lg:border-t-0">
            <p className="mb-2 text-meta font-semibold text-fg">Entropy <span className="font-normal text-muted">· of the bytes read, 0–8 bits/byte</span></p>
            {entropy && (
              <>
                <div className="relative h-24 rounded-md border border-line/70 bg-bg/60" aria-hidden>
                  <div className="absolute inset-x-0 bottom-0 rounded-b-md" style={{ height: `${(entropy.fraction * 100).toFixed(1)}%`, background: "linear-gradient(180deg, rgba(139,92,246,0.55), rgba(139,92,246,0.15))" }} />
                  <span className="absolute inset-x-0 top-0 border-t border-dashed border-danger/60" />
                  <span className="absolute right-1 top-0.5 text-2xs text-danger">8</span>
                </div>
                <p className="mt-1.5 text-meta text-muted">{entropy.words}. One number for the read; no per-window profile is recorded.</p>
              </>
            )}
          </div>
          <div className="min-w-0 border-t border-line/70 p-3 lg:border-l lg:border-t-0">
            <p className="mb-2 text-meta font-semibold text-fg">Compression measured <span className="font-normal text-muted">· artifact ÷ input bytes</span></p>
            {sizes.size ? <ComparisonBars sizes={sizes} original={Number(artifact.byteLength)} /> : <p className="text-meta text-muted">No benchmark has measured these exact bytes on this installation. Nothing is estimated.</p>}
          </div>
        </div>
      )}
    </Cell>
  );
}

// ── The view ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function RiemannData({ capabilities, lab, selected, onUpload, onSelect, onExport, onExperiment, onStudio }: {
  capabilities: CapabilitiesView;
  lab: RiemannLabState;
  selected: ServerArtifact | null;
  onUpload: (file: File) => void;
  onSelect: (artifact: ServerArtifact) => void;
  onExport: (artifact: ServerArtifact) => void;
  /** Opens Experiments on a hypothesis; without it "Use in experiment" is a link. */
  onExperiment?: (hypothesisId: string) => void;
  /** Opens the Exports workbench on the Studio artifact picker (P11-T02); without it the action is unavailable. */
  onStudio?: () => void;
}) {
  const [fixtureOpen, setFixtureOpen] = React.useState(false);
  const studioPack = operationAvailability(capabilities, "pack");
  const [query, setQuery] = React.useState("");
  const [familyFilter, setFamilyFilter] = React.useState<string | null>(null);
  const [splitFilter, setSplitFilter] = React.useState<string | null>(null);
  const [colourBy, setColourBy] = React.useState<ColourBy>("split");
  const inputs = lab.inputs;
  const listing = lab.serverArtifacts;
  const fixtures = capabilities.connection === "ready" ? capabilities.fixtures : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." };
  const upload = lab.upload;
  const gens = generatorFamilies(lab.generators.phase === "ready" ? lab.generators.items : []);
  const datasets = lab.datasets.phase === "ready" ? lab.datasets.items : [];
  const placed = placements(datasets);
  const familyOf = (artifact: ServerArtifact) => placed.get(artifact.artifactId)?.entry.family ?? artifactFamily(artifact, gens);
  const previews = usePreviews(inputs.slice(0, PREVIEW_CAP).map((artifact) => artifact.artifactId));
  const active = selected !== null;
  const results = useResultsIndex(active);
  const revisions = useExperimentRevisions(active);
  const compression = compressionRunsOf(results);
  const reports = useRawReports(compression.map((item) => item.runId));
  const readyReports = compression.flatMap((item) => { const r = reports.get(item.runId); return r?.phase === "ready" ? [{ runId: item.runId, hypothesisId: item.hypothesisId, body: r.value }] : []; });
  const sizes = selected ? measuredSizes(selected, readyReports) : new Map<string, MeasuredSize>();

  const families = [...new Set(inputs.map(familyOf))].sort();
  const splitOf = (artifact: ServerArtifact) => placed.get(artifact.artifactId)?.entry.split ?? null;
  const q = query.trim().toLowerCase();
  const visible = inputs.filter((artifact) => {
    if (familyFilter && familyOf(artifact) !== familyFilter) return false;
    if (splitFilter && (splitOf(artifact) ?? "none") !== splitFilter) return false;
    if (!q) return true;
    const place = placed.get(artifact.artifactId);
    return [artifactTitle(artifact), familyOf(artifact), artifact.sha256, artifact.artifactId, place?.dataset.label ?? "", place?.entry.sourceGroup ?? ""].some((text) => text.toLowerCase().includes(q));
  });
  const groups: { key: string; title: string; dataset: DatasetView | null; items: ServerArtifact[] }[] = [];
  for (const dataset of datasets) {
    const items = visible.filter((artifact) => placed.get(artifact.artifactId)?.dataset.datasetId === dataset.datasetId);
    if (items.length) groups.push({ key: dataset.datasetId, title: dataset.label, dataset, items });
  }
  const loose = visible.filter((artifact) => !placed.has(artifact.artifactId));
  if (loose.length) groups.push({ key: "loose", title: datasets.length ? "Not in a dataset" : "Inputs on this server", dataset: null, items: loose });

  const familyIndex = new Map(families.map((family, i) => [family, i]));
  const points: LandscapePoint[] = visible.flatMap((artifact) => {
    const p = previews.get(artifact.artifactId);
    if (p?.phase !== "ready") return [];
    const split = splitOf(artifact);
    return [{ artifact, bytes: Number(artifact.byteLength), entropy: p.value.byteStats.entropyBitsPerByte, label: artifactTitle(artifact).replace(/^hcmp2-/, ""), pcm: Boolean(p.value.waveform),
      hue: colourBy === "split" ? splitHue(split) : FAMILY_HUES[(familyIndex.get(familyOf(artifact)) ?? 0) % FAMILY_HUES.length] }];
  });
  const pending = visible.filter((artifact) => { const p = previews.get(artifact.artifactId); return !p || p.phase === "loading"; }).length;

  const place = selected ? placed.get(selected.artifactId) : undefined;
  const heldOut = place?.entry.split === "held_out";
  const ledgerReport = place ? readyReports.find((r) => reportObject(r.body) && (reportObject(r.body)?.dataset as Record<string, unknown> | undefined)?.manifestSha256 === place.dataset.latestRevision?.manifestSha256) : undefined;
  const ledger = ledgerReport ? heldOutLedger(reportObject(ledgerReport.body), ledgerReport.runId) : null;
  const usedBy = revisions.phase === "ready" && place?.dataset.latestRevision ? revisions.value.filter((r) => r.datasetRevisionId === place.dataset.latestRevision?.revisionId) : [];
  const experimentHypothesis = (usedBy.find((r) => r.purpose === "qualification") ?? usedBy[0])?.hypothesisId ?? "H-CMP-1";

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)_minmax(0,340px)]" data-riemann-data>
      {/* ── The browser ── */}
      <aside aria-label="Dataset library" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2.5">
        <label className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-line-strong/60 bg-bg/70 px-3 text-meta text-muted focus-within:border-accent/70 focus-within:ring-2 focus-within:ring-accent/70">
          <span aria-hidden>⌕</span>
          <span className="sr-only">Search the library</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search files, families, hashes…" className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted" />
        </label>
        <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Filter by family">
          {families.map((family) => {
            const count = inputs.filter((artifact) => familyOf(artifact) === family).length;
            const on = familyFilter === family;
            return <button key={family} type="button" aria-pressed={on} onClick={() => setFamilyFilter(on ? null : family)} className={chipClass(on, "xs")}>{family} <b className="ml-1 tabular-nums">{count}</b></button>;
          })}
        </div>
        {datasets.length > 0 && (
          <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Filter by split">
            {(["held_out", "train", "development", "none"] as const).map((split) => {
              const count = inputs.filter((artifact) => (splitOf(artifact) ?? "none") === split).length;
              if (count === 0) return null;
              const on = splitFilter === split;
              return <button key={split} type="button" aria-pressed={on} onClick={() => setSplitFilter(on ? null : split)} className={chipClass(on, "xs")}>{split === "none" ? "not in a dataset" : SPLIT_WORDS[split]} <b className="ml-1 tabular-nums">{count}</b></button>;
            })}
          </div>
        )}
        <div className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border border-line/70 bg-panel/50 p-2.5" role="group" aria-label="Add an input">
          <UploadCell capabilities={capabilities} lab={lab} onFile={onUpload} />
          {fixtures.available ? (
            <ActionCell noteId="riemann-fixture-note" note="Seeded synthetic bytes with recorded provenance.">
              <button type="button" aria-expanded={fixtureOpen} aria-controls="riemann-fixture-form" aria-describedby="riemann-fixture-note" onClick={() => setFixtureOpen((open) => !open)} className={buttonClass("subtle", "xs")}>Create fixture</button>
            </ActionCell>
          ) : (
            <ActionCell noteId="riemann-fixture-reason" tone="unavailable" note={fixtures.reason ?? "Fixture generation is not offered on this host."}>
              <DisabledButton label="Create fixture" describedBy="riemann-fixture-reason" />
            </ActionCell>
          )}
          {studioPack.available && onStudio ? (
            <ActionCell noteId="riemann-resolve-note" note={RESOLVE_NOTE}>
              <button type="button" aria-describedby="riemann-resolve-note" onClick={onStudio} className={buttonClass("subtle", "xs")}>Choose Studio artifact</button>
            </ActionCell>
          ) : (
            <ActionCell noteId="riemann-resolve-reason" tone="unavailable" note={studioPack.available ? "Choosing a Studio artifact needs the Exports workbench." : studioPack.reason ?? "Packing is not offered on this host."}>
              <DisabledButton label="Choose Studio artifact" describedBy="riemann-resolve-reason" />
            </ActionCell>
          )}
        </div>
        <p className="px-0.5 text-meta text-muted">{listing.phase === "loading" ? "Reading this server's inputs." : inputs.length ? `${inputs.length} ${inputs.length === 1 ? "input" : "inputs"} on this server${visible.length !== inputs.length ? ` · ${visible.length} shown` : ""}` : "No inputs yet"}</p>
        {listing.phase === "unreadable" && <Notice tone="warning" title="The server's input list could not be read">{listing.reason} {inputs.length ? "Shown below: the files uploaded in this browser session." : "Files you upload in this session still appear here."}</Notice>}
        {inputs.length === 0 && listing.phase !== "loading" && <EmptyState title="No inputs yet">Upload a file or create a fixture. Its identity is the SHA-256 of its exact bytes; a fresh installation holds none — nothing private is pre-seeded.</EmptyState>}
        {groups.map((group) => {
          const total = group.items.reduce((sum, artifact) => sum + Number(artifact.byteLength), 0);
          const held = group.dataset?.latestRevision?.entryList.some((entry) => entry.split === "held_out");
          return (
            <section key={group.key} aria-label={group.title} className="min-w-0 overflow-hidden rounded-xl border border-line/80 bg-panel/55">
              <div className="flex min-w-0 items-baseline gap-2 px-3 pb-1.5 pt-2.5">
                <p className="min-w-0 flex-1 break-words text-meta font-semibold text-fg">{group.title}</p>
                <span className="shrink-0 text-meta text-muted">{group.items.length} {group.items.length === 1 ? "file" : "files"} · {formatBytesShort(String(total))}</span>
              </div>
              {group.dataset && <div className="px-3 pb-2"><Tag hue={held ? "warm" : "violet"}>{held ? "held-out sealed" : group.dataset.purpose ?? "dataset"}</Tag></div>}
              <ul className="min-w-0">
                {group.items.map((artifact) => {
                  const on = selected?.artifactId === artifact.artifactId;
                  const p = previews.get(artifact.artifactId);
                  const view = p?.phase === "ready" ? p.value : null;
                  const split = splitOf(artifact);
                  const sub = [view?.waveform ? waveformFacts(view.waveform).slice(0, 3).join(" · ") : familyOf(artifact), split ? SPLIT_WORDS[split] ?? split : null].filter(Boolean).join(" · ");
                  return (
                    <li key={artifact.artifactId} className="min-w-0 border-t border-line/50">
                      <button type="button" aria-pressed={on} onClick={() => onSelect(artifact)} className={`focusable grid w-full min-w-0 grid-cols-[8px_minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-1.5 text-left ${on ? "bg-[linear-gradient(90deg,rgba(34,204,255,0.14),rgba(139,92,246,0.06))] shadow-[inset_2px_0_0_var(--color-accent)]" : "hover:bg-panel-2/50"}`}>
                        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: HUE_VAR[splitHue(split)] }} />
                        <span className="min-w-0"><span className="block truncate text-meta text-fg" title={artifactTitle(artifact)}>{artifactTitle(artifact)}</span> <span className="block break-words text-[10.5px] leading-snug text-muted">{sub}</span></span>
                        <span className="hidden sm:block"><MiniWave preview={view} width={64} height={20} hue={view?.waveform ? "accent" : "violet"} /></span>
                        <span className="text-right text-meta tabular-nums text-muted">{formatBytesShort(artifact.byteLength)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        <details className="min-w-0 rounded-xl border border-line/70 bg-panel/40 px-3 py-2">
          <summary className="focusable cursor-pointer rounded text-meta font-semibold text-fg">Public reference tables (read-only)</summary>
          <p className="mt-1 text-meta text-muted">Published values the Atlas compares against. Not experiment runs and not inputs to a pack.</p>
          <ul className="mt-1.5 space-y-1.5 text-meta">
            {[ZETA_ZERO_ORDINATES, PRIME_COUNTS].map((table) => (
              <li key={table.tableId} className="min-w-0"><span className="block text-fg">{table.title}</span><span className="block text-meta text-muted">{table.localCheck}</span>
                {table.provenance.map((source) => <span key={source.url} className="block text-meta"><ExternalLink href={source.url}>{source.label}</ExternalLink></span>)}</li>
            ))}
          </ul>
        </details>
        <RiemannStorage />
      </aside>

      {/* ── The landscape and the selected source ── */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        {fixtureOpen && fixtures.available && (
          <div id="riemann-fixture-form"><FixtureForm lab={lab} onClose={() => setFixtureOpen(false)} onCreated={(artifact) => { onSelect(artifact); setFixtureOpen(false); }} /></div>
        )}
        {upload.phase !== "idle" && (
          <div role="status">
            {upload.phase === "failed" ? <Notice tone="error" announce="none" title={`Upload of ${upload.fileName ?? "the file"} failed`}>{upload.message}</Notice>
              : upload.phase === "done" ? <Notice tone="good" title={`Uploaded ${upload.fileName ?? "file"}`}>Stored as an immutable artifact; it is selected below.{upload.labelNote ? ` ${upload.labelNote}` : ""}</Notice>
                : <Notice tone="info" title={upload.phase === "creating" ? "Reserving an upload" : "Sending bytes"}>{upload.message}</Notice>}
          </div>
        )}
        {lab.fixture.phase === "done" && lab.fixture.result && <Notice tone="good" title="Fixture created">{artifactTitle(lab.fixture.result)} is stored as an immutable artifact.</Notice>}
        <Cell id="riemann-landscape" title="Data landscape" hue="accent" meta={<Segmented label="Colour the landscape by" value={colourBy} onChange={setColourBy} options={[{ id: "split", label: "by split" }, { id: "family", label: "by family" }]} />}>
          <p className="mb-1 text-sm font-semibold text-fg">Every source by size and byte entropy — where compression can and cannot help</p>
          <Landscape points={points} selectedId={selected?.artifactId ?? null} onSelect={onSelect} pending={pending} colourBy={colourBy} families={families} />
        </Cell>
        {selected ? <SourcePreview artifact={selected} preview={previews.get(selected.artifactId)} placement={place} sizes={sizes} />
          : inputs.length > 0 ? <EmptyState title="No source selected">Choose a file in the library or a point in the landscape.</EmptyState> : null}
      </div>

      {/* ── The inspector ── */}
      <aside aria-label="Source inspector" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5 shadow-[inset_0_2px_0_0_rgba(139,92,246,0.35)]">
        {selected ? (
          <div className="space-y-3">
            <div>
              <Eyebrow hue="accent">Source</Eyebrow>
              <p className="mt-1 break-words text-lg font-semibold text-fg">{artifactTitle(selected)}</p>
              {place && <p className="break-words text-meta text-muted">{place.dataset.label}</p>}
            </div>
            <FactList rows={[
              { key: "family", label: "Family", value: familyOf(selected) },
              { key: "size", label: "Size", value: formatBytes(selected.byteLength) },
              ...(place?.entry.sourceGroup ? [{ key: "group", label: "Source group", value: place.entry.sourceGroup, mono: true }] : []),
              { key: "split", label: "Split", value: place?.entry.split ? SPLIT_WORDS[place.entry.split] ?? place.entry.split : "Assigned only when a dataset revision includes it" },
              { key: "added", label: "Added", value: selected.createdAt ? formatWhen(selected.createdAt) : "Not reported" },
            ]} />
            <div>
              <Eyebrow className="mb-1">Provenance</Eyebrow>
              <p className="break-words text-meta text-fg/90">{describeProvenance(selected)}</p>
              {!selected.provenance && <p className="mt-1 text-meta text-muted">No further provenance is recorded for this file (the artifact record&apos;s provenance is empty).</p>}
            </div>
            {heldOut ? (
              <div className="rounded-xl border border-warm/35 bg-warm/5 p-3">
                <p className="flex items-center gap-2 font-semibold text-warm"><span aria-hidden className="grid h-6 w-6 place-items-center rounded-full border border-warm text-[12px]">◆</span>Preservation boundary · sealed held-out</p>
                <p className="mt-2 text-meta text-fg/90">{ledger
                  ? <>Read {ledger.granted === 1 ? "once" : `${ledger.granted} times`}, for qualification, by run <span className="font-mono">{ledger.runId?.slice(0, 8)}</span>{ledger.accessedAt ? ` at ${ledger.accessedAt.slice(11, 19)} UTC` : ""}. No development measurement may read these bytes; a further qualification read is refused by the ledger.</>
                  : "Held-out data is read only by a pre-registered qualification; development measurements never read it. No ledger record of an access was found in the reports read here."}</p>
                {ledger && <div className="mt-2 flex flex-wrap gap-1.5"><Tag hue="warm">{ledger.granted} granted {ledger.granted === 1 ? "access" : "accesses"}</Tag><Tag>{ledger.refused} refused</Tag>{ledger.moreThanOnce && <Tag hue="danger">read more than once</Tag>}</div>}
              </div>
            ) : (
              <div className="rounded-xl border border-brand-violet/40 bg-brand-violet/5 p-3">
                <p className="font-semibold text-[#c4b5fd]">{place ? "Development data" : "Not in a dataset yet"}</p>
                <p className="mt-1 text-meta text-fg/90">{place ? "Free to use for development and tuning. Never eligible as held-out evidence." : "Any experiment that includes it assigns its split in a frozen dataset revision, before any arm runs."} The preservation boundary is the exact whole-file bytes.</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {onExperiment
                ? <button type="button" onClick={() => onExperiment(experimentHypothesis)} className={buttonClass("primary", "sm")}>Use in experiment</button>
                : <a href={riemannHref({ view: "experiments", hypothesis: experimentHypothesis })} className={buttonClass("primary", "sm")}>Use in experiment</a>}
              <button type="button" onClick={() => onExport(selected)} className={buttonClass("subtle", "sm")}>Export…</button>
            </div>
            {heldOut && <p className="text-meta text-muted">Held-out files enter only a pre-registered qualification; a development experiment over this revision never reads them, and the server refuses a second qualification read before anything runs.</p>}
            <TechDetails>
              <p>sha-256 {selected.sha256}</p>
              <p>artifact {selected.artifactId}</p>
              <p>kind {selected.kind} · owner {selected.owner}</p>
              {place?.dataset.latestRevision && <p>dataset revision {place.dataset.latestRevision.revisionId}</p>}
              {place?.dataset.latestRevision?.manifestSha256 && <p>manifest {place.dataset.latestRevision.manifestSha256}</p>}
              {usedBy.map((r) => <p key={r.experimentRevisionId}>experiment {r.hypothesisId} {r.experimentRevisionId}</p>)}
              <p className="font-sans text-muted">File identity is a digest of the original bytes. It is not proof of historical authenticity or of who made the file.</p>
            </TechDetails>
          </div>
        ) : <EmptyState title="No input selected">Choose a file to see its provenance, preservation boundary and identity.</EmptyState>}
      </aside>
    </div>
  );
}
