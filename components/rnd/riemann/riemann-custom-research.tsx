"use client";
import * as React from "react";
import { Segmented, Select, buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { FactList, Kicker, MonoBlock, StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { Cell, Eyebrow, Tag } from "@/components/rnd/riemann/riemann-instruments";
import { useCustomRevisions, useRawReports, useResultsIndex } from "@/components/rnd/riemann/use-riemann-results";
import { RESEARCH_TRANSFORM_IDS } from "@/lib/riemann/benchmarks/transforms";
import { BUDGET_PROFILES } from "@/lib/riemann/limits";
import { PRODUCTION_ARM_IDS, RESEARCH_ARM_LEVELS, armLabel, researchArmId } from "@/lib/riemann/ui/bench";
import { errorText, formatWhen, newIdempotencyKey, type CapabilitiesView } from "@/lib/riemann/ui/view-model";
import { hypothesisVerdict } from "@/lib/riemann/ui/results";
import { reportObject } from "@/lib/riemann/ui/report-charts";
import {
  COMPARATORS, CUSTOM_OPERATORS, CUSTOM_REPETITIONS_MAX, SWEEP_MAX_POINTS, customOperator, type Comparator, type CriterionScope, type CustomMethod,
} from "@/lib/riemann/custom-research";
import {
  admittedRunLine, buildCustomRequest, defaultCriteria, defaultParameters, emptyForm, exportBundle, formFromRevision, metricsFor, verdictOf,
  type CustomForm, type CustomRequest, type CustomRevision,
} from "@/lib/riemann/ui/custom-flow";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * CUSTOM RESEARCH (Experiments → Custom research, 2026-12-01): an operator's OWN hypothesis on the Lab's registered,
 * bounded methods. The designer is a structured form — a U- hypothesis, a method (matched compression arms over the
 * operator's own frozen dataset revision, or a registered arithmetic operator with bounded numeric parameters and an
 * optional one-parameter sweep), criteria chosen from the metrics the verified reports record, seed and budget.
 *
 *  - PREVIEW asks the server for the exact frozen configuration(s) and their SHA-256 (POST /api/riemann/experiments with
 *    `preview: true`, which writes nothing). FREEZE sends the identical body and registers the revision(s).
 *  - RUN / REPRODUCE admit a run of a frozen revision under a fresh key (the same frozen configuration, run again);
 *    the shared run monitor watches it and keeps Cancel reachable.
 *  - CLONE prefills this form from a revision; freezing it makes a NEW revision whose parent is the original.
 *  - EXPORT downloads the frozen configuration, the run's verified report and every trial, read with GETs.
 * The outcome is labelled "user-defined criterion" everywhere; it is never a qualification and admits nothing.
 */

const INPUT_CLASS = "focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 text-fg";
const jsonHeaders = { "content-type": "application/json" } as const;

type Action = { readonly phase: "idle" | "working" | "done" | "failed"; readonly message: string | null };
const IDLE: Action = { phase: "idle", message: null };

interface Previewed { readonly body: CustomRequest; readonly bodyText: string; readonly revisions: readonly { readonly configSha256: string; readonly existingRevisionId: string | null; readonly label: string }[] }

async function readJson(response: Response): Promise<{ ok: boolean; status: number; body: unknown }> {
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

function offeredArms(capabilities: CapabilitiesView): string[] {
  const listed = capabilities.arms ?? [...PRODUCTION_ARM_IDS, ...RESEARCH_ARM_LEVELS.flatMap((level) => RESEARCH_TRANSFORM_IDS.map((id) => researchArmId(id, level)))];
  return listed.filter((arm) => !arm.includes("+native:"));
}

function saveJson(value: unknown, name: string) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pointLabel(rev: CustomRevision): string {
  if (!rev.sweep) return "";
  return ` · ${rev.sweep.parameter} = ${rev.sweep.values[rev.sweep.pointIndex]} (point ${rev.sweep.pointIndex + 1} of ${rev.sweep.values.length})`;
}

function Field({ id, label, help, children }: { id: string; label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 text-meta">
      <label htmlFor={id} className="font-semibold text-muted">{label}</label>
      {children}
      {help && <span id={`${id}-help`} className="text-muted">{help}</span>}
    </div>
  );
}

/** The Experiments view's own dataset step, passed in (it lives in riemann-experiments.tsx, which renders this mode). */
export type DatasetStepRenderer = (revisionId: string | null, onRevision: (id: string | null) => void) => React.ReactNode;

function Designer({ form, setForm, capabilities, datasetStep, onFrozen }: {
  form: CustomForm; setForm: (f: CustomForm) => void; capabilities: CapabilitiesView; datasetStep: DatasetStepRenderer; onFrozen: (ids: string[]) => void;
}) {
  const [previewed, setPreviewed] = React.useState<Previewed | null>(null);
  const [action, setAction] = React.useState<Action>(IDLE);
  const edit = (patch: Partial<CustomForm>) => { setForm({ ...form, ...patch }); setPreviewed(null); setAction(IDLE); };
  const built = buildCustomRequest(form);
  const arms = offeredArms(capabilities);
  const op = customOperator(form.operatorId);
  const metrics = metricsFor(form.method, form.operatorId);
  const working = action.phase === "working";

  const preview = async () => {
    if (!built.ok) return;
    setAction({ phase: "working", message: "Asking the server for the exact frozen configuration." });
    try {
      const result = await readJson(await fetch("/api/riemann/experiments", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ ...built.request, preview: true }) }));
      const p = result.ok && result.body && typeof result.body === "object" ? (result.body as { preview?: { revisions?: { configSha256?: string; existingRevisionId?: string | null; config?: Record<string, unknown> }[] } }).preview : null;
      if (!p || !Array.isArray(p.revisions)) { setAction({ phase: "failed", message: result.ok ? "The server answered without a preview." : errorText(result.body, result.status) }); return; }
      const revisions = p.revisions.map((r) => {
        const sweep = r.config?.sweep as { parameter?: string; values?: number[]; pointIndex?: number } | null | undefined;
        return { configSha256: String(r.configSha256 ?? ""), existingRevisionId: typeof r.existingRevisionId === "string" ? r.existingRevisionId : null, label: sweep && typeof sweep.pointIndex === "number" ? `${sweep.parameter} = ${sweep.values?.[sweep.pointIndex]}` : "single configuration" };
      });
      setPreviewed({ body: built.request, bodyText: JSON.stringify(built.request, null, 2), revisions });
      setAction(IDLE);
    } catch (error) {
      setAction({ phase: "failed", message: error instanceof Error ? error.message : "The server could not be reached." });
    }
  };

  const freeze = async () => {
    if (!previewed) return;
    setAction({ phase: "working", message: previewed.revisions.length > 1 ? `Freezing ${previewed.revisions.length} revisions (one per sweep point).` : "Freezing the revision." });
    try {
      const result = await readJson(await fetch("/api/riemann/experiments", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": newIdempotencyKey() }, body: JSON.stringify(previewed.body) }));
      const items = result.ok && result.body && typeof result.body === "object" ? (result.body as { experimentRevisions?: { experimentRevisionId?: string; configSha256?: string }[] }).experimentRevisions : null;
      if (!Array.isArray(items) || !items.length) { setAction({ phase: "failed", message: result.ok ? "The server answered without a revision." : errorText(result.body, result.status) }); return; }
      const same = items.every((item, i) => item.configSha256 === previewed.revisions[i]?.configSha256);
      setAction({ phase: "done", message: same ? `Frozen: ${items.length} revision${items.length === 1 ? "" : "s"}, each configuration SHA-256 identical to the preview.` : "Frozen, but a configuration SHA-256 differs from the preview; read the revision before running it." });
      onFrozen(items.map((item) => String(item.experimentRevisionId)));
    } catch (error) {
      setAction({ phase: "failed", message: error instanceof Error ? error.message : "The server could not be reached." });
    }
  };

  const setCriterion = (i: number, patch: Partial<CustomForm["criteria"][number]>) => edit({ criteria: form.criteria.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <div className="space-y-3">
      {form.parentExperimentRevisionId && (
        <Notice tone="info" title="Cloning a revision">
          This form is prefilled from revision <span className="font-mono">{form.parentExperimentRevisionId.slice(0, 8)}</span>. Change any parameter, criterion or word and freeze: the result is a NEW revision whose parent is that one. The original stays exactly as frozen.
          <button type="button" onClick={() => edit({ parentExperimentRevisionId: null })} className={buttonClass("subtle", "xs", "ml-2")}>Detach from parent</button>
        </Notice>
      )}
      <section className="space-y-2" aria-labelledby="riemann-custom-question">
        <h3 id="riemann-custom-question" className="text-sm font-semibold text-fg">1 · Your hypothesis</h3>
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <Field id="riemann-custom-id" label="Hypothesis id" help="U- then lowercase letters, digits and dashes. H- ids belong to the frozen protocols.">
            <input id="riemann-custom-id" value={form.id} onChange={(event) => edit({ id: event.currentTarget.value })} placeholder="U-my-question" spellCheck={false} className={`${INPUT_CLASS} font-mono`} />
          </Field>
          <Field id="riemann-custom-title" label="Title">
            <input id="riemann-custom-title" value={form.title} onChange={(event) => edit({ title: event.currentTarget.value })} placeholder="What you are testing, in a line" className={INPUT_CLASS} />
          </Field>
        </div>
        <Field id="riemann-custom-statement" label="Statement" help="The claim the run can support or refute, on the data and range you choose. Frozen with the revision.">
          <textarea id="riemann-custom-statement" value={form.statement} onChange={(event) => edit({ statement: event.currentTarget.value })} rows={3} className={INPUT_CLASS} />
        </Field>
        <Field id="riemann-custom-stopping" label="Stopping rule">
          <textarea id="riemann-custom-stopping" value={form.stoppingRule} onChange={(event) => edit({ stoppingRule: event.currentTarget.value })} rows={2} className={INPUT_CLASS} />
        </Field>
      </section>

      <section className="space-y-2" aria-labelledby="riemann-custom-method">
        <h3 id="riemann-custom-method" className="text-sm font-semibold text-fg">2 · Method</h3>
        <Segmented label="Method" value={form.method} onChange={(method: CustomMethod) => edit({ method, criteria: defaultCriteria(method, form.operatorId) })}
          options={[{ id: "dataset-arms", label: "Compression on your data" }, { id: "operator", label: "Arithmetic operator" }]} />
        {form.method === "dataset-arms" ? (
          <div className="space-y-2">
            {datasetStep(form.datasetRevisionId, (id) => edit({ datasetRevisionId: id }))}
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <Field id="riemann-custom-candidate" label="Candidate arm">
                <Select id="riemann-custom-candidate" size="sm" className="min-w-0" value={form.candidateArmId} onChange={(event) => edit({ candidateArmId: event.currentTarget.value })}>
                  <option value="">Choose the candidate</option>
                  {arms.map((arm) => <option key={arm} value={arm}>{armLabel(arm)}</option>)}
                </Select>
              </Field>
              <Field id="riemann-custom-baseline" label="Baseline arm" help="Pairs file by file with every other arm; size ratios are against it.">
                <Select id="riemann-custom-baseline" size="sm" className="min-w-0" value={form.baselineArmId} onChange={(event) => edit({ baselineArmId: event.currentTarget.value })}>
                  {arms.map((arm) => <option key={arm} value={arm}>{armLabel(arm)}</option>)}
                </Select>
              </Field>
            </div>
            <details className="min-w-0 rounded-lg border border-line/70 p-2.5">
              <summary className="focusable cursor-pointer rounded text-meta font-semibold text-accent">Controls ({form.controlArmIds.length} chosen) — further matched arms</summary>
              <div role="group" aria-label="Control arms" className="mt-2 grid min-w-0 gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {arms.filter((arm) => arm !== form.candidateArmId && arm !== form.baselineArmId).map((arm) => (
                  <label key={arm} className={`flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-meta ${form.controlArmIds.includes(arm) ? "border-accent/60 text-fg" : "border-line text-muted"}`}>
                    <input type="checkbox" checked={form.controlArmIds.includes(arm)} onChange={() => edit({ controlArmIds: form.controlArmIds.includes(arm) ? form.controlArmIds.filter((a) => a !== arm) : [...form.controlArmIds, arm] })} />
                    <span className="min-w-0 break-words">{armLabel(arm)}</span>
                  </label>
                ))}
              </div>
            </details>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <Field id="riemann-custom-repetitions" label="Timed repetitions per file and arm">
                <input id="riemann-custom-repetitions" type="number" min={1} max={CUSTOM_REPETITIONS_MAX} value={form.repetitions} onChange={(event) => edit({ repetitions: event.currentTarget.value })} className={INPUT_CLASS} />
              </Field>
              <div className="min-w-0 space-y-1">
                <Segmented label="Evaluated split" value={form.evaluation} onChange={(evaluation: "development" | "held_out") => edit({ evaluation })}
                  options={[{ id: "development", label: "Development" }, { id: "held_out", label: "Held-out (once)" }]} />
                <p className="text-meta text-muted">{form.evaluation === "held_out" ? "Reads your revision's held-out files; the access is recorded on that revision's ledger, as for any held-out read." : "Reads your revision's train and development files; held-out is never read."}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <Field id="riemann-custom-operator" label="Registered operator">
              <Select id="riemann-custom-operator" size="sm" className="min-w-0" value={form.operatorId} onChange={(event) => {
                const operatorId = event.currentTarget.value;
                const d = defaultParameters(operatorId);
                edit({ operatorId, parameters: d.parameters, bands: d.bands, sweepOn: false, sweepParameter: "", sweepValues: "", criteria: defaultCriteria("operator", operatorId) });
              }}>
                {CUSTOM_OPERATORS.map((o) => <option key={o.operatorId} value={o.operatorId}>{o.label} ({o.operatorId} operator)</option>)}
              </Select>
            </Field>
            {op && (
              <div className="space-y-1 rounded-lg border border-line/70 bg-bg/30 p-2.5 text-meta">
                <p className="break-words text-fg/90"><span className="font-semibold text-accent">Candidate method · </span>{op.method}</p>
                <ul className="space-y-0.5">{op.controls.map((c) => <li key={c} className="break-words text-fg/80"><span className="text-muted">control · </span>{c}</li>)}</ul>
                <p className="text-muted">Runs on the operator&apos;s development scope only. A custom revision never reads the frozen protocol&apos;s held-out data and never counts toward {op.operatorId}.</p>
              </div>
            )}
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              {op?.parameters.map((p) => p.kind === "bands" ? (
                <fieldset key={p.name} className="min-w-0 sm:col-span-2">
                  <legend className="text-meta font-semibold text-muted">{p.label}</legend>
                  <div className="mt-1 flex min-w-0 flex-wrap gap-1.5">
                    {(p.members ?? []).map((band) => (
                      <label key={band} className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-meta ${form.bands.includes(band) ? "border-accent/60 text-fg" : "border-line text-muted"}`}>
                        <input type="checkbox" checked={form.bands.includes(band)} onChange={() => edit({ bands: form.bands.includes(band) ? form.bands.filter((b) => b !== band) : [...form.bands, band].sort((a, b) => a - b) })} />{band} bits
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-meta text-muted">{p.help}</p>
                </fieldset>
              ) : (
                <Field key={p.name} id={`riemann-custom-param-${p.name}`} label={`${p.label} (${p.name})`} help={p.help}>
                  <input id={`riemann-custom-param-${p.name}`} type="number" min={p.min} max={p.max} step={1} value={form.parameters[p.name] ?? ""} onChange={(event) => edit({ parameters: { ...form.parameters, [p.name]: event.currentTarget.value } })} className={INPUT_CLASS} />
                </Field>
              ))}
            </div>
            <div className="space-y-1.5 rounded-lg border border-line/70 p-2.5">
              <label className="flex items-center gap-2 text-meta font-semibold text-fg">
                <input type="checkbox" checked={form.sweepOn} onChange={(event) => { const on = event.currentTarget.checked; edit({ sweepOn: on, sweepParameter: on ? op?.parameters.find((p) => p.sweepable)?.name ?? "" : "" }); }} />
                Sweep one parameter
              </label>
              {form.sweepOn && (
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  <Field id="riemann-custom-sweep-parameter" label="Parameter">
                    <Select id="riemann-custom-sweep-parameter" size="sm" className="min-w-0" value={form.sweepParameter} onChange={(event) => edit({ sweepParameter: event.currentTarget.value })}>
                      {op?.parameters.filter((p) => p.sweepable).map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
                    </Select>
                  </Field>
                  <Field id="riemann-custom-sweep-values" label="Values" help={`2–${SWEEP_MAX_POINTS} whole numbers, comma separated, ascending. Each value is its own frozen revision and run.`}>
                    <input id="riemann-custom-sweep-values" value={form.sweepValues} onChange={(event) => edit({ sweepValues: event.currentTarget.value })} placeholder="e.g. 1000, 10000, 100000" spellCheck={false} className={`${INPUT_CLASS} font-mono`} />
                  </Field>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="riemann-custom-criteria">
        <h3 id="riemann-custom-criteria" className="text-sm font-semibold text-fg">3 · Success criteria</h3>
        <p className="text-meta text-muted">Each criterion reads one metric the verified report records. All must hold for “criterion met”; a missing measurement makes the verdict undetermined, never a pass.</p>
        <ul className="space-y-1.5">
          {form.criteria.map((c, i) => (
            <li key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 rounded-md border border-line/70 p-2 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_minmax(0,9rem)_auto] sm:items-end">
              <Field id={`riemann-custom-metric-${i}`} label={`Metric ${i + 1}`}>
                <Select id={`riemann-custom-metric-${i}`} size="sm" className="min-w-0" value={c.metric} onChange={(event) => setCriterion(i, { metric: event.currentTarget.value })}>
                  {metrics.map((m) => <option key={m.id} value={m.id}>{m.label} ({m.unit})</option>)}
                </Select>
              </Field>
              <Field id={`riemann-custom-comparator-${i}`} label="Is">
                <Select id={`riemann-custom-comparator-${i}`} size="sm" className="min-w-0" value={c.comparator} onChange={(event) => setCriterion(i, { comparator: event.currentTarget.value as Comparator })}>
                  {COMPARATORS.map((cmp) => <option key={cmp} value={cmp}>{cmp}</option>)}
                </Select>
              </Field>
              <Field id={`riemann-custom-threshold-${i}`} label="Threshold">
                <input id={`riemann-custom-threshold-${i}`} inputMode="decimal" value={c.threshold} onChange={(event) => setCriterion(i, { threshold: event.currentTarget.value })} spellCheck={false} className={`${INPUT_CLASS} font-mono`} />
              </Field>
              {form.method === "dataset-arms" ? (
                <Field id={`riemann-custom-scope-${i}`} label="Over">
                  <Select id={`riemann-custom-scope-${i}`} size="sm" className="min-w-0" value={c.scope} onChange={(event) => setCriterion(i, { scope: event.currentTarget.value as CriterionScope })}>
                    <option value="aggregate">all files together</option>
                    <option value="every_file">every file</option>
                  </Select>
                </Field>
              ) : <span className="text-meta text-muted">over the whole run</span>}
              <button type="button" disabled={form.criteria.length <= 1} onClick={() => edit({ criteria: form.criteria.filter((_, j) => j !== i) })} className={buttonClass("subtle", "xs")}>Remove</button>
            </li>
          ))}
        </ul>
        <button type="button" disabled={form.criteria.length >= 8} onClick={() => edit({ criteria: [...form.criteria, { metric: metrics[0]?.id ?? "", comparator: "<=", threshold: "0", scope: "aggregate" }] })} className={buttonClass("subtle", "xs")}>Add criterion</button>
      </section>

      <section className="space-y-2" aria-labelledby="riemann-custom-budget">
        <h3 id="riemann-custom-budget" className="text-sm font-semibold text-fg">4 · Seed and budget</h3>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <Field id="riemann-custom-seed" label="Seed" help="Trial order and bootstrap (compression) or the seeded samples (operators). Recorded with the revision.">
            <input id="riemann-custom-seed" value={form.seed} onChange={(event) => edit({ seed: event.currentTarget.value })} spellCheck={false} className={`${INPUT_CLASS} font-mono`} />
          </Field>
          <Field id="riemann-custom-profile" label="Resource budget">
            <Select id="riemann-custom-profile" size="sm" className="min-w-0" value={form.profileId} onChange={(event) => edit({ profileId: event.currentTarget.value })}>
              {BUDGET_PROFILES.filter((p) => p.lanes.includes(form.method === "dataset-arms" ? "experiment" : "research")).map((p) => <option key={p.profileId} value={p.profileId}>{p.label} ({p.threads} threads, {String(p.maxRssBytes / BigInt(1048576))} MiB, {p.maxElapsedSeconds} s)</option>)}
            </Select>
          </Field>
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="riemann-custom-freeze">
        <h3 id="riemann-custom-freeze" className="text-sm font-semibold text-fg">5 · Preview and freeze</h3>
        {!built.ok && <ul className="list-disc pl-4 text-meta text-warm">{built.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        <div className="flex flex-wrap items-start gap-3">
          {built.ok
            ? <button type="button" disabled={working} onClick={() => { void preview(); }} className={buttonClass("subtle", "sm")}>Preview frozen configuration</button>
            : <UnavailableAction id="riemann-custom-preview" label="Preview frozen configuration" reason="Complete the fields above first." />}
          {previewed
            ? <button type="button" disabled={working} onClick={() => { void freeze(); }} className={buttonClass("primary", "sm")}>{previewed.revisions.length > 1 ? `Freeze ${previewed.revisions.length} revisions` : "Freeze revision"}</button>
            : <UnavailableAction id="riemann-custom-freeze-action" label="Freeze revision" reason="Preview first: the server shows the exact configuration and its SHA-256, and Freeze sends that same body." />}
        </div>
        {previewed && (
          <div className="space-y-1.5">
            <p role="status" className="sr-only">Configuration previewed. Review it below, then press Freeze.</p>
            <Kicker>The server&apos;s frozen configuration</Kicker>
            <ul className="space-y-1">
              {previewed.revisions.map((r) => (
                <li key={r.configSha256} className="min-w-0 rounded-md border border-line/70 bg-bg/40 px-2 py-1.5 text-meta">
                  <span className="text-fg">{r.label}</span>
                  <span className="block break-all font-mono text-muted">config SHA-256 {r.configSha256}</span>
                  {r.existingRevisionId && <span className="block text-warm">Identical to existing revision {r.existingRevisionId.slice(0, 8)}: Freeze replays it.</span>}
                </li>
              ))}
            </ul>
            <MonoBlock label="Custom research request">{`POST /api/riemann/experiments\n\n${previewed.bodyText}`}</MonoBlock>
            <p className="text-meta text-muted">Nothing is created before Freeze. Freezing registers the configuration{previewed.revisions.length > 1 ? "s" : ""}; nothing runs until you press Run on a revision.</p>
          </div>
        )}
        {action.phase === "working" && <LoadingLine>{action.message}</LoadingLine>}
        {action.phase === "failed" && <Notice tone="error" title="Not frozen">{action.message}</Notice>}
        {action.phase === "done" && <Notice tone="info" announce="polite">{action.message}</Notice>}
      </section>
    </div>
  );
}

function CriterionRows({ rev, report }: { rev: CustomRevision; report: Record<string, unknown> | null }) {
  const verdict = verdictOf(rev, report);
  if (!verdict) return <p className="text-meta text-muted">Reading the verified report.</p>;
  return (
    <ul className="space-y-1">
      {verdict.criteria.map((c, i) => (
        <li key={i} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta">
          <span aria-hidden className={c.met === true ? "text-good" : c.met === false ? "text-danger" : "text-warm"}>{c.met === true ? "✓" : c.met === false ? "✕" : "?"}</span>
          <span className="min-w-0 break-words text-fg/90">{c.label} {c.scope === "every_file" ? "(every file)" : ""} {c.comparator} {c.threshold}</span>
          <span className="font-mono text-muted">observed {c.observed === null ? "not measured" : Number(c.observed.toPrecision(6))}{c.unit ? ` ${c.unit}` : ""}</span>
          <span className="font-semibold text-fg">{c.met === true ? "met" : c.met === false ? "not met" : "undetermined"}</span>
        </li>
      ))}
      {verdict.reasons.map((r) => <li key={r} className="text-meta text-warm">{r}</li>)}
    </ul>
  );
}

function RevisionDetail({ rev, all, capabilities, lab, onReport, onClone }: {
  rev: CustomRevision; all: readonly CustomRevision[]; capabilities: CapabilitiesView; lab: RiemannLabState; onReport: (runId: string) => void; onClone: (rev: CustomRevision) => void;
}) {
  const [action, setActionState] = React.useState<Action>(IDLE);
  /** The last admission (its run and how many were admitted): its status line follows that run's recorded state. */
  const [admitted, setAdmitted] = React.useState<{ runId: string; count: number } | null>(null);
  const setAction = (next: Action) => { setAdmitted(null); setActionState(next); };
  const runs = lab.runs.phase === "ready" ? lab.runs.runs.filter((run) => run.experimentRevisionId === rev.experimentRevisionId) : [];
  const admittedRun = admitted ? (lab.watched?.runId === admitted.runId ? lab.watched.run : null) ?? runs.find((run) => run.runId === admitted.runId) ?? null : null;
  const latest = runs[0] ?? null;
  const completed = runs.find((run) => run.state === "completed") ?? null;
  const runsKey = lab.runs.phase === "ready" ? lab.runs.runs.map((run) => `${run.runId}:${run.state}`).join("|") : lab.runs.phase;
  const results = useResultsIndex(true, runsKey);
  const entry = completed && results.phase === "ready" ? results.value.find((item) => item.runId === completed.runId) ?? null : null;
  const reports = useRawReports(completed ? [completed.runId] : []);
  const reportState = completed ? reports.get(completed.runId) : undefined;
  const report = reportState?.phase === "ready" ? reportObject(reportState.value) : null;
  const siblings = rev.sweep ? all.filter((r) => r.sweep?.sweepSha256 === rev.sweep?.sweepSha256) : [rev];

  const admit = async (targets: readonly CustomRevision[]) => {
    setAction({ phase: "working", message: targets.length > 1 ? `Admitting ${targets.length} runs, one per sweep point.` : "Admitting the run." });
    let last: string | null = null;
    for (const target of targets) {
      try {
        const result = await readJson(await fetch(`/api/riemann/experiments/${target.experimentRevisionId}/runs`, { method: "POST", headers: { ...jsonHeaders, "idempotency-key": newIdempotencyKey() }, body: JSON.stringify({ apiVersion: "riemann-api/v1" }) }));
        const runId = result.ok && result.body && typeof result.body === "object" ? (result.body as { run?: { runId?: string } }).run?.runId ?? null : null;
        if (!runId) { setAction({ phase: "failed", message: `Revision ${target.experimentRevisionId.slice(0, 8)}: ${result.ok ? "the route answered without a run." : errorText(result.body, result.status)}` }); return; }
        last = runId;
      } catch (error) {
        setAction({ phase: "failed", message: error instanceof Error ? error.message : "The server could not be reached." });
        return;
      }
    }
    setAction({ phase: "done", message: targets.length > 1 ? `${targets.length} runs admitted; the shared lane runs them one at a time.` : "Run admitted." });
    if (last) { setAdmitted({ runId: last, count: targets.length }); lab.watch(last); }
    void lab.reload();
  };

  const exportEvidence = async () => {
    setAction({ phase: "working", message: "Reading the verified report and every trial." });
    try {
      let reportBody: unknown = null;
      let reportSha256: string | null = null;
      let trials: unknown[] = [];
      if (completed) {
        const r = await readJson(await fetch(`/api/riemann/runs/${completed.runId}/report`, { cache: "no-store" }));
        if (!r.ok) { setAction({ phase: "failed", message: errorText(r.body, r.status) }); return; }
        const b = r.body as { report?: unknown; reportSha256?: unknown } | null;
        reportBody = b?.report ?? null;
        reportSha256 = typeof b?.reportSha256 === "string" ? b.reportSha256 : null;
        const page = await lab.loadAllTrials(completed.runId);
        if (page.error) { setAction({ phase: "failed", message: page.error }); return; }
        trials = page.trials;
      }
      const bundle = exportBundle({ revision: rev, runId: completed?.runId ?? null, report: reportBody, reportSha256, trials, exportedAt: new Date().toISOString() });
      saveJson(bundle, `riemann-custom-${rev.hypothesisId}-${rev.experimentRevisionId.slice(0, 8)}${completed ? `-run-${completed.runId.slice(0, 8)}` : "-config"}.json`);
      setAction({ phase: "done", message: completed ? `Exported the configuration, report and ${trials.length} trials.` : "Exported the frozen configuration (no completed run yet)." });
    } catch (error) {
      setAction({ phase: "failed", message: error instanceof Error ? error.message : "The server could not be reached." });
    }
  };

  const verdict = entry ? hypothesisVerdict(entry) : null;
  return (
    <div className="space-y-3">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <div className="min-w-0 flex-[1_1_16rem]">
          <Eyebrow>{rev.hypothesisId} · {rev.method === "operator" ? `${rev.operatorId} operator` : "compression arms"}{pointLabel(rev)}</Eyebrow>
          <p className="mt-1 break-words text-base font-semibold text-fg">{rev.title}</p>
          <p className="mt-1 break-words font-serif text-meta leading-relaxed text-fg/90">{rev.statement}</p>
        </div>
        <div className="flex flex-wrap gap-1.5"><Tag hue="violet">user-defined</Tag><Tag>{rev.evaluation === "held_out" ? "held-out evaluation" : "development"}</Tag>{verdict && <Tag hue={verdict.tone === "good" ? "good" : verdict.tone === "bad" ? "danger" : "warm"}>{verdict.label}</Tag>}</div>
      </div>
      <FactList rows={[
        { label: "Revision", value: rev.experimentRevisionId, mono: true },
        { label: "Config SHA-256", value: rev.configSha256, mono: true },
        { label: "Parent", value: rev.parentExperimentRevisionId ? `${rev.parentExperimentRevisionId} (cloned from)` : "none — an original revision", mono: Boolean(rev.parentExperimentRevisionId) },
        rev.method === "operator"
          ? { label: "Parameters", value: Object.entries(rev.parameters ?? {}).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join("/") : v}`).join(" · ") }
          : { label: "Arms", value: `candidate ${armLabel(rev.candidateArmId ?? "")} · baseline ${armLabel(rev.baselineArmId ?? "")}${rev.controlArmIds.length ? ` · ${rev.controlArmIds.length} controls` : ""} · ${rev.repetitions ?? "?"} repetitions` },
        { label: "Stopping rule", value: rev.stoppingRule },
        { label: "Frozen", value: formatWhen(rev.createdAt) },
      ]} />
      <div className="space-y-1">
        <Kicker>Criteria{completed ? ` · run ${completed.runId.slice(0, 8)}` : ""}</Kicker>
        {completed ? <CriterionRows rev={rev} report={report} /> : (
          <ul className="space-y-0.5 text-meta text-fg/90">{rev.criteria.map((c, i) => <li key={i}>{c.metric} {c.scope === "every_file" ? "(every file) " : ""}{c.comparator} {c.threshold}</li>)}</ul>
        )}
        {verdict && <p className="text-meta text-muted">{verdict.detail}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {capabilities.enabled === false
          ? <UnavailableAction id="riemann-custom-run" label="Run" reason="The Riemann Lab is turned off on this host." />
          : <button type="button" disabled={action.phase === "working"} onClick={() => { void admit([rev]); }} className={buttonClass("primary", "sm")}>{latest ? "Reproduce (run this revision again)" : "Run this revision"}</button>}
        {siblings.length > 1 && <button type="button" disabled={action.phase === "working"} onClick={() => { void admit(siblings); }} className={buttonClass("subtle", "sm")}>Run every sweep point ({siblings.length})</button>}
        <button type="button" onClick={() => onClone(rev)} className={buttonClass("subtle", "sm")}>Clone into a new revision</button>
        <button type="button" disabled={action.phase === "working"} onClick={() => { void exportEvidence(); }} className={buttonClass("subtle", "sm")}>Export configuration and evidence</button>
        {completed && <button type="button" onClick={() => onReport(completed.runId)} className={buttonClass("subtle", "sm")}>Open the result in Compare →</button>}
      </div>
      {action.phase === "working" && <LoadingLine>{action.message}</LoadingLine>}
      {action.phase === "failed" && <Notice tone="error" title="Not done">{action.message}</Notice>}
      {action.phase === "done" && <Notice tone="info" announce="polite">{admitted ? admittedRunLine(action.message ?? "", admitted.count, admittedRun) : action.message}</Notice>}
      {runs.length > 0 && (
        <div className="space-y-1">
          <Kicker>Runs of this revision ({runs.length} among the latest runs)</Kicker>
          <ul className="space-y-0.5 font-mono text-meta">
            {runs.map((run) => <li key={run.runId} className="flex min-w-0 flex-wrap gap-2"><span className="text-fg/85">{run.runId.slice(0, 8)}</span><span className="text-muted">{run.state}</span><span className="text-muted">{formatWhen(run.updatedAt ?? null)}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

export function RiemannCustomResearch({ capabilities, lab, onReport, datasetStep, monitor }: {
  capabilities: CapabilitiesView; lab: RiemannLabState; onReport: (runId: string) => void; datasetStep: DatasetStepRenderer; monitor: React.ReactNode;
}) {
  const [form, setForm] = React.useState<CustomForm>(emptyForm);
  const [refresh, setRefresh] = React.useState(0);
  const [selected, setSelected] = React.useState<string | null>(null);
  const runsKey = lab.runs.phase === "ready" ? lab.runs.runs.map((run) => `${run.runId}:${run.state}`).join("|") : lab.runs.phase;
  const revisions = useCustomRevisions(true, `${runsKey}#${refresh}`);
  const list = revisions.phase === "ready" ? revisions.value : [];
  const current = list.find((r) => r.experimentRevisionId === selected) ?? list[0] ?? null;
  const clone = (rev: CustomRevision) => {
    setForm(formFromRevision(rev));
    if (typeof document !== "undefined") document.getElementById("riemann-custom-designer")?.scrollIntoView({ block: "start" });
  };
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 2xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]" data-riemann-custom>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        <header className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
          <Eyebrow>Research workbench · custom research</Eyebrow>
          <p className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-fg sm:text-xl">Your own question, on the Lab&apos;s registered methods.</p>
          <p className="mt-1 break-words text-meta text-muted">Name a hypothesis, choose a registered method, your data or bounded parameters, and the criteria that would decide it. The configuration is frozen with its SHA-256 before anything runs, the run goes through the same governed worker, and the verdict is computed from the verified report. It is your criterion: never a qualification of a frozen protocol, and it admits nothing.</p>
          <div className="mt-2 flex flex-wrap gap-1.5"><Tag hue="violet">user-defined criterion</Tag><Tag>registered operators only</Tag><Tag>no code, paths or expressions</Tag></div>
        </header>
        <Cell id="riemann-custom-designer" title="Define a custom experiment" hue={capabilities.enabled === false ? "neutral" : "accent"}
          meta={<StatusChip tone={capabilities.enabled === false ? "neutral" : "active"}>{capabilities.enabled === false ? "Riemann Lab off on this host" : "Frozen before it runs"}</StatusChip>}>
          <Designer form={form} setForm={setForm} capabilities={capabilities} datasetStep={datasetStep}
            onFrozen={(ids) => { setRefresh((n) => n + 1); setSelected(ids[0] ?? null); }} />
        </Cell>
      </div>
      <aside aria-label="Your custom revisions" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        <section aria-labelledby="riemann-custom-revisions" className="min-w-0 space-y-2 rounded-xl border border-line/80 bg-panel/70 p-3.5">
          <div id="riemann-custom-revisions"><Eyebrow>Your research revisions</Eyebrow></div>
          {revisions.phase === "loading" || revisions.phase === "idle" ? <LoadingLine>Reading the experiment revisions.</LoadingLine>
            : revisions.phase === "unreadable" ? <Notice tone="warning" title="Revisions could not be read">{revisions.reason}</Notice>
              : list.length === 0 ? <p className="text-meta text-muted">No custom revision yet on this installation. Freeze one with the designer; it appears here with its runs.</p> : (
                <ul className="max-h-[22rem] space-y-1 overflow-y-auto pr-1">
                  {list.map((rev) => (
                    <li key={rev.experimentRevisionId} className="min-w-0">
                      <button type="button" aria-pressed={current?.experimentRevisionId === rev.experimentRevisionId} onClick={() => setSelected(rev.experimentRevisionId)}
                        className={`focusable w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-left text-meta ${current?.experimentRevisionId === rev.experimentRevisionId ? "border-accent/70 bg-accent/5" : "border-line/80 hover:border-line-strong"}`}>
                        <span className="block font-mono text-accent">{rev.hypothesisId} <span className="text-muted">· {rev.experimentRevisionId.slice(0, 8)}</span></span>
                        <span className="block break-words text-fg">{rev.title}{pointLabel(rev)}</span>
                        <span className="block text-muted">{rev.method === "operator" ? `${rev.operatorId} operator` : "compression arms"}{rev.parentExperimentRevisionId ? ` · clone of ${rev.parentExperimentRevisionId.slice(0, 8)}` : ""} · {formatWhen(rev.createdAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
        </section>
        {current && (
          <section aria-label="Selected revision" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
            <RevisionDetail key={current.experimentRevisionId} rev={current} all={list} capabilities={capabilities} lab={lab} onReport={onReport} onClone={clone} />
          </section>
        )}
        {monitor}
      </aside>
    </div>
  );
}
