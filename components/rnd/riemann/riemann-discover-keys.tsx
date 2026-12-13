"use client";
import * as React from "react";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { ComputeOffer } from "@/components/rnd/riemann/riemann-atlas";
import { useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { Choice, Deeper, Fact, Formula, MathText, Meaning, NothingYet, SketchNote, Step, fmt, type Go } from "@/components/rnd/riemann/riemann-discover-kit";
import {
  DISCOVER_PUBLISHED_SETS, NO_KEY_SPACE_LAYERS, SKETCH_DEFAULT_FAMILY, SKETCH_DEFAULT_PRIME, SKETCH_FAMILIES, SKETCH_PRIMES,
  buildKeySpaceCertificateRequest, buildKeySpaceToyRequest, keySketch, type KeySketch,
} from "@/lib/riemann/ui/key-space";
import type { CapabilitiesView } from "@/lib/riemann/ui/view-model";

/**
 * DISCOVER: "CAN TWO SECRET KEYS GIVE THE SAME PUBLIC KEY?" (H-CRYPTO-2 / H-ZK-4, 2026-12-03). The live sketch places
 * every key of a small toy set on the class group of Z[√−p] in the reader's browser (the Lab's own engine,
 * lib/riemann/research/atlas/key-space.ts) and compares its norm budget with p + 4; "Run it on this machine" sends the
 * governed key-space-toy or key-space-certificate computation through POST /api/riemann/computations (ComputeOffer: the
 * exact request one disclosure away); what was measured is read only from the verified records /atlas/computed serves.
 * Injectivity is not hardness, not uniform sampling and not a post-quantum security claim; the guide says so.
 */

export interface KeysGuideProps {
  readonly lab: RiemannLabState;
  readonly capabilities: CapabilitiesView;
  readonly go: Go;
}

const THEOREM_NODE = "theorem:theorem_T_principal_key_difference";
const TONE = { accent: "rgb(34,204,255)", warm: "rgb(255,184,92)", good: "rgb(44,239,199)", muted: "rgba(245,247,255,0.28)" } as const;

const familyWords = (family: string): string => SKETCH_FAMILIES.find((f) => f.family === family)?.words ?? family;
const big = (n: bigint): string => n.toLocaleString("en-US");

/** The class group as rings of cosets: each dot a class, filled where a key lands, warm where two or more keys collide. */
function ClassRings({ sketch }: { sketch: KeySketch }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>();
  const size = Math.max(220, Math.min(360, width));
  const c = size / 2;
  const outer = c - 14;
  const inner = Math.max(28, outer * 0.35);
  const gap = sketch.rings > 1 ? (outer - inner) / (sketch.rings - 1) : 0;
  const dot = Math.max(2, Math.min(6, (Math.PI * 2 * inner) / Math.max(...sketch.layout.map((l) => l.size)) / 2.6));
  const collided = sketch.layout.filter((l) => l.keys >= 2).length;
  return (
    <div ref={ref} className="min-w-0">
      <svg role="img" width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block max-w-full"
        aria-label={`The ${fmt(sketch.classNumber)} classes of the class group for p = ${fmt(sketch.p)}, drawn as ${sketch.rings} ring${sketch.rings === 1 ? "" : "s"}: ${fmt(sketch.classesHit)} classes reached by the ${fmt(sketch.keys)} keys, ${fmt(collided)} of them by two or more keys.`}>
        <circle cx={c} cy={c} r={outer + 8} fill="rgba(8,10,20,0.35)" stroke="rgba(245,247,255,0.08)" />
        {sketch.layout.map((l, i) => {
          const radius = sketch.rings > 1 ? outer - l.ring * gap : outer;
          const angle = (2 * Math.PI * l.slot) / l.size - Math.PI / 2;
          const x = c + radius * Math.cos(angle);
          const y = c + radius * Math.sin(angle);
          const fill = l.keys >= 2 ? TONE.warm : l.keys === 1 ? TONE.accent : "none";
          const r = l.keys >= 2 ? dot * Math.min(2.2, 1 + 0.25 * l.keys) : dot;
          return <circle key={i} cx={x} cy={y} r={r} fill={fill} stroke={l.keys ? fill : TONE.muted} strokeWidth={1} />;
        })}
      </svg>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted">
        <span className="inline-flex items-center gap-1.5"><svg aria-hidden width="10" height="10"><circle cx="5" cy="5" r="4" fill="none" stroke={TONE.muted} /></svg>a class no key reaches</span>
        <span className="inline-flex items-center gap-1.5"><svg aria-hidden width="10" height="10"><circle cx="5" cy="5" r="4" fill={TONE.accent} /></svg>one key</span>
        <span className="inline-flex items-center gap-1.5"><svg aria-hidden width="12" height="12"><circle cx="6" cy="6" r="5.5" fill={TONE.warm} /></svg>two or more keys: a collision</span>
      </p>
    </div>
  );
}

/** The norm budget: log₂ W against log₂(p + 4), the most a principal difference could stay under (Theorem T). */
function NormBudget({ log2W, log2Bound, certified }: { log2W: number; log2Bound: number; certified: boolean }) {
  const top = Math.max(log2W, log2Bound) * 1.08 || 1;
  const bar = (value: number, color: string) => <span className="block h-2.5 rounded-full" style={{ width: `${Math.max(1, (100 * value) / top)}%`, background: color }} />;
  const over = log2W - log2Bound;
  return (
    <div className="min-w-0 space-y-1.5 rounded-lg border border-line/70 bg-bg/40 p-3" role="group" aria-label="Norm budget">
      <div className="grid min-w-0 grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-meta">
        <span className="text-fg/85">largest difference W</span>{bar(log2W, certified ? TONE.good : TONE.warm)}<span className="text-right font-mono tabular-nums text-fg">{log2W.toFixed(1)} bits</span>
        <span className="text-fg/85">budget p + 4</span>{bar(log2Bound, TONE.muted)}<span className="text-right font-mono tabular-nums text-fg">{log2Bound.toFixed(1)} bits</span>
      </div>
      <p className="text-meta text-fg/85">
        {certified
          ? <>Within budget by <b className="tabular-nums">{(-over).toFixed(1)}</b> bits: <b>certified</b>, no two of these keys can give the same public curve.</>
          : <>Over budget by <b className="tabular-nums">{over.toFixed(1)}</b> bits: <b>not certified</b>. That does not prove a collision; it only means the test cannot rule one out.</>}
      </p>
    </div>
  );
}

function Unmeasured({ lab, children }: { lab: RiemannLabState; children: React.ReactNode }) {
  const computed = lab.computed;
  if (computed.phase === "unreadable") return <Notice tone="warning" title="The recorded results could not be read">{computed.reason}</Notice>;
  if (computed.phase === "loading" || computed.phase === "idle") return <LoadingLine>Reading what this installation has computed.</LoadingLine>;
  return <NothingYet>{children}</NothingYet>;
}

export function KeysGuide({ lab, capabilities, go }: KeysGuideProps) {
  const [p, setP] = React.useState<number>(SKETCH_DEFAULT_PRIME);
  const [family, setFamily] = React.useState<string>(SKETCH_DEFAULT_FAMILY);
  const [setId, setSetId] = React.useState<string>(DISCOVER_PUBLISHED_SETS[1].setId);
  const sketch = React.useMemo(() => keySketch(p, family), [p, family]);
  const keySpace = lab.computed.phase === "ready" ? lab.computed.keySpace ?? NO_KEY_SPACE_LAYERS : NO_KEY_SPACE_LAYERS;
  const toy = keySpace.toy;
  const cert = keySpace.certificate;
  const toyBuilt = buildKeySpaceToyRequest(capabilities.computations.keySpaceToy.limits, p, family);
  const certBuilt = buildKeySpaceCertificateRequest(capabilities.computations.keySpaceCertificate.limits, setId);
  const certLabel = (id: string) => DISCOVER_PUBLISHED_SETS.find((s) => s.setId === id)?.label ?? "a published parameter set";
  return (
    <>
      <Step n={1} title="Try it" hint="Pick a small prime and a shape of key set: your browser places every key on its class and checks the norm budget.">
        <Choice label="Toy prime p" value={p} options={SKETCH_PRIMES.map((value) => ({ id: value, label: fmt(value) }))} onChange={setP} />
        <Choice label="Secret keys" value={family} options={SKETCH_FAMILIES.map((f) => ({ id: f.family, label: f.label, title: f.words }))} onChange={setFamily} />
        {sketch ? (
          <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,22.5rem)_minmax(0,1fr)] md:items-start">
            <ClassRings sketch={sketch} />
            <div className="min-w-0 space-y-3">
              <Fact>
                With <MathText>p</MathText> = <b>{fmt(sketch.p)}</b> and primes {sketch.ells.join(", ")}, the class group has <b>{fmt(sketch.classNumber)}</b> classes.
                There are <b>{fmt(sketch.keys)}</b> secret keys when {familyWords(family)}. They land on <b>{fmt(sketch.classesHit)}</b> different classes
                {sketch.collidingPairs ? <>, so <b>{fmt(sketch.collidingPairs)}</b> pairs of keys collide: two secret keys, one public key.</> : <>: every key has a public key of its own.</>}
              </Fact>
              {sketch.example && (
                <Fact>
                  For example keys ({sketch.example.a.join(", ")}) and ({sketch.example.b.join(", ")}) collide. Their difference has norm <b>{big(sketch.example.norm)}</b>,
                  {" "}which is at least <MathText>p</MathText> + 4 = <b>{big(sketch.bound)}</b>, exactly as the theorem below says it must be.
                </Fact>
              )}
              <NormBudget log2W={sketch.log2W} log2Bound={sketch.log2Bound} certified={sketch.certified} />
            </div>
          </div>
        ) : <NothingYet>That key set is too large to draw in the browser. The run on this machine handles up to 20,000 keys.</NothingYet>}
        <Formula>
          <p>A secret key is a list of exponents <MathText>e</MathText> = (e₁, …, eₙ), one per small prime ℓᵢ dividing <MathText>p</MathText> + 1. Two keys give the same public curve exactly when the ideal ∏ 𝔩ᵢ^vᵢ of their difference <MathText>v</MathText> = e − e′ is principal.</p>
          <p>Write <MathText>v</MathText> = 2ᵏ·<MathText>u</MathText> with <MathText>u</MathText> not all even, and N(<MathText>u</MathText>) = ∏ ℓᵢ^|uᵢ|. <b className="text-fg">Theorem T</b> (H-ZK-4): if that ideal is principal, then N(<MathText>u</MathText>) ≥ <MathText>p</MathText> + 4. The proof uses that the class number of ℤ[√−p] is odd and that a principal ideal x + y√−p has norm x² + p·y².</p>
          <p>So if W, the largest N(<MathText>u</MathText>) over all pairs of keys, is below <MathText>p</MathText> + 4, no two keys can collide. That is the norm budget drawn above. It is a sufficient test: failing it does not prove a collision.</p>
        </Formula>
        <SketchNote />
      </Step>
      <Step n={2} title="Run it on this machine" hint="The Lab's CPU worker runs the same exact computation on up to 20,000 keys, or certifies a published parameter set, and keeps the record.">
        <ComputeOffer id="discover-keys-toy-run" label="Run it on this machine" built={toyBuilt} availability={capabilities.computations.keySpaceToy} lab={lab} kind="key-space-toy"
          plain={<>Places every key of the set you picked (p = {fmt(p)}, {familyWords(family)}) on its class with exact integer arithmetic, compares every colliding pair with <MathText>p</MathText> + 4, and records the result with its evidence.</>} />
        <div className="space-y-2 border-t border-line/60 pt-3">
          <Choice label="Or check a published parameter set" value={setId} options={DISCOVER_PUBLISHED_SETS.map((s) => ({ id: s.setId, label: s.label }))} onChange={setSetId} />
          <ComputeOffer id="discover-keys-cert-run" label="Check this set on this machine" built={certBuilt} availability={capabilities.computations.keySpaceCertificate} lab={lab} kind="key-space-certificate"
            plain={<>Computes the norm budget W of {certLabel(setId)} exactly (numbers with thousands of digits) and compares it with <MathText>p</MathText> + 4 and with the value recorded when the question was first studied.</>} />
        </div>
      </Step>
      <Step n={3} title="What was measured here">
        {toy || cert ? (
          <div className="space-y-3">
            {toy && (
              <Fact>
                The last toy run here placed <b>{fmt(toy.keys ?? 0)}</b> keys at <MathText>p</MathText> = <b>{fmt(toy.p)}</b> ({familyWords(toy.family)}) on <b>{fmt(toy.classes ?? 0)}</b>
                {toy.classNumber !== null && <> of <b>{fmt(toy.classNumber)}</b></>} classes.
                {toy.collidingPairs ? <> <b>{fmt(toy.collidingPairs)}</b> pairs collide; the smallest colliding difference has norm <b>{toy.minCollisionN ? BigInt(toy.minCollisionN).toLocaleString("en-US") : "—"}</b>, and <b>{fmt(toy.violations ?? 0)}</b> pairs fall below <MathText>p</MathText> + 4.</> : <> No two keys collide.</>}
                {toy.certified !== null && toy.marginBits !== null && <> The norm budget is {toy.certified ? <b>met by {toy.marginBits.toFixed(1)} bits</b> : <b>exceeded by {(-toy.marginBits).toFixed(1)} bits</b>}.</>}
              </Fact>
            )}
            {cert && (
              <Fact>
                The last published set checked here{DISCOVER_PUBLISHED_SETS.some((s) => s.setId === cert.setId) ? `, ${certLabel(cert.setId)},` : ""} is {cert.certified ? <b>certified</b> : <b>not certified</b>}
                {cert.marginBits !== null && <>: its margin is <b>{cert.marginBits > 0 ? "+" : ""}{cert.marginBits.toFixed(2)}</b> bits</>}
                {cert.level !== null && <> (at 2-adic level {cert.level})</>}.
                {cert.agreesWithRecord === true ? " It matches, digit for digit, the value recorded when the question was first studied." : cert.agreesWithRecord === false ? " It does NOT match the value recorded when the question was first studied." : ""}
              </Fact>
            )}
          </div>
        ) : <Unmeasured lab={lab}>Nothing has been checked on this installation yet. Press <b className="text-fg">Run it on this machine</b> above; the result appears here when the run finishes.</Unmeasured>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={[
            "When a key set fits its norm budget, no two secret keys give the same public key: the number of keys is exactly the number of public keys.",
            "On small primes, the smallest colliding difference never falls below p + 4, and keys that fit the budget never collide.",
          ]}
          not={[
            "It is not a statement that the scheme is hard to break: distinct public keys is not hardness.",
            "It says nothing about keys being spread evenly over the class group (uniform sampling).",
            "It is not a post-quantum security claim or level, and a set that fails the test is not shown to collide.",
          ]} />
        <Deeper links={[
          { label: "The recorded certificates in Experiments", onClick: () => go({ view: "experiments", hypothesis: "H-ZK-4" }), primary: true },
          { label: "Theorem T in the lineage ring", onClick: () => go({ view: "evidence", evidence: "lineage", node: THEOREM_NODE }) },
          ...(toy ? [{ label: "Evidence for the toy run", onClick: () => go({ view: "evidence", evidence: "execution", run: toy.runId }) }] : []),
          { label: "Next: your own experiment", onClick: () => go({ guide: "design" }, "replace") },
        ]} />
      </Step>
    </>
  );
}
