"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { useLocalLeanChecks, useResultsIndex } from "@/components/rnd/riemann/use-riemann-results";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { Deeper, Fact, Formula, Meaning, NothingYet, Step, StopSlider, fmt, type Go } from "@/components/rnd/riemann/riemann-discover-kit";
import { DESIGN_TEMPLATES, designForm, designId, designParameter, designTemplate, logStops } from "@/lib/riemann/ui/discover";
import { buildCustomRequest } from "@/lib/riemann/ui/custom-flow";
import { headlineValue, hypothesisStatus, hypothesisVerdict } from "@/lib/riemann/ui/results";
import { describeRun, errorText, formatProgress, newIdempotencyKey, type CapabilitiesView } from "@/lib/riemann/ui/view-model";
import { THEOREMS, isPaperProof, type TheoremRecord } from "@/lib/riemann/sources/theorems";
import { HYPOTHESES } from "@/lib/riemann/research/hypotheses";
import { offlineDispositionLabel, offlineRecord } from "@/lib/riemann/research/h-crypto-2";

/**
 * DISCOVER: CLAIMS AND YOUR OWN EXPERIMENT. The claims question reads the Lab's own registries (the formal statements
 * of lib/riemann/sources/theorems.ts and the frozen finite hypotheses) and this installation's own results and Lean
 * checks; it states each kind of support separately and invents none. The design question builds the same custom
 * research request the Experiments designer builds (lib/riemann/ui/custom-flow.ts) from plain choices, and sends it
 * through the same three routes: the server's preview, the freeze (a revision whose configuration cannot change), and
 * the run. Its outcome is a user-defined criterion, never a qualification.
 */

export interface ClaimGuideProps {
  readonly lab: RiemannLabState;
  readonly capabilities: CapabilitiesView;
  readonly go: Go;
}

const jsonHeaders = { "content-type": "application/json" } as const;

async function readJson(response: Response): Promise<{ ok: boolean; status: number; body: unknown }> {
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

const SCOPE_WORDS: Readonly<Record<TheoremRecord["scope"], string>> = {
  "riemann-zeta": "the Riemann zeta function",
  "dirichlet-l-functions": "Dirichlet L-functions (the generalized hypothesis)",
  "primitive-dirichlet-l-functions": "primitive Dirichlet L-functions",
  "chebyshev-psi": "the prime-power sum ψ(x)",
  "csidh-class-groups": "class groups of Z[√−p] (CSIDH-style secret keys)",
  "hash-chain-encodings": "hash-chain one-time-signature encodings",
};

function externalWords(record: TheoremRecord): { tone: "good" | "waiting" | "neutral"; label: string; detail: string } {
  switch (record.externalVerification) {
    case "reported": return { tone: "waiting", label: "Reported by its publishers", detail: "The project that published the formal proof reports that a proof checker accepted it. That is their report, not a check made here." };
    case "logs_archived": return { tone: "good", label: "Publishers' logs archived", detail: "The publishers' proof-checker logs are archived with the source record." };
    default: return { tone: "neutral", label: "No outside check recorded", detail: "No proof-checker run by the publishers is recorded." };
  }
}

/** A statement proved on paper (Theorem T; Theorems L, G and N), not a formal (Lean) statement. */
const paperProof = isPaperProof;

function reviewWords(record: TheoremRecord): { tone: "good" | "waiting" | "bad"; label: string; detail: string } {
  if (paperProof(record) && record.paperClassification) return { tone: "waiting", label: record.paperClassification.label, detail: record.paperClassification.detail };
  if (paperProof(record)) return { tone: "waiting", label: "Internally proved · Independently AI-reviewed · Novelty unconfirmed", detail: "This proof is written in ordinary mathematics in this project, not in Lean. One independent AI reviewer agent, which did not share the derivation, found it correct and found that the bound can be reached exactly (p = 23). No external mathematician has checked it, and no proof checker has. Its small cases were also tested by computer, which is evidence, not a check of the proof. Its ingredients are published; whether the multi-prime formulation is new is unconfirmed." };
  switch (record.statementStatus) {
    case "matched": return { tone: "good", label: "Statement reviewed", detail: "The formal statement was reviewed and says what the ordinary statement says." };
    case "mismatch": return { tone: "bad", label: "Statement differs", detail: "The formal statement was reviewed and does NOT say exactly what the ordinary statement says." };
    default: return { tone: "waiting", label: "Statement not reviewed", detail: "Whether the formal statement says exactly what mathematicians mean has not been reviewed. A proof of a subtly different statement would prove something else." };
  }
}

// ── 7. Claims and proofs ─────────────────────────────────────────────────────────────────────────────────────────

export function ClaimsGuide({ lab, go }: ClaimGuideProps) {
  const [name, setName] = React.useState(THEOREMS[0].name);
  const record = THEOREMS.find((entry) => entry.name === name) ?? THEOREMS[0];
  const runsKey = lab.runs.phase === "ready" ? lab.runs.runs.map((run) => `${run.runId}:${run.state}`).join("|") : lab.runs.phase;
  const local = useLocalLeanChecks(true, runsKey);
  const results = useResultsIndex(true, runsKey);
  const external = externalWords(record);
  const review = reviewWords(record);
  const measured = lab.runs.phase === "ready" ? lab.runs.runs.filter((run) => run.state === "completed").length : null;
  return (
    <>
      <Step n={1} title="Three kinds of support" hint="Keep them apart: each answers a different question.">
        <ol className="grid min-w-0 gap-2 md:grid-cols-3">
          <li className="min-w-0 rounded-lg border border-line/70 p-3"><p className="text-sm font-semibold text-fg">Measured here</p><p className="mt-1 text-meta text-fg/80">A computation this machine ran, with its record. It tells you what happened for the numbers it covered, nothing beyond.</p><p className="mt-1.5 text-meta text-muted">{measured === null ? "Reading this installation's runs." : measured ? `${fmt(measured)} completed run${measured === 1 ? "" : "s"} recorded here.` : "Nothing has run on this installation yet."}</p></li>
          <li className="min-w-0 rounded-lg border border-line/70 p-3"><p className="text-sm font-semibold text-fg">Tested against a frozen rule</p><p className="mt-1 text-meta text-fg/80">A finite hypothesis whose test was fixed before running, so the result cannot be tuned afterwards. Still finite.</p><p className="mt-1.5 text-meta text-muted">{HYPOTHESES.length} hypotheses are registered.</p></li>
          <li className="min-w-0 rounded-lg border border-line/70 p-3"><p className="text-sm font-semibold text-fg">Proved</p><p className="mt-1 text-meta text-fg/80">A proof covers every case at once. A machine-checked proof is only as good as its formal statement and the checker that accepted it.</p><p className="mt-1.5 text-meta text-muted">{THEOREMS.filter((t) => !paperProof(t)).length} formal statements are recorded with their sources, and {THEOREMS.filter(paperProof).length} proof{THEOREMS.filter(paperProof).length === 1 ? "" : "s"} on paper that no checker has seen{THEOREMS.some((t) => paperProof(t) && /^Credited/.test(t.paperClassification?.label ?? "")) ? ", one of them credited to another author" : ""}.</p></li>
        </ol>
      </Step>
      <Step n={2} title="Trace a claim" hint="Choose a statement and follow its evidence from the source to this machine.">
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
          <div role="radiogroup" aria-label="Formal statements" className="flex min-w-0 flex-col gap-1">
            {THEOREMS.map((entry) => {
              const on = entry.name === record.name;
              return (
                <button key={entry.name} type="button" role="radio" aria-checked={on} onClick={() => setName(entry.name)}
                  className={cn("focusable min-w-0 rounded-lg border px-2.5 py-1.5 text-left text-meta transition-colors", on ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-muted hover:text-fg")}>
                  <span className="block truncate font-mono text-2xs">{entry.name}</span><span className="block">About {SCOPE_WORDS[entry.scope]}</span>
                </button>
              );
            })}
          </div>
          <ol aria-label={`Evidence for ${record.name}`} className="min-w-0 space-y-2 border-l border-line pl-4">
            <li className="min-w-0"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-muted">The claim</p><p className="text-sm text-fg">{record.plainStatement}</p></li>
            <li className="min-w-0"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-muted">Where it comes from</p><p className="text-meta text-fg/85">{record.statementLocation.map((loc) => `${loc.sourceId} (${loc.path})`).join("; ")}</p></li>
            <li className="min-w-0 space-y-1"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-muted">Checked by its publishers?</p><StatusChip tone={external.tone}>{external.label}</StatusChip><p className="text-meta text-fg/85">{external.detail}</p></li>
            <li className="min-w-0 space-y-1"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-muted">Does the formal statement say the right thing?</p><StatusChip tone={review.tone}>{review.label}</StatusChip><p className="text-meta text-fg/85">{review.detail}</p></li>
            <li className="min-w-0 space-y-1"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-muted">Checked on this installation?</p>
              {paperProof(record) && record.paperClassification ? <><StatusChip tone="neutral">No proof checker can check it</StatusChip><p className="text-meta text-fg/85">{record.paperClassification.tested}</p></>
              : paperProof(record) ? <><StatusChip tone="neutral">No proof checker can check it</StatusChip><p className="text-meta text-fg/85">It is a proof on paper, not a formal statement. What this machine can do is test its consequence on small examples: the question “Can two secret keys give the same public key?” places every key on its class and checks that no colliding pair falls below p + 4.</p></>
              : local.phase === "ready" ? local.checks.length
                ? <><StatusChip tone="good">{`${local.checks.length} recorded check${local.checks.length === 1 ? "" : "s"}`}</StatusChip><p className="text-meta text-fg/85">This installation re-checked the published proof export with its own proof checkers; Evidence lists exactly which checkers accepted what.</p></>
                : <><StatusChip tone="neutral">Not checked here yet</StatusChip><p className="text-meta text-fg/85">You can run the proof checkers on this machine from Evidence → Theorem catalog. Nothing is assumed from another machine.</p></>
                : local.phase === "unreadable" ? <p className="text-meta text-muted">This installation&apos;s checks could not be read: {local.reason}</p> : <LoadingLine>Reading this installation&apos;s checks.</LoadingLine>}
            </li>
            {record.notThis.length > 0 && <li className="min-w-0"><p className="text-2xs font-bold uppercase tracking-[0.12em] text-warm">It is not</p><ul className="list-disc space-y-0.5 pl-4 text-meta text-fg/85">{record.notThis.map((item) => <li key={item}>{item}</li>)}</ul></li>}
          </ol>
        </div>
      </Step>
      <Step n={3} title="Tested here with numbers" hint="Each frozen hypothesis is a finite question, with what its result must not be read as. Questions recorded offline (the cryptography follow-ons and EF-A) show their recorded outcome, never a run on this machine.">
        <ul className="min-w-0 space-y-1.5">
          {HYPOTHESES.map((h) => {
            const status = results.phase === "ready" ? hypothesisStatus(results.value, h.hypothesisId) : null;
            const offline = offlineRecord(h.hypothesisId);
            return (
              <li key={h.hypothesisId} className="min-w-0">
                <details className="group min-w-0 rounded-lg border border-line/70 px-3 py-2">
                  <summary className="focusable flex cursor-pointer flex-wrap items-center gap-2 rounded-sm text-meta">
                    <span className="font-mono text-2xs text-muted">{h.hypothesisId}</span>
                    <span className="min-w-0 flex-[1_1_16rem] text-fg">{h.statement.length > 150 ? `${h.statement.slice(0, 147)}…` : h.statement}</span>
                    {status?.verdict ? <StatusChip tone={status.verdict.tone}>{status.verdict.label}</StatusChip> : offline ? <StatusChip tone="neutral">{offlineDispositionLabel(offline)}</StatusChip> : <StatusChip tone="neutral">{results.phase === "ready" ? "Not run here" : "…"}</StatusChip>}
                  </summary>
                  <div className="mt-2 space-y-1.5 text-meta text-fg/85">
                    <p>{h.statement}</p>
                    <p className="text-muted">Must not be read as: {h.notAClaimOf.join("; ")}.</p>
                    {status?.verdict && <p className="text-muted">{status.verdict.detail} ({status.line})</p>}
                    {offline && <p className="text-muted">{offline.run ? `Recorded in qualification run ${offline.run} (offline, not on this installation)` : "No run on this installation"}: {offline.outcome} See {offline.document}.</p>}
                    <button type="button" onClick={() => go({ view: "experiments", hypothesis: h.hypothesisId })} className={buttonClass("subtle", "xs")}>Open in Experiments</button>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
        {results.phase === "unreadable" && <p className="text-meta text-muted">This installation&apos;s results could not be read: {results.reason}</p>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["Where each statement comes from, who reports checking it, and what this installation checked itself, each said separately.", "Which finite tests ran here and what their frozen rule decided."]}
          not={["The Lab does not decide whether the Riemann Hypothesis is true. A publisher's report is a report; an unreviewed formal statement may not say exactly what is meant.", "No number of finite tests adds up to a proof."]} />
        <Deeper links={[
          { label: "Open the lineage ring", onClick: () => go({ view: "evidence", evidence: "lineage", node: `theorem:${record.name}` }), primary: true },
          { label: "Theorem catalog and proof checks", onClick: () => go({ view: "evidence", evidence: "proofs" }) },
          { label: "Every execution", onClick: () => go({ view: "evidence", evidence: "execution" }) },
        ]} />
      </Step>
    </>
  );
}

// ── 8. Your own experiment ───────────────────────────────────────────────────────────────────────────────────────

/** Slider stops within a parameter's own bounds: log-spaced for a wide range, else every step of a short one. */
function parameterStops(min: number, max: number, defaultValue: number): number[] {
  const stops = max / Math.max(1, min) > 50
    ? logStops(Math.log10(Math.max(1, min)), Math.log10(max), 3).filter((v) => v >= min && v <= max)
    : Array.from({ length: Math.min(12, max - min + 1) }, (_, i) => Math.round(min + ((max - min) * i) / Math.max(1, Math.min(11, max - min))));
  return [...new Set([...stops, defaultValue, max])].filter((v) => v >= min && v <= max).sort((a, b) => a - b);
}

type Phase = { readonly phase: "idle" | "working" | "done" | "failed"; readonly message: string | null };

export function DesignGuide({ lab, capabilities, go }: ClaimGuideProps) {
  const [operatorId, setOperatorId] = React.useState<string>(DESIGN_TEMPLATES[0].operatorId);
  const template = designTemplate(operatorId);
  const spec = designParameter(template);
  const [values, setValues] = React.useState<Record<string, number>>({});
  const value = values[operatorId] ?? spec?.defaultValue ?? 0;
  const [title, setTitle] = React.useState<string | null>(null);
  const [statement, setStatement] = React.useState<string | null>(null);
  const [tag, setTag] = React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<Phase>({ phase: "idle", message: null });
  const [runId, setRunId] = React.useState<string | null>(null);
  const frozen = React.useRef<{ json: string; key: string; revisionId: string | null } | null>(null);
  const words = {
    id: designId(template, tag ?? "draft"),
    title: title ?? template.question,
    statement: statement ?? `${template.plain} ${spec ? `${spec.label}: ${fmt(value)}.` : ""} Holds when: ${template.holds}`,
  };
  const form = designForm(template, value, words);
  const built = buildCustomRequest(form);
  const lane = capabilities.lanes[template.operatorId];
  const blocked = capabilities.connection !== "ready" ? (capabilities.connectionReason ?? "The Lab's capabilities could not be read.")
    : capabilities.enabled === false ? (capabilities.enabledReason ?? "The Riemann Lab is turned off on this host.")
      : lane && !lane.available ? (lane.reason ?? "This test is not offered on this host.") : null;
  const run = runId ? (lab.watched?.runId === runId ? lab.watched.run : null) ?? (lab.runs.phase === "ready" ? lab.runs.runs.find((r) => r.runId === runId) ?? null : null) : null;
  const runsKey = lab.runs.phase === "ready" ? lab.runs.runs.map((r) => `${r.runId}:${r.state}`).join("|") : lab.runs.phase;
  const results = useResultsIndex(Boolean(runId), runsKey);
  const entry = runId && results.phase === "ready" ? results.value.find((item) => item.runId === runId) ?? null : null;
  const verdict = entry ? hypothesisVerdict(entry) : null;
  const edit = (fn: () => void) => { fn(); setRunId(null); setPhase({ phase: "idle", message: null }); };

  /** Check with the server (preview, writes nothing), freeze that exact body, then run the frozen revision. */
  const start = async () => {
    const useTag = tag ?? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 6);
    if (!tag) setTag(useTag);
    const request = buildCustomRequest(designForm(template, value, { ...words, id: designId(template, useTag) }));
    if (!request.ok) { setPhase({ phase: "failed", message: request.problems.join(" ") }); return; }
    const json = JSON.stringify(request.request);
    if (!frozen.current || frozen.current.json !== json) frozen.current = { json, key: newIdempotencyKey(), revisionId: null };
    const held = frozen.current;
    try {
      if (!held.revisionId) {
        setPhase({ phase: "working", message: "Checking your design with the server." });
        const previewed = await readJson(await fetch("/api/riemann/experiments", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ ...request.request, preview: true }) }));
        if (!previewed.ok) { setPhase({ phase: "failed", message: errorText(previewed.body, previewed.status) }); return; }
        setPhase({ phase: "working", message: "Freezing the design, so nothing about it can change once results exist." });
        const registered = await readJson(await fetch("/api/riemann/experiments", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": held.key }, body: json }));
        const revisions = registered.ok && registered.body && typeof registered.body === "object" ? (registered.body as { experimentRevisions?: { experimentRevisionId?: string }[] }).experimentRevisions : null;
        const revisionId = Array.isArray(revisions) && typeof revisions[0]?.experimentRevisionId === "string" ? revisions[0].experimentRevisionId : null;
        if (!revisionId) { setPhase({ phase: "failed", message: registered.ok ? "The server froze nothing (no revision in its answer)." : errorText(registered.body, registered.status) }); return; }
        held.revisionId = revisionId;
      }
      const revisionId = held.revisionId;
      setPhase({ phase: "working", message: "Starting the run." });
      const admitted = await readJson(await fetch(`/api/riemann/experiments/${revisionId}/runs`, { method: "POST", headers: { ...jsonHeaders, "idempotency-key": newIdempotencyKey() }, body: JSON.stringify({ apiVersion: "riemann-api/v1" }) }));
      const admittedId = admitted.ok && admitted.body && typeof admitted.body === "object" ? (admitted.body as { run?: { runId?: string } }).run?.runId ?? null : null;
      if (!admittedId) { setPhase({ phase: "failed", message: `The design is frozen (revision ${revisionId.slice(0, 8)}), but its run did not start: ${admitted.ok ? "no run in the answer." : errorText(admitted.body, admitted.status)}` }); return; }
      setRunId(admittedId);
      lab.watch(admittedId);
      void lab.reload();
      setPhase({ phase: "done", message: null });
    } catch (error) {
      setPhase({ phase: "failed", message: error instanceof Error ? error.message : "The Studio server could not be reached." });
    }
  };

  const stops = spec ? parameterStops(spec.min, spec.max, spec.defaultValue) : [];
  return (
    <>
      <Step n={1} title="Pick a question" hint="Each is a statement that would follow from the Riemann Hypothesis or its generalization, tested over a range you choose.">
        <div role="radiogroup" aria-label="Question to test" className="grid min-w-0 gap-1.5 md:grid-cols-2">
          {DESIGN_TEMPLATES.map((t) => {
            const on = t.operatorId === template.operatorId;
            return (
              <button key={t.operatorId} type="button" role="radio" aria-checked={on} onClick={() => edit(() => { setOperatorId(t.operatorId); setTitle(null); setStatement(null); setTag(null); })}
                className={cn("focusable min-w-0 rounded-lg border px-3 py-2 text-left text-meta transition-colors", on ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-muted hover:text-fg")}>
                <span className="block font-semibold text-fg">{t.question}</span>
              </button>
            );
          })}
        </div>
        <Fact>{template.plain}</Fact>
      </Step>
      <Step n={2} title="Decide how far to check, and what counts as success">
        {spec && <StopSlider id="discover-design-range" label={template.parameterWords} stops={stops} value={value} onChange={(v) => edit(() => setValues((current) => ({ ...current, [operatorId]: v })))} format={(v) => fmt(v)} />}
        <p className="text-meta text-fg/85"><b className="text-fg">Success means:</b> {template.holds} The criterion is fixed before the run starts.</p>
        <details className="min-w-0 text-meta text-muted">
          <summary className="focusable w-fit cursor-pointer rounded-sm hover:text-fg">Your words (kept with the result)</summary>
          <div className="mt-2 grid min-w-0 gap-2">
            <label className="grid gap-1"><span>Title</span><input value={words.title} maxLength={120} onChange={(event) => { const next = event.currentTarget.value; edit(() => setTitle(next)); }} className="focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 text-fg" /></label>
            <label className="grid gap-1"><span>Statement</span><textarea value={words.statement} maxLength={2000} rows={3} onChange={(event) => { const next = event.currentTarget.value; edit(() => setStatement(next)); }} className="focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 text-fg" /></label>
          </div>
        </details>
        <Formula summary="Exact design">
          {built.ok ? <pre aria-label="Exact experiment design" className="max-w-full overflow-x-auto rounded-md border border-line bg-bg/70 p-2 font-mono text-2xs text-fg/85">{`POST /api/riemann/experiments\n\n${JSON.stringify(built.request, null, 2)}`}</pre> : <p>{built.problems.join(" ")}</p>}
          <p>Criteria: {form.criteria.map((c) => `${c.metric} ${c.comparator} ${c.threshold}`).join(" and ")}; seed {form.seed}; budget {form.profileId}. The full designer in Experiments offers sweeps, more criteria and compression arms.</p>
        </Formula>
      </Step>
      <Step n={3} title="Run it on this machine">
        {blocked ? <UnavailableAction id="discover-design-run" label="Freeze and run" reason={blocked} />
          : (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <button type="button" disabled={phase.phase === "working" || !built.ok || Boolean(run && describeRun(run).active)} onClick={() => void start()} className={buttonClass("primary", "sm")}>{phase.phase === "working" ? "Working…" : runId ? "Run again" : "Freeze and run"}</button>
              <span className="min-w-0 flex-[1_1_14rem] text-meta text-muted">The server checks the design, freezes it, then runs it on the CPU worker. The frozen design and its result stay on this machine.</span>
            </div>
          )}
        {phase.phase === "working" && <LoadingLine>{phase.message}</LoadingLine>}
        {phase.phase === "failed" && <Notice tone="error" title="Not started">{phase.message}</Notice>}
        {run && <p className="flex flex-wrap items-center gap-2 text-meta text-fg/85"><StatusChip tone={describeRun(run).tone} live={describeRun(run).active}>{describeRun(run).label}</StatusChip>{describeRun(run).active ? formatProgress(run) : describeRun(run).sentence}</p>}
      </Step>
      <Step n={4} title="What was measured here">
        {verdict && entry ? (
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-2"><StatusChip tone={verdict.tone}>{verdict.label}</StatusChip><span className="text-meta text-fg/85">{verdict.detail}</span></p>
            {entry.headline.length > 0 && <ul className="flex flex-wrap gap-x-5 gap-y-1 text-meta">{entry.headline.map((h) => <li key={h.label}><span className="text-muted">{h.label}: </span><b className="font-mono text-fg">{headlineValue(h)}</b></li>)}</ul>}
          </div>
        ) : runId && run && describeRun(run).active ? <LoadingLine>Running. The result appears here when it ends.</LoadingLine>
          : runId ? <LoadingLine>Reading the result.</LoadingLine>
            : <NothingYet>Nothing run yet. Press <b className="text-fg">Freeze and run</b>.</NothingYet>}
        <Meaning
          shows={["Whether your statement held for every case in the range you chose, decided by the criterion you fixed beforehand.", "A frozen design: anyone can rerun exactly the same test and compare."]}
          not={["A statement that holds up to your limit may still fail beyond it; this is evidence for the range, not a proof.", "Most of these bounds assume an unproved hypothesis; a met criterion supports the bound in range, not the hypothesis itself."]} />
        <Deeper links={[
          { label: "Open the full designer", onClick: () => go({ view: "experiments", hypothesis: "custom" }), primary: true },
          ...(runId ? [{ label: "Read the report in Compare", onClick: () => go({ view: "compare", run: runId }) }, { label: "Evidence for this run", onClick: () => go({ view: "evidence", evidence: "execution", run: runId }) }] : []),
        ]} />
      </Step>
    </>
  );
}
