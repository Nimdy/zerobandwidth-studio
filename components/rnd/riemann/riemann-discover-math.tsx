"use client";
import * as React from "react";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { ComputeOffer, Tag } from "@/components/rnd/riemann/riemann-atlas";
import { PrimeResidual, SchoenfeldBand, SpacingHistogram } from "@/components/rnd/riemann/riemann-atlas-arith";
import { useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import type { AtlasData } from "@/components/rnd/riemann/use-riemann-atlas";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import {
  Choice, Deeper, Fact, Formula, MathText, Meaning, NothingYet, Plot, SketchNote, Step, StopSlider, fmt, type Go,
} from "@/components/rnd/riemann/riemann-discover-kit";
import {
  PRIME_SKETCH_DEFAULT, PRIME_SKETCH_STOPS, hardySketch, percentError, primeReadings, primeSketch, zeroReading, zetaSumSketch,
} from "@/lib/riemann/ui/discover";
import { buildDomainComputation, buildPrimeComputation, buildZeroComputation, zeroAgreement } from "@/lib/riemann/ui/atlas";
import { domainImage, type DomainLayer, type ZeroList } from "@/lib/riemann/ui/atlas-layers";
import { primesUpTo } from "@/lib/riemann/research/arith/psi";
import { PRIME_COUNTS, ZETA_ZERO_ORDINATES } from "@/lib/riemann/sources/reference-data";
import type { CapabilitiesView } from "@/lib/riemann/ui/view-model";

/**
 * DISCOVER: THE FOUR MATHEMATICAL QUESTIONS (primes, ζ, its zeros, predicting primes). Each live sketch runs the Lab's
 * own operators in the browser over a small range; each "Run it on this machine" is the Atlas's own governed
 * computation (ComputeOffer: the exact request shown, sent once under its key, monitored in place); each measured
 * result is read from the Atlas's verified layers, the same ones the Advanced Atlas draws.
 */

export interface MathGuideProps {
  readonly lab: RiemannLabState;
  readonly capabilities: CapabilitiesView;
  readonly atlas: AtlasData;
  readonly go: Go;
}

const PRIME_RUN_TOPS = ["100000", "1000000", "10000000", "100000000", "1000000000"] as const;

/** The prime-counting run's sizes this host allows, by its stated limits. */
function primeTops(capabilities: CapabilitiesView): string[] {
  const limits = capabilities.computations.primeCounting.limits;
  if (!limits) return ["10000000"];
  return PRIME_RUN_TOPS.filter((top) => BigInt(top) >= BigInt(limits.minXMax) && BigInt(top) <= BigInt(limits.maxXMax));
}

function powerWords(top: string): string {
  return Number(top).toLocaleString("en-US");
}

/**
 * Nothing measured for this question: said only when the computed layers were READ and hold nothing. An unreadable
 * route is said as unreadable, and a read in progress as reading, so "nothing yet" is never a guess.
 */
function Unmeasured({ lab, children }: { lab: RiemannLabState; children: React.ReactNode }) {
  const computed = lab.computed;
  if (computed.phase === "unreadable") return <Notice tone="warning" title="The recorded results could not be read">{computed.reason}</Notice>;
  if (computed.phase === "loading" || computed.phase === "idle") return <LoadingLine>Reading what this installation has computed.</LoadingLine>;
  return <NothingYet>{children}</NothingYet>;
}

function evidenceFor(go: Go, runId: string) {
  return () => go({ view: "evidence", evidence: "execution", run: runId });
}

/** The prime-counting run offer shared by the primes and predictions guides. */
function PrimeRun({ id, lab, capabilities, top, onTop }: { id: string; lab: RiemannLabState; capabilities: CapabilitiesView; top: string; onTop: (top: string) => void }) {
  const tops = primeTops(capabilities);
  const chosen = tops.includes(top) ? top : tops[tops.length > 2 ? 2 : tops.length - 1] ?? "10000000";
  const built = buildPrimeComputation(capabilities.computations.primeCounting.limits, chosen);
  return (
    <div className="space-y-3">
      <Choice label="Count every prime up to" value={chosen} options={tops.map((value) => ({ id: value, label: powerWords(value) }))} onChange={onTop} />
      <ComputeOffer id={id} label="Run it on this machine" built={built} availability={capabilities.computations.primeCounting} lab={lab} kind="prime-counting"
        plain={<>Counts every prime up to {powerWords(chosen)} exactly, records the count at 400 points along the way and compares three prediction formulas with it. It runs on this machine&apos;s CPU and its result is kept with its evidence.</>} />
    </div>
  );
}

// ── 1. Prime numbers ─────────────────────────────────────────────────────────────────────────────────────────────

export function PrimesGuide({ lab, capabilities, atlas, go }: MathGuideProps) {
  const [limit, setLimit] = React.useState(PRIME_SKETCH_DEFAULT);
  const [top, setTop] = React.useState("10000000");
  const sketch = React.useMemo(() => primeSketch(limit), [limit]);
  const primes = atlas.primes;
  const summary = atlas.layers.primeCounting;
  return (
    <>
      <Step n={1} title="Try it" hint="Move the slider: your browser sieves out the primes and counts them.">
        <StopSlider id="discover-primes-limit" label="Look at numbers up to" stops={PRIME_SKETCH_STOPS} value={limit} onChange={setLimit} format={(v) => fmt(v)} />
        <ol aria-label="The first primes" className="flex min-w-0 flex-wrap gap-1 font-mono text-2xs">
          {sketch.first.slice(0, 30).map((p) => <li key={p} className="rounded border border-accent/30 bg-accent/5 px-1.5 py-0.5 text-fg/90">{p}</li>)}
          <li className="px-1 py-0.5 text-muted">…</li>
        </ol>
        <Plot label={`The number of primes up to x, for x up to ${fmt(sketch.limit)}, as a staircase, with the guess x divided by ln x as a dashed curve.`}
          series={[{ label: "π(x): primes up to x (counted)", points: sketch.staircase, tone: "accent", step: true }, { label: "x / ln x: the simplest guess", points: sketch.guess, tone: "warm", dashed: true }]}
          x={{ min: 2, max: sketch.limit, title: "x" }} y={{ min: 0, max: Math.max(4, sketch.count * 1.08), title: "how many primes" }} />
        <Fact>
          Up to <b>{fmt(sketch.limit)}</b> there are <b>{fmt(sketch.count)}</b> primes: about one in every <b>{fmt(sketch.limit / Math.max(1, sketch.count), 1)}</b> numbers.
          {sketch.largestGap && <> The longest stretch without a prime is <b>{fmt(sketch.largestGap.gap)}</b> numbers, right after {fmt(sketch.largestGap.after)}.</>}
          {sketch.meanGap !== null && <> On average neighbouring primes are <b>{fmt(sketch.meanGap, 1)}</b> apart, and that average keeps growing like ln x (here ln {fmt(sketch.limit)} ≈ {fmt(sketch.logLimit, 1)}).</>}
        </Fact>
        <SketchNote />
      </Step>
      <Step n={2} title="Run it on this machine" hint="Your browser stops at a million. The Lab's CPU worker counts much further, exactly, and records the result.">
        <PrimeRun id="discover-primes-run" lab={lab} capabilities={capabilities} top={top} onTop={setTop} />
      </Step>
      <Step n={3} title="What was measured here">
        {primes.phase === "ready" ? (() => {
          const rows = primeReadings(primes.value);
          return (
            <>
              <div className="max-w-full overflow-x-auto">
                <table className="w-full min-w-[22rem] text-meta tabular-nums">
                  <caption className="sr-only">Primes counted on this machine near each power of ten</caption>
                  <thead><tr className="text-2xs text-muted"><th scope="col" className="py-1 pr-2 text-left font-medium">Up to x</th><th scope="col" className="py-1 text-right font-medium">Primes (measured)</th><th scope="col" className="py-1 text-right font-medium">One in every</th><th scope="col" className="py-1 pl-3 text-left font-medium">Published count</th></tr></thead>
                  <tbody>{rows.map((row) => (
                    <tr key={row.x} className="border-t border-line/60">
                      <td className="py-1 pr-2">{fmt(row.x)}</td><td className="py-1 text-right font-semibold text-fg">{fmt(row.pi)}</td><td className="py-1 text-right">{fmt(row.oneIn, 1)}</td>
                      <td className="py-1 pl-3">{row.published ? <span className={row.published.agrees ? "text-good" : "text-danger"}>{row.published.agrees ? "✓ same" : `✗ published ${row.published.count}`}</span> : <span className="text-muted">—</span>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <p className="text-2xs text-muted">Published counts: {PRIME_COUNTS.provenance[0].label} ({PRIME_COUNTS.provenance[0].terms}). They are compared only where the run recorded exactly x = 10ⁿ.</p>
            </>
          );
        })() : primes.phase === "loading" ? <LoadingLine>Reading the recorded prime counts.</LoadingLine>
          : primes.phase === "unreadable" ? <Notice tone="warning" title="The recorded counts could not be read">{primes.reason}</Notice>
            : <Unmeasured lab={lab}>Nothing has been counted on this installation yet. Press <b className="text-fg">Run it on this machine</b> above; the table appears here when the run finishes.</Unmeasured>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["Primes thin out, but slowly and steadily: near x roughly one number in ln x is prime.", "A count made here is exact, and where a published count exists it is compared digit for digit."]}
          not={["No finite count says anything certain about numbers beyond the range counted.", "A pattern that holds up to a billion is evidence, not a proof that it always holds."]} />
        <Deeper links={[
          { label: "Open the prime instruments in the Atlas", onClick: () => go({ view: "overview" }), primary: true },
          ...(summary ? [{ label: "Evidence for this run", onClick: evidenceFor(go, summary.runId) }] : []),
          { label: "Next: the zeta function", onClick: () => go({ guide: "zeta" }, "replace") },
        ]} />
      </Step>
    </>
  );
}

// ── 2. The zeta function ─────────────────────────────────────────────────────────────────────────────────────────

const S_STOPS = Array.from({ length: 61 }, (_, i) => Number((1 + i * 0.05).toFixed(2)));

/** How many decimal places two values share (0 when they differ in the first). */
function agreeingDigits(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return diff === 0 ? 12 : Math.max(0, Math.min(12, Math.floor(-Math.log10(diff))));
}

/** The Euler product over the primes up to `top`, for real s > 1: the same value as the sum, built from primes alone. */
function eulerProduct(s: number, top: number): number {
  let product = 1;
  for (const p of primesUpTo(top)) product *= 1 / (1 - Math.pow(p, -s));
  return product;
}

export function ZetaGuide({ lab, capabilities, atlas, go }: MathGuideProps) {
  const [s, setS] = React.useState(2);
  const sketch = React.useMemo(() => zetaSumSketch(s, 60), [s]);
  const product = React.useMemo(() => (s > 1 ? eulerProduct(s, 1000) : null), [s]);
  const last = sketch.sums[sketch.sums.length - 1];
  const yTop = Math.max(sketch.limit ?? last, last) * 1.1;
  const built = buildDomainComputation({ t0: 0, t1: 100, s1: 4 }, capabilities.computations.zetaDomain.limits);
  const domain = atlas.domain;
  const summary = atlas.layers.domain;
  return (
    <>
      <Step n={1} title="Try it" hint="Choose s and watch the sum 1 + 1/2ˢ + 1/3ˢ + … build up, term by term.">
        <StopSlider id="discover-zeta-s" label="s =" stops={S_STOPS} value={s} onChange={setS} format={(v) => v.toFixed(2)} />
        <Plot label={`Partial sums of 1 over n to the power ${s.toFixed(2)}, for n from 1 to 60${sketch.limit !== null ? `, approaching ζ(${s.toFixed(2)}) = ${sketch.limit.toFixed(6)}` : ", growing without limit"}.`}
          series={[{ label: "the sum so far", points: sketch.sums.map((v, i) => [i + 1, v] as const), tone: "accent", step: true },
            ...(sketch.limit !== null ? [{ label: `ζ(${s.toFixed(2)}), where the sum is heading`, points: [[1, sketch.limit], [60, sketch.limit]] as const, tone: "warm" as const, dashed: true }] : [])]}
          x={{ min: 1, max: 60, title: "number of terms added" }} y={{ min: 0, max: yTop, title: "sum" }} />
        <Fact>
          {sketch.limit !== null
            ? <>After 60 terms the sum is <b>{last.toFixed(6)}</b>; the full infinite sum is <MathText>ζ</MathText>({s.toFixed(2)}) = <b>{sketch.limit.toFixed(9)}</b>.{Math.abs(s - 2) < 1e-9 && <> That is <MathText>π²/6</MathText> = {(Math.PI * Math.PI / 6).toFixed(9)}, Euler&apos;s famous discovery.</>} The closer s gets to 1, the slower the sum settles.</>
            : <>At s = 1 the sum is the harmonic series: after 60 terms it is <b>{last.toFixed(4)}</b> and it never stops growing, so <MathText>ζ</MathText>(1) has no finite value.</>}
        </Fact>
        {product !== null && sketch.limit !== null && (
          <Fact>
            Now multiply one factor 1/(1 − p<sup>−s</sup>) for every <em>prime</em> p up to 1,000: <b>{product.toFixed(9)}</b>{agreeingDigits(product, sketch.limit) > 0 ? <>, matching <MathText>ζ</MathText>({s.toFixed(2)}) to <b>{agreeingDigits(product, sketch.limit)}</b> decimal places</> : null}, built from primes alone; with more primes it gets closer still. That identity, Euler&apos;s product, is why <MathText>ζ</MathText> knows where the primes are.
          </Fact>
        )}
        <SketchNote />
        <Formula>
          <p><MathText>ζ(s) = 1 + 2<sup>−s</sup> + 3<sup>−s</sup> + … = ∏<sub>p prime</sub> 1/(1 − p<sup>−s</sup>)</MathText>, for real part of s greater than 1.</p>
          <p>Riemann extended <MathText>ζ</MathText> to every complex number s ≠ 1. The extension is what the next step pictures: each point σ + it of the plane gets the value <MathText>ζ(σ + it)</MathText>.</p>
          <p>The values here are computed by the Lab&apos;s Euler–Maclaurin evaluator, the same one its governed runs use.</p>
        </Formula>
      </Step>
      <Step n={2} title="Run it on this machine" hint="See ζ across the complex plane: a colour for every point, from real part 0 to 4 and height 0 to 100.">
        <ComputeOffer id="discover-zeta-run" label="Run it on this machine" built={built} availability={capabilities.computations.zetaDomain} lab={lab} kind="zeta-domain"
          plain={<>Evaluates <MathText>ζ</MathText> on a grid of points with real part 0 to 4 and height 0 to 100, each value with its own error statement, and keeps the picture with its evidence.</>} />
      </Step>
      <Step n={3} title="What was measured here">
        {domain.phase === "ready" ? (
          <>
            <DomainPicture layer={domain.value} zeros={atlas.zeros.phase === "ready" ? atlas.zeros.value : null} />
            <Fact>Colour is the direction of the value <MathText>ζ(σ + it)</MathText>; brightness its size. Where every colour meets at a dark point, <MathText>ζ</MathText> is zero. The dashed line is real part ½, the critical line.</Fact>
          </>
        ) : domain.phase === "loading" ? <LoadingLine>Reading the recorded picture.</LoadingLine>
          : domain.phase === "unreadable" ? <Notice tone="warning" title="The recorded picture could not be read">{domain.reason}</Notice>
            : <Unmeasured lab={lab}>No picture of <MathText>ζ</MathText> has been computed on this installation yet. Press <b className="text-fg">Run it on this machine</b> above.</Unmeasured>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["The sum and the prime product give the same number: ζ encodes the primes.", "The computed picture shows ζ's values on a grid, each with a stated error bound."]}
          not={["A picture over a finite grid cannot show where every zero lies.", "Colours between grid points are drawn, not computed."]} />
        <Deeper links={[
          { label: "Explore ζ in the Atlas", onClick: () => go({ view: "overview" }), primary: true },
          ...(summary ? [{ label: "Evidence for this picture", onClick: evidenceFor(go, summary.runId) }] : []),
          { label: "Next: its zeros", onClick: () => go({ guide: "zeros" }, "replace") },
        ]} />
      </Step>
    </>
  );
}

/** A computed domain layer drawn as an image: height t across, real part σ upward, the critical line dashed. */
function DomainPicture({ layer, zeros }: { layer: DomainLayer; zeros: ZeroList | null }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const height = 200;
  React.useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext?.("2d");
    if (!el || !ctx) return;
    const ratio = globalThis.devicePixelRatio || 1;
    el.width = Math.round(width * ratio); el.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const image = domainImage(layer);
    const off = globalThis.document?.createElement("canvas");
    const octx = off?.getContext("2d");
    if (!off || !octx) return;
    off.width = image.width; off.height = image.height;
    octx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, width, height);
    const [s0, s1] = layer.sigma; const [t0, t1] = layer.t;
    const yOf = (sigma: number) => height - ((sigma - s0) / (s1 - s0)) * height;
    const xOf = (t: number) => ((t - t0) / (t1 - t0)) * width;
    if (0.5 >= s0 && 0.5 <= s1) {
      ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(0, yOf(0.5)); ctx.lineTo(width, yOf(0.5)); ctx.stroke(); ctx.setLineDash([]);
    }
    if (zeros) {
      ctx.fillStyle = "rgb(44,239,199)";
      for (const zero of zeros.zeros) if (zero.t >= t0 && zero.t <= t1) { ctx.beginPath(); ctx.arc(xOf(zero.t), yOf(0.5), 2.5, 0, Math.PI * 2); ctx.fill(); }
    }
  }, [layer, zeros, width]);
  return (
    <div ref={ref} className="min-w-0 overflow-hidden rounded-lg border border-line">
      <canvas ref={canvas} role="img" style={{ width, height }} className="block"
        aria-label={`The values of zeta over real part ${layer.sigma[0]} to ${layer.sigma[1]} and height ${layer.t[0]} to ${layer.t[1]}, coloured by direction; the critical line is dashed${zeros ? " and computed zeros are marked on it" : ""}.`} />
      <p className="flex justify-between px-2 py-1 text-2xs text-muted"><span>height t = {layer.t[0]}</span><span>real part σ from {layer.sigma[0]} (bottom) to {layer.sigma[1]} (top)</span><span>t = {layer.t[1]}</span></p>
    </div>
  );
}

// ── 3. Its zeros ─────────────────────────────────────────────────────────────────────────────────────────────────

const HEIGHT_STOPS = [20, 30, 40, 50, 60, 70, 80, 100, 120];
const ZERO_COUNTS = ["100", "1000", "10000"] as const;

export function ZerosGuide({ lab, capabilities, atlas, go }: MathGuideProps) {
  const [t1, setT1] = React.useState(50);
  const [count, setCount] = React.useState<string>("100");
  const sketch = React.useMemo(() => hardySketch(t1), [t1]);
  const amplitude = Math.max(2, ...sketch.samples.map(([, z]) => Math.abs(z))) * 1.05;
  const computedZeros = lab.computed.phase === "ready" ? lab.computed.zeros : null;
  const zeros = atlas.zeros;
  const published = ZETA_ZERO_ORDINATES.values.filter((row) => Number(row.ordinate) <= sketch.t1).length;
  return (
    <>
      <Step n={1} title="Try it" hint="On the critical line, ζ can be written as a real wave, Hardy's Z(t). Every time the wave crosses zero, ζ has a zero there.">
        <StopSlider id="discover-zeros-height" label="Look up to height t =" stops={HEIGHT_STOPS} value={t1} onChange={setT1} format={(v) => String(v)} />
        <Plot label={`Hardy's Z of t for t up to ${sketch.t1}: ${sketch.crossings.length} crossings of zero are marked.`}
          series={[{ label: "Z(t)", points: sketch.samples, tone: "accent" }]} zeroLine dots={sketch.crossings}
          x={{ min: 0, max: sketch.t1, title: "height t along the line real part ½" }} y={{ min: -amplitude, max: amplitude, title: "Z(t)" }} />
        <Fact>
          Your browser found <b>{sketch.crossings.length}</b> places below height <b>{sketch.t1}</b> where the wave crosses zero, so at least that many zeros of <MathText>ζ</MathText> sit exactly on the line real part ½.
          Riemann&apos;s counting formula says about <b>{fmt(sketch.expected, 1)}</b> zeros lie below that height anywhere in the strip.
          {sketch.crossings.length > 0 && <> The first is at t ≈ <b>{sketch.crossings[0].toFixed(3)}</b>; the published value is {ZETA_ZERO_ORDINATES.values[0].ordinate}.</>}
        </Fact>
        <SketchNote />
        <Formula>
          <p><MathText>Z(t) = e<sup>iθ(t)</sup> ζ(½ + it)</MathText> is real for real t, and |Z(t)| = |ζ(½ + it)|, so a sign change of Z is a zero of ζ on the critical line.</p>
          <p>The zero count up to height T is <MathText>N(T) = θ(T)/π + 1 + S(T)</MathText>, where S(T) is small. If the sign changes found on the line account for every zero N(T) counts, then no zero up to T lies off the line.</p>
          <p>{published} of the first ten published zeros (LMFDB) lie below t = {sketch.t1}.</p>
        </Formula>
      </Step>
      <Step n={2} title="Run it on this machine" hint="A careful search: each zero located with a stated precision, and checked against the count so none is missed.">
        <Choice label="Find the first" value={count} options={ZERO_COUNTS.map((value) => ({ id: value, label: `${fmt(Number(value))} zeros` }))} onChange={setCount} />
        <ComputeOffer id="discover-zeros-run" label="Run it on this machine" built={buildZeroComputation(count)} availability={capabilities.computations.zetaZeros} lab={lab} kind="zeta-zeros"
          plain={<>Finds the first {fmt(Number(count))} zeros on the line real part ½, each with its uncertainty, and checks them against the counting formula N(T) at several heights.</>} />
      </Step>
      <Step n={3} title="What was measured here">
        {zeros.phase === "ready" ? (() => {
          const reading = zeroReading(zeros.value);
          const agreement = computedZeros ? zeroAgreement(computedZeros).slice(0, 6) : [];
          return (
            <>
              <Fact>
                This machine located <b>{fmt(computedZeros?.count ?? reading.count)}</b> zeros on the critical line{reading.highest !== null && <>, up to height <b>{fmt(reading.highest, 2)}</b></>}.
                {reading.checks > 0 && <> At <b>{reading.checksAgree}</b> of <b>{reading.checks}</b> checked heights the zeros found account for every zero the counting formula expects.</>}
              </Fact>
              {agreement.length > 0 && (
                <div className="max-w-full overflow-x-auto">
                  <table className="w-full min-w-[22rem] text-meta tabular-nums">
                    <caption className="sr-only">The first zeros computed here beside the published values</caption>
                    <thead><tr className="text-2xs text-muted"><th scope="col" className="py-1 pr-2 text-left font-medium">Zero</th><th scope="col" className="py-1 text-right font-medium">Computed here</th><th scope="col" className="py-1 text-right font-medium">Published (LMFDB)</th><th scope="col" className="py-1 pl-3 text-left font-medium">Agree?</th></tr></thead>
                    <tbody>{agreement.map((row) => (
                      <tr key={row.index} className="border-t border-line/60"><td className="py-1 pr-2">ρ{row.index}</td><td className="py-1 text-right font-mono">½ + {row.computed}i</td><td className="py-1 text-right font-mono">{row.published}</td>
                        <td className="py-1 pl-3">{row.agrees === null ? <span className="text-muted">no uncertainty recorded</span> : row.agrees ? <span className="text-good">✓ within its error</span> : <span className="text-danger">✗ differs by {row.difference}</span>}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {zeros.value.zeros.length >= 50 && (
                <div className="min-w-0 rounded-lg border border-line/70">
                  <p className="px-3.5 pt-2.5 text-meta text-fg/85">How far apart neighbouring zeros are: the bars are measured here; the curve is the spacing physicists found in random matrices (a reference, not a test).</p>
                  <SpacingHistogram zeros={zeros.value} />
                </div>
              )}
            </>
          );
        })() : zeros.phase === "loading" ? <LoadingLine>Reading the recorded zeros.</LoadingLine>
          : zeros.phase === "unreadable" ? <Notice tone="warning" title="The recorded zeros could not be read">{zeros.reason}</Notice>
            : <Unmeasured lab={lab}>No zeros have been computed on this installation yet. Press <b className="text-fg">Run it on this machine</b> above.</Unmeasured>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["Every zero found lies on the critical line, located to its stated precision.", "Where the count check agrees, no zero up to that height was missed, so in that finite range every zero is on the line (at the precision stated)."]}
          not={["There are infinitely many zeros; checking finitely many cannot prove the Riemann Hypothesis.", "Agreement with published values confirms the computation, not the hypothesis."]} />
        <Deeper links={[
          { label: "Navigate the zeros in the Atlas", onClick: () => go({ view: "overview" }), primary: true },
          ...(computedZeros ? [{ label: "Evidence for this run", onClick: evidenceFor(go, computedZeros.runId) }] : []),
          { label: "What is proved about RH?", onClick: () => go({ guide: "claims" }, "replace") },
        ]} />
      </Step>
    </>
  );
}

// ── 4. Predicting primes ─────────────────────────────────────────────────────────────────────────────────────────

export function PredictionsGuide({ lab, capabilities, atlas, go }: MathGuideProps) {
  const [limit, setLimit] = React.useState(1_000_000);
  const [top, setTop] = React.useState("10000000");
  const sketch = React.useMemo(() => primeSketch(limit), [limit]);
  const errors = sketch.staircase.filter(([x, pi]) => x >= 10 && pi > 0).map(([x, pi]) => [x, (100 * (x / Math.log(x) - pi)) / pi] as const);
  const lowest = Math.min(-1, ...errors.map(([, e]) => e));
  const primes = atlas.primes;
  const summary = atlas.layers.primeCounting;
  const lastError = errors.length ? errors[errors.length - 1][1] : null;
  return (
    <>
      <Step n={1} title="Try it" hint="The simplest guess for the number of primes up to x is x / ln x. How wrong is it?">
        <StopSlider id="discover-predictions-limit" label="Check up to" stops={PRIME_SKETCH_STOPS.filter((v) => v >= 1000)} value={limit} onChange={setLimit} format={(v) => fmt(v)} />
        <Plot label={`How far the guess x over ln x is from the true number of primes, in percent, for x up to ${fmt(sketch.limit)}.`}
          series={[{ label: "error of x / ln x (percent)", points: errors, tone: "warm" }]} zeroLine
          x={{ min: 10, max: sketch.limit, log: true, title: "x (each step is ten times larger)" }} y={{ min: lowest * 1.1, max: Math.max(1, -lowest * 0.1), title: "error %" }} />
        <Fact>
          {lastError !== null && <>At {fmt(sketch.limit)} the guess <MathText>x / ln x</MathText> is <b>{Math.abs(lastError).toFixed(1)} %</b> too low. The error shrinks as x grows, but slowly. </>}
          Gauss&apos;s better guess, the logarithmic integral <MathText>li(x)</MathText>, and Riemann&apos;s refinement <MathText>R(x)</MathText>, which uses <MathText>ζ</MathText>, do far better: the run below measures them.
        </Fact>
        <SketchNote />
        <Formula>
          <p><MathText>li(x) = ∫<sub>0</sub><sup>x</sup> dt / ln t</MathText> (principal value). <MathText>R(x) = Σ<sub>n≥1</sub> μ(n)/n · li(x<sup>1/n</sup>)</MathText>.</p>
          <p>The Riemann Hypothesis is equivalent to <MathText>π(x) − li(x)</MathText> growing no faster than a constant times <MathText>√x · ln x</MathText> (von Koch, 1901). Schoenfeld made one form of this exact: if RH holds, <MathText>|ψ(x) − x| &lt; √x · ln²x / (8π)</MathText> for every x ≥ 73.2, where ψ adds ln p for every prime power pᵏ ≤ x.</p>
        </Formula>
      </Step>
      <Step n={2} title="Run it on this machine" hint="The same exact count as the prime question, with li(x), R(x) and Schoenfeld's band evaluated beside it.">
        <PrimeRun id="discover-predictions-run" lab={lab} capabilities={capabilities} top={top} onTop={setTop} />
      </Step>
      <Step n={3} title="What was measured here">
        {primes.phase === "ready" ? (() => {
          const rows = primeReadings(primes.value);
          return (
            <>
              <div className="max-w-full overflow-x-auto">
                <table className="w-full min-w-[26rem] text-meta tabular-nums">
                  <caption className="sr-only">Each prediction&apos;s error against the primes counted on this machine</caption>
                  <thead><tr className="text-2xs text-muted"><th scope="col" className="py-1 pr-2 text-left font-medium">Up to x</th><th scope="col" className="py-1 text-right font-medium">Actual primes</th><th scope="col" className="py-1 text-right font-medium">x / ln x</th><th scope="col" className="py-1 text-right font-medium">li(x)</th><th scope="col" className="py-1 text-right font-medium">R(x)</th></tr></thead>
                  <tbody>{rows.map((row) => (
                    <tr key={row.x} className="border-t border-line/60"><td className="py-1 pr-2">{fmt(row.x)}</td><td className="py-1 text-right font-semibold text-fg">{fmt(row.pi)}</td>
                      <td className="py-1 text-right text-warm">{percentError(row.guess, row.pi)}</td><td className="py-1 text-right text-accent">{percentError(row.li, row.pi)}</td><td className="py-1 text-right text-good">{percentError(row.r, row.pi)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              <div className="min-w-0 rounded-lg border border-line/70">
                <p className="px-3.5 pt-2.5 text-meta text-fg/85">The remaining error of the two good predictions, in primes (not percent): <MathText>π − li</MathText> and <MathText>π − R</MathText>.</p>
                <PrimeResidual layer={primes.value} />
              </div>
              <div className="min-w-0 rounded-lg border border-line/70">
                <p className="px-3.5 pt-2.5 text-meta text-fg/85">The band the Riemann Hypothesis predicts for ψ(x): if RH is true, ψ(x) − x must stay inside it for every x ≥ 73.2. <Tag tone="violet">consequence of RH</Tag></p>
                <SchoenfeldBand layer={primes.value} arith={atlas.arith.phase === "ready" ? atlas.arith.value : null} />
              </div>
            </>
          );
        })() : primes.phase === "loading" ? <LoadingLine>Reading the recorded counts.</LoadingLine>
          : primes.phase === "unreadable" ? <Notice tone="warning" title="The recorded counts could not be read">{primes.reason}</Notice>
            : <Unmeasured lab={lab}>Nothing has been counted on this installation yet. Press <b className="text-fg">Run it on this machine</b> above.</Unmeasured>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["li(x) and R(x) predict the number of primes far better than x / ln x, and their relative error keeps shrinking.", "Inside the range computed, ψ(x) stays within the band the Riemann Hypothesis requires."]}
          not={["Staying inside the band up to some x is consistent with RH, never a proof of it: the band must hold for every x.", "A single point outside the band, certified, would disprove RH; none being found here is not evidence for points beyond the range."]} />
        <Deeper links={[
          { label: "Open π, li and the Schoenfeld band in the Atlas", onClick: () => go({ view: "overview" }), primary: true },
          ...(summary ? [{ label: "Evidence for this run", onClick: evidenceFor(go, summary.runId) }] : []),
          { label: "Test the band yourself", onClick: () => go({ guide: "design" }, "replace") },
        ]} />
      </Step>
    </>
  );
}
