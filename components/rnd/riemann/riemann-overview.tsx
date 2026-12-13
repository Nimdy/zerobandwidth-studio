"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { Segmented, buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { FactList, StatusChip } from "@/components/rnd/riemann/riemann-kit";
import {
  ComputeOffer, DEFAULT_TOGGLES, DomainPlot, EmptyInstrument, HardyPlot, MATH_FAMILY, ModulusSurface, NAVIGATOR_MODES, Stage, Tag, ZeroNavigator,
  countCheckLine, createHoverBus, domainCoverage, hardyChips, hardyCoverage, type AtlasToggles, type NavigatorMode,
} from "@/components/rnd/riemann/riemann-atlas";
import { PrimeResidual, SchoenfeldBand, SpacingHistogram } from "@/components/rnd/riemann/riemann-atlas-arith";
import { ZeroInspector } from "@/components/rnd/riemann/riemann-atlas-inspector";
import { useRiemannAtlas, type AtlasData } from "@/components/rnd/riemann/use-riemann-atlas";
import { buildDomainComputation, buildHardyComputation, buildPrimeComputation, buildZeroComputation } from "@/lib/riemann/ui/atlas";
import { MODULUS_RANGE, PHASE_LUT, clampWindow, modulusShade, phaseSlot, sci, zerosInRange, type AtlasWindow, type ZeroList } from "@/lib/riemann/ui/atlas-layers";
import { COMPUTATION_TITLE, describeRun, formatProgress, isComputationRun, stageText, type CapabilitiesView, type RunRecord } from "@/lib/riemann/ui/view-model";
import type { RiemannLink } from "@/lib/riemann/ui/links";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * THE ATLAS (the Riemann Lab's first view): a computational-mathematics workstation over what THIS host computed. The
 * main column holds the instruments — the domain colouring of ζ(σ + it), Hardy's Z(t) on the same t axis, the zero
 * navigator over the whole computed list, π − li and π − R, ψ(x) in the Schoenfeld band, the spacing histogram and the
 * −log|ζ| surface; the left rail holds the layer switches, the colour encoding and the instrument outline; the right
 * inspector holds the selected zero. The window (t0, t1, σ top) and the selected zero live in the address.
 *
 * Every instrument draws only verified layers. One with nothing computed for its window says so and offers the real
 * governed computation that would fill it (POST /api/riemann/computations, previewed, under its own key), monitored in
 * place; nothing here is sample or concept data.
 */

const DEFAULT_WINDOW: AtlasWindow = { t0: 0, t1: 100, s1: 4 };

/** The window an unparameterised link opens on: the latest domain layer's, else the first 100 of t (σ up to 4). */
export function defaultAtlasWindow(atlas: Pick<AtlasData, "layers">, zeros: ZeroList | null): AtlasWindow {
  const d = atlas.layers.domain;
  if (d?.t && d.sigma && d.t[1] > 0) return clampWindow({ t0: Math.max(0, d.t[0]), t1: d.t[1], s1: d.sigma[1] });
  const last = zeros?.zeros.length ? zeros.zeros[zeros.zeros.length - 1].t : null;
  if (last !== null && last < 100) return clampWindow({ t0: 0, t1: Math.max(30, Math.ceil(last + 2)), s1: 4 });
  return DEFAULT_WINDOW;
}

interface Preset { readonly id: string; readonly label: string; readonly window: AtlasWindow }
function presetsFor(zeros: ZeroList | null): Preset[] {
  const out: Preset[] = [{ id: "strip", label: "t 0–100", window: DEFAULT_WINDOW }, { id: "first", label: "t 10–52 · σ ≤ 1.5", window: { t0: 10, t1: 52, s1: 1.5 } }];
  const last = zeros?.zeros.length ? zeros.zeros[zeros.zeros.length - 1].t : null;
  if (last !== null && last > 100) out.push({ id: "all", label: `t 0–${Math.ceil(last)}`, window: { t0: 0, t1: Math.ceil(last), s1: 4 } });
  return out;
}
const same = (a: AtlasWindow, b: AtlasWindow) => Math.abs(a.t0 - b.t0) < 1e-6 && Math.abs(a.t1 - b.t1) < 1e-6 && Math.abs(a.s1 - b.s1) < 1e-6;

const INSTRUMENTS: readonly { id: string; glyph: string; label: string }[] = [
  { id: "riemann-atlas-domain", glyph: "ζ", label: "Domain coloring" },
  { id: "riemann-atlas-hardy", glyph: "Z", label: "Hardy Z(t)" },
  { id: "riemann-atlas-navigator", glyph: "ρ", label: "Zero navigator" },
  { id: "riemann-atlas-primes", glyph: "π", label: "π(x) · li(x) · R(x)" },
  { id: "riemann-atlas-schoenfeld", glyph: "ψ", label: "Schoenfeld band" },
  { id: "riemann-atlas-spacing", glyph: "δ", label: "Zero spacing" },
  { id: "riemann-atlas-surface", glyph: "|ζ|", label: "Modulus surface" },
];

const LAYERS: readonly { key: keyof AtlasToggles; label: string; swatch: React.CSSProperties }[] = [
  { key: "phase", label: "Phase arg ζ", swatch: { background: `conic-gradient(${wheelStops(12)})` } },
  { key: "contours", label: "Modulus contours", swatch: { background: "repeating-linear-gradient(90deg,rgba(255,255,255,.3) 0 3px,rgba(0,0,0,.4) 3px 6px)" } },
  { key: "strip", label: "Critical strip", swatch: { border: "1px solid rgba(255,255,255,.55)" } },
  { key: "line", label: "Critical line σ = ½", swatch: { background: "linear-gradient(90deg,transparent 42%,var(--color-accent) 42% 58%,transparent 58%)" } },
  { key: "zeros", label: "Computed zeros", swatch: { border: "2px solid #fff", borderRadius: "999px" } },
  { key: "reference", label: "Published reference · 10", swatch: { background: "var(--color-warm)", borderRadius: "999px", transform: "scale(.5)" } },
];

function wheelStops(n: number): string {
  return Array.from({ length: n + 1 }, (_, k) => {
    const slot = phaseSlot(-Math.PI + (2 * Math.PI * k) / n);
    return `rgb(${PHASE_LUT[3 * slot]},${PHASE_LUT[3 * slot + 1]},${PHASE_LUT[3 * slot + 2]})`;
  }).join(",");
}

function Rail({ toggles, onToggle, zeroCount }: { toggles: AtlasToggles; onToggle: (key: keyof AtlasToggles) => void; zeroCount: number | null }) {
  const shade = (v: number) => Math.round(235 * modulusShade(v, false));
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-3 2xl:grid-cols-1">
      <section aria-labelledby="riemann-atlas-layers" className="min-w-0 rounded-xl border border-line bg-bg/55 p-3">
        <h3 id="riemann-atlas-layers" className="mb-1.5 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Layers</h3>
        <ul className="space-y-0.5">
          {LAYERS.map((layer) => (
            <li key={layer.key}>
              <button type="button" role="switch" aria-checked={toggles[layer.key]} onClick={() => onToggle(layer.key)}
                className={cn("focusable flex w-full items-center gap-2.5 rounded-md px-1 py-1 text-left text-meta", toggles[layer.key] ? "text-fg" : "text-muted")}>
                <span aria-hidden className="size-3.5 shrink-0 rounded" style={layer.swatch} />
                <span className="min-w-0 flex-1">{layer.key === "zeros" && zeroCount !== null ? `Computed zeros · ${zeroCount.toLocaleString("en-US")}` : layer.label}</span>
                <span aria-hidden className={cn("relative h-3.5 w-6.5 shrink-0 rounded-full", toggles[layer.key] ? "bg-accent/40" : "bg-line")}>
                  <span className={cn("absolute top-0.5 size-2.5 rounded-full", toggles[layer.key] ? "right-0.5 bg-fg" : "left-0.5 bg-muted")} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="riemann-atlas-encoding" className="min-w-0 rounded-xl border border-line bg-bg/55 p-3">
        <h3 id="riemann-atlas-encoding" className="mb-2 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Encoding</h3>
        <div className="flex items-center gap-3">
          <span aria-hidden className="size-14 shrink-0 rounded-full" style={{ background: `conic-gradient(from 90deg, ${wheelStops(24)})` }} />
          <p className="text-2xs leading-relaxed text-muted">hue = <span className="italic" style={{ fontFamily: MATH_FAMILY }}>arg ζ(s)</span> on a perceptual cyclic map (constant lightness); all hues meet at a zero</p>
        </div>
        <p className="mt-2.5 text-2xs text-muted">brightness = <span className="italic" style={{ fontFamily: MATH_FAMILY }}>log₁₀|ζ(s)|</span> with log₂ contour bands</p>
        <span aria-hidden className="mt-1.5 block h-2.5 rounded-full" style={{ background: `linear-gradient(90deg, rgb(${shade(MODULUS_RANGE[0])},${shade(MODULUS_RANGE[0])},${shade(MODULUS_RANGE[0]) + 8}), rgb(${shade(0)},${shade(0)},${shade(0) + 8}), rgb(${shade(MODULUS_RANGE[1])},${shade(MODULUS_RANGE[1])},${shade(MODULUS_RANGE[1])}))` }} />
        <p className="mt-1 flex justify-between text-2xs text-muted"><span>10⁻³</span><span>1</span><span>10²</span></p>
        <p className="mt-1.5 text-2xs text-muted">hatched ground: not computed here</p>
      </section>
      <nav aria-labelledby="riemann-atlas-outline" className="min-w-0 rounded-xl border border-line bg-bg/55 p-3">
        <h3 id="riemann-atlas-outline" className="mb-1 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Instruments</h3>
        <ul className="space-y-0.5">
          {INSTRUMENTS.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => (globalThis as { document?: Document }).document?.getElementById(item.id)?.scrollIntoView({ behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })} className="focusable flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-meta text-muted hover:bg-accent/5 hover:text-fg">
                <span aria-hidden className="w-6 shrink-0 text-center text-accent" style={{ fontFamily: MATH_FAMILY }}>{item.glyph}</span>{item.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/** The watched computation: what it computes, its stage and progress, cancel; the layers reload when it ends. */
function ComputationMonitor({ lab }: { lab: RiemannLabState }) {
  const watched = lab.watched;
  const run: RunRecord | null = watched?.run ?? null;
  if (!watched || !(lab.computeSubmit.result === watched.runId || (run && isComputationRun(run)))) return null;
  const display = run ? describeRun(run) : null;
  return (
    <section aria-labelledby="riemann-compute-run" className="min-w-0 space-y-1.5 rounded-xl border border-accent/30 bg-accent/5 px-3.5 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id="riemann-compute-run" className="text-sm font-semibold text-fg">{run ? COMPUTATION_TITLE[run.computation ?? "zeta-zeros"] ?? "Computation" : "Computation"}</h3>
        {display ? <StatusChip tone={display.tone} live>{display.label}</StatusChip> : <StatusChip tone="neutral" live>Reading</StatusChip>}
        {run && <span className="text-meta text-muted">{stageText(run)} · {formatProgress(run)}</span>}
        {display?.cancellable && <button type="button" onClick={() => { void lab.cancelRun(watched.runId); }} className={buttonClass("danger", "xs", "ml-auto")}>Request cancellation</button>}
      </div>
      {watched.connection === "lost" && <Notice tone="warning" title="Connection lost">{watched.reason}</Notice>}
      {watched.connection === "missing" && <Notice tone="warning" title="Run not found">{watched.reason}</Notice>}
      {lab.cancelMessage && <Notice tone="info" announce="polite">{lab.cancelMessage}</Notice>}
      {run?.reason && <Notice tone={run.state === "refused" ? "refusal" : "error"} announce="none" title={run.reason.code}>{run.reason.message}</Notice>}
      {run && <details><summary className="focusable cursor-pointer rounded text-meta text-muted">Run identity</summary><FactList className="mt-1.5" rows={[{ label: "Run ID", value: run.runId, mono: true }]} /></details>}
    </section>
  );
}

function CustomRange({ window, onApply }: { window: AtlasWindow; onApply: (w: AtlasWindow) => void }) {
  const [draft, setDraft] = React.useState({ t0: String(window.t0), t1: String(window.t1), s1: String(window.s1) });
  const t0 = Number(draft.t0); const t1 = Number(draft.t1); const s1 = Number(draft.s1);
  const ok = draft.t0.trim() !== "" && draft.t1.trim() !== "" && Number.isFinite(t0) && Number.isFinite(t1) && Number.isFinite(s1) && t0 >= 0 && t1 > t0 && t1 <= 10000 && s1 >= 0.5 && s1 <= 4;
  const field = (key: "t0" | "t1" | "s1", label: string) => (
    <label className="flex flex-col gap-0.5 text-2xs text-muted">{label}
      <input type="number" inputMode="decimal" value={draft[key]} onChange={(event) => { const value = event.currentTarget.value; setDraft((d) => ({ ...d, [key]: value })); }} className="focusable h-7 w-24 rounded-md border border-line bg-bg/70 px-2 font-mono text-meta text-fg" />
    </label>
  );
  return (
    <form className="mx-3.5 mb-2 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (ok) onApply(clampWindow({ t0, t1, s1 })); }}>
      {field("t0", "t from")}{field("t1", "t to")}{field("s1", "σ up to")}
      <button type="submit" disabled={!ok} className={buttonClass("subtle", "xs")}>Apply range</button>
      {!ok && <span className="text-2xs text-warm">0 ≤ t from &lt; t to ≤ 10,000 and ½ ≤ σ ≤ 4</span>}
    </form>
  );
}

export function RiemannOverview({ link, capabilities, lab, go }: {
  link: RiemannLink;
  capabilities: CapabilitiesView;
  lab: RiemannLabState;
  go: (next: Partial<RiemannLink>, mode?: "push" | "replace") => void;
}) {
  /* The computed layer is read (GET) when the Atlas opens, not on every view's mount. */
  const { loadComputed } = lab;
  const computedPhase = lab.computed.phase;
  React.useEffect(() => { if (computedPhase === "idle") void loadComputed(); }, [computedPhase, loadComputed]);
  const atlas = useRiemannAtlas(lab);
  const zeros = atlas.zeros.phase === "ready" ? atlas.zeros.value : null;
  const summary = lab.computed.phase === "ready" ? lab.computed.zeros : null;
  const fallback = defaultAtlasWindow(atlas, zeros);
  const window: AtlasWindow = link.t0 !== null && link.t1 !== null ? clampWindow({ t0: link.t0, t1: link.t1, s1: link.s1 ?? fallback.s1 }) : link.s1 !== null ? { ...fallback, s1: link.s1 } : fallback;
  const setWindow = (next: AtlasWindow) => { const w = clampWindow(next); go({ t0: w.t0, t1: w.t1, s1: w.s1 }, "replace"); };
  const inView = zeros ? zerosInRange(zeros, window.t0, window.t1) : [];
  const selected = zeros ? (link.sel !== null && zeros.zeros.some((z) => z.index === link.sel) ? link.sel : inView[0]?.index ?? zeros.zeros[0]?.index ?? null) : null;
  const select = (index: number) => go({ sel: index }, "replace");
  const [toggles, setToggles] = React.useState<AtlasToggles>(DEFAULT_TOGGLES);
  const [mode, setMode] = React.useState<NavigatorMode>("spacing");
  const [custom, setCustom] = React.useState(false);
  const [surface, setSurface] = React.useState(true);
  const bus = React.useRef(createHoverBus()).current;
  const presets = presetsFor(zeros);
  const preset = custom ? "custom" : presets.find((p) => same(p.window, window))?.id ?? "custom";
  const limits = capabilities.computations;
  const offer = (key: "zetaDomain" | "hardyZ" | "primeCounting") => capabilities.connection === "ready" ? limits[key] : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." };
  const coverage = domainCoverage(atlas.domains, window);
  const hardyCover = hardyCoverage(atlas.hardies, window);
  const z = hardyChips(atlas.hardies, window, atlas.shortfall);
  const checks = zeros ? countCheckLine(zeros) : null;
  const reading = lab.computed.phase === "idle" || lab.computed.phase === "loading";
  /* When /atlas/computed cannot be read, nothing is known about what was computed: say so, never "not computed". */
  const unknown = lab.computed.phase === "unreadable";
  const absent = (what: string, plural = false) => (unknown ? `${what}: not known — the computed layers could not be read` : `${what} ${plural ? "have" : "has"} not been computed on this host`);

  return (
    <div data-riemann-atlas className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[216px_minmax(0,1fr)_368px]">
      <aside aria-label="Atlas layers, encoding and instruments" className="order-3 min-w-0 lg:col-span-2 2xl:order-none 2xl:col-span-1 2xl:sticky 2xl:top-[calc(var(--header-h)_+_1rem)]">
        <Rail toggles={toggles} onToggle={(key) => setToggles((t) => ({ ...t, [key]: !t[key] }))} zeroCount={zeros ? zeros.zeros.length : null} />
      </aside>

      <div className="order-1 min-w-0 space-y-3.5 2xl:order-none">
        <ComputationMonitor lab={lab} />
        {lab.computed.phase === "unreadable" && <Notice tone="warning" title="The computed layers could not be read">{lab.computed.reason}</Notice>}

        <Stage id="riemann-atlas-domain" eyebrow="Domain coloring · rotated strip" title={`ζ(σ + it) over 0 ≤ σ ≤ ${window.s1}, ${window.t0} ≤ t ≤ ${window.t1}`}
          actions={<>
            <Segmented label="Window presets" size="xs" className="max-sm:flex-wrap" value={preset} onChange={(id) => { if (id === "custom") { setCustom(true); return; } setCustom(false); const p = presets.find((x) => x.id === id); if (p) setWindow(p.window); }}
              options={[...presets.map((p) => ({ id: p.id, label: p.label })), { id: "custom", label: "Custom range…" }]} />
            <span className="inline-flex gap-1">
              <button type="button" aria-label="Zoom in" onClick={() => setWindow({ ...window, t0: window.t0 + (window.t1 - window.t0) / 4, t1: window.t1 - (window.t1 - window.t0) / 4 })} className={buttonClass("ghost", "xs")}>＋</button>
              <button type="button" aria-label="Zoom out" onClick={() => setWindow({ ...window, t0: Math.max(0, window.t0 - (window.t1 - window.t0) / 2), t1: window.t1 + (window.t1 - window.t0) / 2 })} className={buttonClass("ghost", "xs")}>－</button>
              <button type="button" onClick={() => { setCustom(false); setWindow(fallback); }} className={buttonClass("ghost", "xs")}>Reset</button>
            </span>
          </>}
          chips={coverage.layer ? <Tag tone="violet" title="Each cell's error statement is the Euler–Maclaurin truncation bound plus an estimated rounding error.">computed here · Euler–Maclaurin</Tag> : undefined}>
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-3.5 pb-1.5 font-mono text-meta text-muted">
            <span className="text-accent">In[1]:=</span>
            <span className="text-sm italic text-fg" style={{ fontFamily: MATH_FAMILY }}>{`DomainPlot[ ζ(σ+it), σ ∈ [0, ${window.s1}], t ∈ [${window.t0}, ${window.t1}] ]`}</span>
            {coverage.layer && <span className="ml-auto text-2xs">{`grid ${coverage.layer.height}×${coverage.layer.width} · ${coverage.rows} rows in view${atlas.layers.domain?.maxError != null ? ` · error ≤ ${sci(atlas.layers.domain.maxError, 1)}` : ""}`}</span>}
          </p>
          {custom && <CustomRange window={window} onApply={(w) => { setWindow(w); setCustom(false); }} />}
          {atlas.domains.length ? (
            <>
              <DomainPlot domains={atlas.domains} window={window} defaultWindow={fallback} zeros={toggles.zeros ? zeros : null} selected={selected} toggles={toggles} bus={bus} onWindow={setWindow} onSelect={select} />
              {(coverage.covered < 0.98 || coverage.rows < 120) && (
                <div className="mx-3.5 mb-3 rounded-lg border border-line/70 bg-bg/40 p-2.5">
                  <p className="mb-1.5 text-meta text-muted">{coverage.covered < 0.98 ? `${Math.round(coverage.covered * 100)}% of this window is computed; the hatched part is not.` : `This window is drawn from ${coverage.rows} computed rows of t; a grid on this window alone resolves it finer.`}</p>
                  <ComputeOffer id="riemann-compute-domain-window" label="Compute this window" kind="zeta-domain" lab={lab} availability={offer("zetaDomain")} built={buildDomainComputation(window, limits.zetaDomain.limits)} />
                </div>
              )}
            </>
          ) : reading || atlas.domain.phase === "loading" ? <div className="px-3.5 pb-3"><LoadingLine>Reading the domain layer.</LoadingLine></div>
            : atlas.domain.phase === "unreadable" ? <div className="px-3.5 pb-3"><Notice tone="warning" title="The domain layer could not be read">{atlas.domain.reason}</Notice></div>
              : (
                <EmptyInstrument title={absent("ζ(σ + it)")}>
                  <p className="text-meta text-muted">The domain colouring is drawn from a verified grid computed here, cell by cell with its error statement. None exists yet for any window.</p>
                  <ComputeOffer id="riemann-compute-domain" label="Compute the domain colouring" kind="zeta-domain" lab={lab} availability={offer("zetaDomain")} built={buildDomainComputation(window, limits.zetaDomain.limits)} />
                </EmptyInstrument>
              )}
        </Stage>

        <Stage id="riemann-atlas-hardy" eyebrow="Hardy function on the critical line" title={<span style={{ fontFamily: MATH_FAMILY }} className="italic">Z(t) = e<sup>iθ(t)</sup> ζ(½ + it) <span className="not-italic" style={{ fontFamily: "inherit" }}>— real; its sign changes are zeros</span></span>}
          chips={hardyCover.layers.length ? <>
            <Tag tone="accent">{`${z.count} sign change${z.count === 1 ? "" : "s"} in view`}</Tag>
            {z.err !== null && <Tag>{`max error est. ${sci(z.err, 1)}${z.err < 1e-6 ? " — below line width" : ""}`}</Tag>}
            {z.shortfall && <Tag tone={z.shortfall.shortfall > 0 ? "warm" : "good"} title="The scan's own comparison with the Riemann–von Mangoldt count over its whole t-range, from its verified report.">
              {z.shortfall.shortfall > 0 ? `scan bracketed ${z.shortfall.found} of ${z.shortfall.expected} predicted by N(T) — ${z.shortfall.shortfall} not bracketed` : `scan bracketed ${z.shortfall.found} = N(T) prediction`}
            </Tag>}
          </> : undefined}>
          {hardyCover.layers.length ? (
            <>
              <HardyPlot hardies={atlas.hardies} window={window} defaultWindow={fallback} zeros={toggles.zeros ? zeros : null} selected={selected} bus={bus} onWindow={setWindow} onSelect={select} />
              {z.shortfall && z.shortfall.shortfall > 0 && <p className="px-3.5 pb-2 text-2xs text-warm">Two zeros closer than the sample spacing make no sign change between samples; such zeros are marked with a warm tick where the zero list has them. The shortfall is reported, never adjusted.</p>}
              {hardyCover.covered < 0.98 && (
                <div className="mx-3.5 mb-3 rounded-lg border border-line/70 bg-bg/40 p-2.5">
                  <p className="mb-1.5 text-meta text-muted">{`Z(t) is computed for ${Math.round(hardyCover.covered * 100)}% of this window.`}</p>
                  <ComputeOffer id="riemann-compute-hardy-window" label="Compute Z(t) for this window" kind="hardy-z" lab={lab} availability={offer("hardyZ")} built={buildHardyComputation(window, limits.hardyZ.limits)} />
                </div>
              )}
            </>
          ) : reading || atlas.hardy.phase === "loading" ? <div className="px-3.5 pb-3"><LoadingLine>Reading the Hardy Z(t) layer.</LoadingLine></div>
            : atlas.hardy.phase === "unreadable" ? <div className="px-3.5 pb-3"><Notice tone="warning" title="The Z(t) layer could not be read">{atlas.hardy.reason}</Notice></div>
              : (
                <EmptyInstrument title={atlas.hardies.length ? "Z(t) has not been computed for this window" : absent("Z(t)")}>
                  <ComputeOffer id="riemann-compute-hardy" label="Compute Z(t) for this window" kind="hardy-z" lab={lab} availability={offer("hardyZ")} built={buildHardyComputation(window, limits.hardyZ.limits)} />
                </EmptyInstrument>
              )}
        </Stage>

        <Stage id="riemann-atlas-navigator" eyebrow="Zero navigator · locally computed run"
          title={zeros ? <>{`${zeros.zeros.length.toLocaleString("en-US")} zeros on `}<span className="italic" style={{ fontFamily: MATH_FAMILY }}>σ = ½</span>{` up to t = ${zeros.zeros[zeros.zeros.length - 1]?.t.toFixed(2)}${zeros.partial ? " (first served; reading the full list)" : ""}, with every count check`}</> : "The computed zeros, with every count check"}
          actions={zeros ? <Segmented label="Navigator plot" size="xs" className="max-sm:flex-wrap" value={mode} onChange={setMode} options={NAVIGATOR_MODES} /> : undefined}>
          {zeros ? (
            <>
              <ZeroNavigator zeros={zeros} window={window} mode={mode} selected={selected} bus={bus} onWindow={setWindow} onSelect={select} />
              {checks && <p className={cn("px-3.5 pb-3 text-meta", checks.agree === checks.total && checks.total ? "text-good" : "text-warm")}>▲ {checks.text}</p>}
            </>
          ) : reading ? <div className="px-3.5 pb-3"><LoadingLine>Reading the zeros computed on this host.</LoadingLine></div>
            : atlas.zeros.phase === "unreadable" ? <div className="px-3.5 pb-3"><Notice tone="warning" title="The zero list could not be read">{atlas.zeros.reason}</Notice></div>
              : (
                <EmptyInstrument title={unknown ? "The zeros computed here: not known — the computed layers could not be read" : "No zeros have been computed on this host"}>
                  <p className="text-meta text-muted">The navigator, the spacing statistics and the zero markers draw the list a zero computation here finds. Choose a count in the inspector, or compute the first thousand now.</p>
                  <ComputeOffer id="riemann-compute-zero-list" label="Compute 1,000 zeros" kind="zeta-zeros" lab={lab} built={buildZeroComputation("1000")}
                    availability={capabilities.connection === "ready" ? capabilities.computations.zetaZeros : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." }} />
                </EmptyInstrument>
              )}
        </Stage>

        <div className="grid min-w-0 gap-3.5 xl:grid-cols-2 2xl:grid-cols-3">
          <Stage id="riemann-atlas-primes" eyebrow="Prime counting" title={<span className="italic" style={{ fontFamily: MATH_FAMILY }}>π(x) − li(x) and π(x) − R(x)</span>}>
            {atlas.primes.phase === "ready" ? <PrimeResidual layer={atlas.primes.value} /> : <PrimeEmpty atlas={atlas} reading={reading} lab={lab} capabilities={capabilities} title={absent("π(x) and ψ(x)", true)} />}
          </Stage>
          <Stage id="riemann-atlas-schoenfeld" eyebrow="Explicit bound · checked run" title={<span className="italic" style={{ fontFamily: MATH_FAMILY }}>ψ(x) inside the Schoenfeld band</span>}>
            {atlas.primes.phase === "ready" ? <SchoenfeldBand layer={atlas.primes.value} arith={atlas.arith.phase === "ready" ? atlas.arith.value : null} /> : <PrimeEmpty atlas={atlas} reading={reading} lab={lab} capabilities={capabilities} title={absent("π(x) and ψ(x)", true)} quiet />}
          </Stage>
          <Stage id="riemann-atlas-spacing" eyebrow="Spacing statistics" title="Normalized gaps between computed zeros" className="xl:col-span-2 2xl:col-span-1">
            {zeros && zeros.zeros.length > 2 ? <SpacingHistogram zeros={zeros} /> : <EmptyInstrument title="Needs a computed zero list"><p className="text-meta text-muted">The gaps are taken between consecutive zeros computed here; compute zeros from the navigator or the inspector.</p></EmptyInstrument>}
          </Stage>
        </div>

        <Stage id="riemann-atlas-surface" eyebrow="Modulus surface · 3-D view of the window"
          title={<><span className="italic" style={{ fontFamily: MATH_FAMILY }}>−log₁₀|ζ(σ+it)|</span> over the window — troughs of |ζ| rise as peaks; the computed zeros (○) sit on σ = ½</>}
          actions={coverage.layer ? <button type="button" aria-pressed={surface} onClick={() => setSurface((v) => !v)} className={buttonClass("ghost", "xs")}>{surface ? "Hide surface" : "Draw surface"}</button> : undefined}
          chips={coverage.layer ? <Tag tone="violet">same grid as the domain view</Tag> : undefined}>
          {!coverage.layer ? <EmptyInstrument title="Drawn only from a computed domain grid"><p className="text-meta text-muted">The surface uses the domain colouring&apos;s own verified grid for this window; compute the domain colouring first.</p></EmptyInstrument>
            : surface ? <ModulusSurface domains={atlas.domains} window={window} zeros={toggles.zeros ? zeros : null} /> : <p className="px-3.5 pb-3 text-meta text-muted">Surface hidden.</p>}
        </Stage>
      </div>

      <div className="order-2 min-w-0 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)] 2xl:order-none">
        <ZeroInspector zeros={zeros} unreadable={atlas.zeros.phase === "unreadable" ? atlas.zeros.reason : null} summary={summary} selected={selected} hardies={atlas.hardies} capabilities={capabilities} lab={lab} onSelect={select} />
      </div>
    </div>
  );
}

function PrimeEmpty({ atlas, reading, lab, capabilities, title, quiet = false }: { atlas: AtlasData; reading: boolean; lab: RiemannLabState; capabilities: CapabilitiesView; title: string; quiet?: boolean }) {
  if (reading || atlas.primes.phase === "loading") return <div className="px-3.5 pb-3"><LoadingLine>Reading the prime-counting layer.</LoadingLine></div>;
  if (atlas.primes.phase === "unreadable") return <div className="px-3.5 pb-3"><Notice tone="warning" title="The prime-counting layer could not be read">{atlas.primes.reason}</Notice></div>;
  return (
    <EmptyInstrument title={title}>
      {quiet ? <p className="text-meta text-muted">The band is drawn from the same prime-counting computation as π − li.</p> : (
        <ComputeOffer id="riemann-compute-primes" label="Compute π(x), ψ(x) to 10⁷" kind="prime-counting" lab={lab}
          availability={capabilities.connection === "ready" ? capabilities.computations.primeCounting : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." }}
          built={buildPrimeComputation(capabilities.computations.primeCounting.limits)} />
      )}
    </EmptyInstrument>
  );
}
