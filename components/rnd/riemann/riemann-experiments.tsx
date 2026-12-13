"use client";
import * as React from "react";
import { Segmented, Select, buttonClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice } from "@/components/ui/workbench";
import { FactList, Kicker, MonoBlock, StatusChip, UnavailableAction, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { Cell, Eyebrow, HUE_VAR, Meter, MiniWave, Tag, TechDetails, type Hue } from "@/components/rnd/riemann/riemann-instruments";
import { useCustomRevisions, useExperimentRevisions, usePreviews, useRawReports, useResultsIndex, useRunEvents } from "@/components/rnd/riemann/use-riemann-results";
import { HYPOTHESES, type Derivation, type Lane, type ResearchHypothesis } from "@/lib/riemann/research/hypotheses";
import { RESEARCH_TRANSFORM_IDS } from "@/lib/riemann/benchmarks/transforms";
import { H_CMP_2_ARMS, H_CMP_2_RULE } from "@/lib/riemann/benchmarks/h-cmp-2";
import { H_CMP_3_ARMS, H_CMP_3_RULE } from "@/lib/riemann/benchmarks/h-cmp-3-rule";
import { BUDGET_PROFILES } from "@/lib/riemann/limits";
import { RIEMANN_API_VERSION } from "@/lib/riemann/contracts";
import {
  EXPERIMENT_PURPOSES, MAX_REPETITIONS, PRODUCTION_ARM_IDS, RESEARCH_ARM_LEVELS, armLabel, artifactFamily, artifactTitle, buildExperimentRequest,
  buildProtocolExperimentRequest, expectedBaseline, generatorFamilies, researchArmId, type ExperimentPurpose, type ExperimentRequest,
  type ProtocolExperimentRequest, type ServerArtifact,
} from "@/lib/riemann/ui/bench";
import {
  describeRun, experimentRunTitle, formatBytes, formatBytesShort, formatProgress, formatWhen, isExperimentRun, isUserHypothesisRun, laneAvailability, newIdempotencyKey, stageText,
  type CapabilitiesView, type LaneView,
} from "@/lib/riemann/ui/view-model";
import { executionVerdict, headlineValue, hypothesisStatus, hypothesisVerdict, type ResultEntry } from "@/lib/riemann/ui/results";
import { executionTimeline, flowStages, heldOutLedger, requalificationRefusal, revisionFor, type ExperimentRevision, type FlowStage } from "@/lib/riemann/ui/experiment-flow";
import { compressionCharts, reportObject, shortArm } from "@/lib/riemann/ui/report-charts";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { RiemannCustomResearch } from "@/components/rnd/riemann/riemann-custom-research";
import { CUSTOM_RESEARCH_MODE } from "@/lib/riemann/custom-research";
import { offlineDispositionLabel, offlineFollowUps, offlineRecord } from "@/lib/riemann/research/h-crypto-2";
import { KeySpaceRecordedPanel } from "@/components/rnd/riemann/riemann-key-space";

/**
 * THE RESEARCH WORKBENCH (Experiments). A hypothesis rail on the left with each frozen question's status; for the open
 * hypothesis the ten-stage flow Question → Method → Data → Candidate → Controls → Parameters → Criteria → Budget →
 * Execution → Result, each stage linking to its own cell — the frozen question in serif, the method as a diagram, the
 * input set as waveform tiles, the arms as a constellation around the baseline, parameters as chips and the criteria as
 * formulas, budget gauges, the run's execution timeline from its own events, and the result with the EXECUTION and the
 * HYPOTHESIS verdicts kept apart. On the right: the frozen protocol, the held-out ledger and what can be done next.
 *
 * Only genuinely supported parameters are interactive, in the designer below the cells (the frozen hypothesis record
 * and each lane's own capabilities, lib/riemann/research/hypotheses.ts):
 *  - DATASET ARMS (H-CMP-1, H-CMP-2): dataset revision, arms within the lane's allowlist, repetitions, seed, purpose;
 *  - FROZEN PROTOCOL (H-ARITH-1, H-PRIM-1, H-SPEC-1): purpose, seed and budget only.
 * Either way the page previews exactly what will be sent, submits (POST /experiments, then /experiments/[id]/runs under
 * the previewed key) and watches the run. A lane not offered stays visible and disabled with the route's own reason; a
 * closed question (H-CRYPTO-1) says why it is closed and offers nothing to press. Every reading is a GET (results,
 * experiment revisions, the latest run's report and events, previews of its input files).
 */

export const DERIVATION_LABEL: Readonly<Record<Derivation, string>> = {
  existing_method: "Established method",
  conditional_algorithm_validation: "Conditional algorithm validation",
  rh_inspired_heuristic: "RH-inspired experiment",
  proof_derived: "Derived from a cited theorem",
  internal_lemma: "Internally proved · Independently AI-reviewed · Novelty unconfirmed",
};

const LANE_LABEL: Readonly<Record<Lane, string>> = { arithmetic: "Arithmetic", primality: "Primality", compression: "Compression", spectral: "Spectral", crypto: "Cryptography" };

const CONTRACT: Readonly<Record<Lane, { title: string; formula: string; eligibility: string }>> = {
  arithmetic: { title: "Theorem → finite method", formula: "|ψ(x) − x| < √x · log²(x) / (8π),  x ≥ 73.2", eligibility: "Correctness first: every certified enclosure must contain the exact value. Only then is cost compared, at identical certified output." },
  primality: { title: "Conditional algorithm validation", formula: "n prime ⇔ Miller test passes for all a < 2·ln²n  (under GRH)", eligibility: "Agreement with range-proven controls on every n. Each method is reported at its own assurance level, never mixed." },
  compression: { title: "Compression experiment", formula: "B(original) = B(restored)", eligibility: "Complete delivered bytes with every frame and parameter counted. A loss to plain Zstd is a recorded negative result." },
  spectral: { title: "Spectral research", formula: "signal → predictor → exact residual", eligibility: "Held-out total bytes against matched Fourier, DCT and linear predictors. Zero locations imply no predictive value by themselves." },
  crypto: { title: "Cryptography sandbox", formula: "Research primitive — not available for exports", eligibility: "Security obligations (specification, assumptions, attack analysis, review) before any performance figure. No randomness score produces a security badge." },
};

const PURPOSE_COPY: Readonly<Record<ExperimentPurpose, string>> = {
  development: "Development reads the train and development splits only. Repeat it as often as you like while you shape the question.",
  qualification: "Qualification reads the held-out split, which is meant to be read once. The server records every held-out access; a second qualification on the same revision is marked, and that holdout is no longer untouched.",
};

const INPUT_CLASS = "focusable min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 text-fg";

/**
 * Arm ids the designer offers: within the lane's own allowlist. H-CMP-2's lane admits exactly its frozen arm set
 * (lib/riemann/benchmarks/h-cmp-2.ts); H-CMP-1's admits the server's list when it sends one, else the closed set.
 */
function offeredArms(capabilities: CapabilitiesView, level: number, hypothesisId: string): { production: string[]; research: string[]; fixedLevel: boolean } {
  if (hypothesisId === "H-CMP-2") {
    return { production: H_CMP_2_ARMS.filter((arm) => !arm.startsWith("research:")), research: H_CMP_2_ARMS.filter((arm) => arm.startsWith("research:")), fixedLevel: true };
  }
  if (hypothesisId === "H-CMP-3") {
    return { production: H_CMP_3_ARMS.filter((arm) => !arm.startsWith("research:")), research: H_CMP_3_ARMS.filter((arm) => arm.startsWith("research:")), fixedLevel: true };
  }
  if (capabilities.arms) {
    return {
      production: capabilities.arms.filter((arm) => !arm.startsWith("research:")),
      research: capabilities.arms.filter((arm) => arm.startsWith("research:") && arm.endsWith(`@${level}`)),
      fixedLevel: false,
    };
  }
  return { production: [...PRODUCTION_ARM_IDS], research: RESEARCH_TRANSFORM_IDS.map((id) => researchArmId(id, level)), fixedLevel: false };
}

function DatasetStep({ lab, revisionId, onRevision, onData }: { lab: RiemannLabState; revisionId: string | null; onRevision: (id: string | null) => void; onData: () => void }) {
  const datasets = lab.datasets.phase === "ready" ? lab.datasets.items.filter((entry) => entry.latestRevision) : [];
  const [mode, setMode] = React.useState<"existing" | "create">("existing");
  const [label, setLabel] = React.useState("");
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [splitSeed, setSplitSeed] = React.useState("1");
  const [heldOut, setHeldOut] = React.useState("20");
  const [development, setDevelopment] = React.useState("20");
  const effectiveMode = datasets.length === 0 ? "create" : mode;
  const inputs = lab.inputs;
  const picked: ServerArtifact[] = inputs.filter((artifact) => chosen.includes(artifact.artifactId));
  const busy = lab.datasetAction.phase === "working";
  const families = generatorFamilies(lab.generators.phase === "ready" ? lab.generators.items : []);
  const toggle = (id: string) => setChosen((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  const create = async () => {
    const revision = await lab.createDatasetRevision(label, picked, { seed: splitSeed, heldOutFraction: Number(heldOut) / 100, developmentFraction: Number(development) / 100 });
    if (revision) { onRevision(revision.revisionId); setMode("existing"); }
  };
  if (lab.datasets.phase === "loading" || lab.datasets.phase === "idle") return <LoadingLine>Reading registered datasets.</LoadingLine>;
  return (
    <div className="space-y-2">
      {lab.datasets.phase === "unreadable" && <Notice tone="warning" title="Registered datasets could not be read">{lab.datasets.reason}</Notice>}
      {datasets.length > 0 && (
        <Segmented label="Dataset source" value={effectiveMode} onChange={setMode} options={[{ id: "existing", label: "Use a registered revision" }, { id: "create", label: "Create a revision from inputs" }]} />
      )}
      {effectiveMode === "existing" ? (
        <label className="flex min-w-0 flex-col gap-1 text-meta">
          <span className="font-semibold text-muted">Dataset revision</span>
          <Select size="sm" className="min-w-0" value={revisionId ?? ""} onChange={(event) => onRevision(event.currentTarget.value || null)}>
            <option value="">Choose a revision</option>
            {datasets.map((entry) => entry.latestRevision && (
              <option key={entry.latestRevision.revisionId} value={entry.latestRevision.revisionId}>
                {entry.label} · {entry.latestRevision.entries ?? "?"} inputs · frozen {formatWhen(entry.latestRevision.createdAt)}
              </option>
            ))}
          </Select>
          {(() => {
            const current = datasets.find((entry) => entry.latestRevision?.revisionId === revisionId)?.latestRevision;
            return current ? <span className="break-all font-mono text-muted">manifest SHA-256 {current.manifestSha256 ?? "not reported"}</span> : <span className="text-muted">The latest revision of each registered benchmark dataset.</span>;
          })()}
        </label>
      ) : inputs.length === 0 ? (
        <EmptyState title="No inputs to build a dataset from" action={<button type="button" onClick={onData} className={buttonClass("subtle", "sm")}>Add data on Data →</button>}>Create fixtures or upload files first; a dataset revision freezes a chosen set of them and their split.</EmptyState>
      ) : (
        <div className="space-y-2 rounded-lg border border-line/70 p-2.5">
          <label className="flex min-w-0 flex-col gap-1 text-meta">
            <span className="font-semibold text-muted">Dataset name</span>
            <input value={label} onChange={(event) => setLabel(event.currentTarget.value)} placeholder="e.g. integer sequences, round 1" className={INPUT_CLASS} />
          </label>
          <fieldset className="min-w-0">
            <legend className="text-meta font-semibold text-muted">Inputs ({picked.length} of {inputs.length} chosen)</legend>
            <ul className="mt-1 grid min-w-0 gap-1 md:grid-cols-2">
              {inputs.map((artifact) => (
                <li key={artifact.artifactId} className="min-w-0">
                  <label className="flex min-w-0 items-start gap-2 rounded-md border border-line/60 px-2 py-1.5 text-meta">
                    <input type="checkbox" checked={chosen.includes(artifact.artifactId)} onChange={() => toggle(artifact.artifactId)} className="mt-0.5" />
                    <span className="min-w-0"><span className="block break-words text-fg">{artifactTitle(artifact)}</span><span className="block text-muted">{artifactFamily(artifact, families)} · {formatBytes(artifact.byteLength)}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="grid min-w-0 gap-2 sm:grid-cols-3">
            <label className="flex min-w-0 flex-col gap-1 text-meta"><span className="font-semibold text-muted">Split seed</span><input value={splitSeed} onChange={(event) => setSplitSeed(event.currentTarget.value)} spellCheck={false} className={`${INPUT_CLASS} font-mono`} /></label>
            <label className="flex min-w-0 flex-col gap-1 text-meta"><span className="font-semibold text-muted">Held-out %</span><input type="number" min={0} max={90} value={heldOut} onChange={(event) => setHeldOut(event.currentTarget.value)} className={INPUT_CLASS} /></label>
            <label className="flex min-w-0 flex-col gap-1 text-meta"><span className="font-semibold text-muted">Development %</span><input type="number" min={0} max={90} value={development} onChange={(event) => setDevelopment(event.currentTarget.value)} className={INPUT_CLASS} /></label>
          </div>
          <p className="text-meta text-muted">Each input is its own source group, assigned to train, development or held-out by the seeded rule before any arm runs. The rest is train.</p>
          <p className="break-words text-meta text-muted">{`Sends POST /api/riemann/datasets (“${label.trim() || "unnamed"}”, purpose benchmark), then POST /api/riemann/datasets/<new dataset>/revisions with ${picked.length} ${picked.length === 1 ? "entry" : "entries"}, split seed ${splitSeed}, held-out ${heldOut}%, development ${development}%.`}</p>
          {lab.datasetAction.phase === "failed" && <Notice tone="error" title="No revision was frozen">{lab.datasetAction.message}</Notice>}
          {busy && <LoadingLine>{lab.datasetAction.message}</LoadingLine>}
          <button type="button" disabled={busy || picked.length === 0 || !label.trim()} onClick={() => { void create(); }} className={buttonClass("subtle", "sm")}>{busy ? "Freezing…" : "Register dataset and freeze revision"}</button>
        </div>
      )}
    </div>
  );
}

interface Frozen { readonly request: ExperimentRequest; readonly key: string }

function ComparisonDesigner({ hypothesis, capabilities, lab, onData, onReport }: { hypothesis: ResearchHypothesis; capabilities: CapabilitiesView; lab: RiemannLabState; onData: () => void; onReport: (runId: string) => void }) {
  const [revisionId, setRevisionId] = React.useState<string | null>(null);
  const [arms, setArms] = React.useState<string[]>(() => hypothesis.hypothesisId === "H-CMP-2" ? [H_CMP_2_RULE.baselineArm, H_CMP_2_RULE.candidateArm] : ["raw/v1", "zstd/v1@3"]);
  const [researchLevel, setResearchLevel] = React.useState<string>("3");
  const [repetitions, setRepetitions] = React.useState("5");
  const [seed, setSeed] = React.useState("1");
  const [purpose, setPurpose] = React.useState<ExperimentPurpose>("development");
  const [profileId, setProfileId] = React.useState(BUDGET_PROFILES[0].profileId);
  const [frozen, setFrozen] = React.useState<Frozen | null>(null);
  const offered = offeredArms(capabilities, Number(researchLevel), hypothesis.hypothesisId);
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setFrozen(null); };
  const toggleArm = (arm: string) => { setArms((current) => current.includes(arm) ? current.filter((entry) => entry !== arm) : [...current, arm]); setFrozen(null); };
  const built = buildExperimentRequest({ hypothesisId: hypothesis.hypothesisId, datasetRevisionId: revisionId, arms, repetitions: Number(repetitions), seed, purpose, profileId });
  const submitting = lab.experimentSubmit.phase === "working";
  return (
    <div className="space-y-3">
      <section className="space-y-2" aria-labelledby="riemann-step-dataset">
        <h3 id="riemann-step-dataset" className="text-sm font-semibold text-fg">1 · Dataset revision</h3>
        <DatasetStep lab={lab} revisionId={revisionId} onRevision={edit(setRevisionId)} onData={onData} />
      </section>
      <section className="space-y-2" aria-labelledby="riemann-step-arms">
        <h3 id="riemann-step-arms" className="text-sm font-semibold text-fg">2 · Arms</h3>
        <p className="text-meta text-muted">Every arm sees the same bytes under the same chunk size, one thread and a memory-to-memory boundary. Each other arm is paired file by file with the baseline the server chooses{expectedBaseline(arms) ? <> — here <span className="font-semibold text-fg/90">{armLabel(expectedBaseline(arms) as string)}</span></> : ""} (it prefers zstd/v1 L3, then L1, L9, raw/v1).</p>
        <div role="group" aria-label="Production arms" className="flex min-w-0 flex-wrap gap-1.5">
          {offered.production.map((arm) => (
            <label key={arm} className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-meta ${arms.includes(arm) ? "border-accent/60 text-fg" : "border-line text-muted"}`}>
              <input type="checkbox" checked={arms.includes(arm)} onChange={() => toggleArm(arm)} />{armLabel(arm)}
            </label>
          ))}
        </div>
        <div className="space-y-1.5 rounded-lg border border-line/70 p-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Kicker>Research transforms (before Zstd)</Kicker>
            {offered.fixedLevel
              ? <span className="text-meta text-muted">The lane&apos;s frozen arm set, all before zstd/v1 L3</span>
              : <Segmented label="Zstd level for research arms" value={researchLevel} onChange={edit(setResearchLevel)} options={RESEARCH_ARM_LEVELS.map((level) => ({ id: String(level), label: `L${level}` }))} />}
          </div>
          {offered.research.length === 0 ? <p className="text-meta text-muted">The server lists no research arm at this level.</p> : (
            <div role="group" aria-label="Research arms" className="grid min-w-0 gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {offered.research.map((arm) => (
                <label key={arm} className={`flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-meta ${arms.includes(arm) ? "border-accent/60 text-fg" : "border-line text-muted"}`}>
                  <input type="checkbox" checked={arms.includes(arm)} onChange={() => toggleArm(arm)} /><span className="min-w-0 break-words">{armLabel(arm)}</span>
                </label>
              ))}
            </div>
          )}
          <p className="text-meta text-muted">Research arms are counted in a separate envelope whose every byte is included; they never become a production codec.</p>
        </div>
      </section>
      <section className="space-y-2" aria-labelledby="riemann-step-plan">
        <h3 id="riemann-step-plan" className="text-sm font-semibold text-fg">3 · Trials and purpose</h3>
        <div className="grid min-w-0 gap-2 sm:grid-cols-3">
          <label className="flex min-w-0 flex-col gap-1 text-meta"><span className="font-semibold text-muted">Timed repetitions per file and arm</span><input type="number" min={1} max={MAX_REPETITIONS} value={repetitions} onChange={(event) => edit(setRepetitions)(event.currentTarget.value)} className={INPUT_CLASS} /></label>
          <label className="flex min-w-0 flex-col gap-1 text-meta"><span className="font-semibold text-muted">Order and bootstrap seed</span><input value={seed} onChange={(event) => edit(setSeed)(event.currentTarget.value)} spellCheck={false} className={`${INPUT_CLASS} font-mono`} /></label>
          <label className="flex min-w-0 flex-col gap-1 text-meta">
            <span className="font-semibold text-muted">Resource budget</span>
            <Select size="sm" className="min-w-0" value={profileId} onChange={(event) => edit(setProfileId)(event.currentTarget.value)}>
              {BUDGET_PROFILES.map((profile) => <option key={profile.profileId} value={profile.profileId}>{profile.label} ({profile.threads} threads, {String(profile.maxRssBytes / BigInt(1048576))} MiB, {profile.maxElapsedSeconds} s)</option>)}
            </Select>
          </label>
        </div>
        <Segmented label="Purpose" value={purpose} onChange={edit(setPurpose)} options={EXPERIMENT_PURPOSES.map((id) => ({ id, label: id === "development" ? "Development" : "Qualification (held-out, once)" }))} />
        <p className="text-meta text-muted">{PURPOSE_COPY[purpose]}</p>
      </section>
      <section className="space-y-2" aria-labelledby="riemann-step-send">
        <h3 id="riemann-step-send" className="text-sm font-semibold text-fg">4 · Preview and submit</h3>
        {!built.ok && <ul className="list-disc pl-4 text-meta text-warm">{built.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        <div className="flex flex-wrap items-start gap-3">
          {built.ok
            ? <button type="button" onClick={() => setFrozen({ request: built.request, key: newIdempotencyKey() })} className={buttonClass("subtle", "sm")}>Preview frozen request</button>
            : <UnavailableAction id="riemann-preview-experiment" label="Preview frozen request" reason="Complete the steps above first." />}
          {frozen
            ? <button type="button" disabled={submitting} onClick={() => { void lab.submitExperiment(frozen.request, frozen.key); }} className={buttonClass("primary", "sm")}>{submitting ? "Submitting…" : "Submit governed run"}</button>
            : <UnavailableAction id="riemann-submit-experiment" label="Submit governed run" reason="Preview the frozen request first; that preview is exactly what is sent." />}
        </div>
        {frozen && (
          <div className="space-y-1.5">
            <p role="status" className="sr-only">Experiment request frozen. Review it below, then press Submit governed run.</p>
            <Kicker>Exactly what Submit sends</Kicker>
            <MonoBlock label="Frozen experiment request">{`POST /api/riemann/experiments\n\n${JSON.stringify(frozen.request, null, 2)}\n\nthen POST /api/riemann/experiments/<registered revision>/runs\nIdempotency-Key: ${frozen.key}\n\n${JSON.stringify({ apiVersion: RIEMANN_API_VERSION }, null, 2)}`}</MonoBlock>
            <p className="text-meta text-muted">The server freezes the providers, recipe and baseline at registration. One governed CPU job runs in the shared lane; nothing runs before you press Submit.</p>
          </div>
        )}
        {lab.experimentSubmit.phase === "failed" && <Notice tone="error" title="Not submitted">{lab.experimentSubmit.message}</Notice>}
        {submitting && <LoadingLine>{lab.experimentSubmit.message}</LoadingLine>}
      </section>
      <ExperimentRunMonitor lab={lab} capabilities={capabilities} onReport={onReport} />
    </div>
  );
}

/** The watched experiment run (either lane kind): state, stage, progress in its own unit, cancel, and its report. */
function ExperimentRunMonitor({ lab, capabilities, onReport }: { lab: RiemannLabState; capabilities: CapabilitiesView; onReport: (runId: string) => void }) {
  const watched = lab.watched;
  const run = watched?.run ?? null;
  // A custom run's own U- hypothesis: its title from the frozen revision configuration (GET /api/riemann/experiments).
  const user = Boolean(run && isUserHypothesisRun(run));
  const custom = useCustomRevisions(user, user ? run?.runId ?? null : null);
  if (!watched || !(lab.experimentSubmit.result === watched.runId || (run && isExperimentRun(run)))) return null;
  const display = run ? describeRun(run) : null;
  const revision = user && custom.phase === "ready" ? custom.value.find((r) => r.experimentRevisionId === run?.experimentRevisionId) ?? null : null;
  return (
    <section aria-labelledby="riemann-step-run" className="space-y-2 rounded-lg border border-line bg-panel-2/30 p-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id="riemann-step-run" className="min-w-0 break-words text-sm font-semibold text-fg">{experimentRunTitle(run, revision?.title || null)}</h3>
        {display ? <StatusChip tone={display.tone} live>{display.label}</StatusChip> : <StatusChip tone="neutral" live>Reading</StatusChip>}
        {display?.cancellable && <button type="button" onClick={() => { void lab.cancelRun(watched.runId); }} className={buttonClass("danger", "xs", "ml-auto")}>Request cancellation</button>}
      </div>
      {watched.connection === "lost" && <Notice tone="warning" title="Connection lost">{watched.reason}</Notice>}
      {watched.connection === "missing" && <Notice tone="warning" title="Run not found">{watched.reason}</Notice>}
      {lab.cancelMessage && <Notice tone="info" announce="polite">{lab.cancelMessage}</Notice>}
      {run && display && (
        <>
          <p className="text-meta text-fg/90">{display.sentence}</p>
          {(run.state === "queued" || run.state === "requested") && capabilities.laneNote && <p className="text-meta text-muted">Why it may wait: {capabilities.laneNote}</p>}
          <FactList rows={[
            { label: "Stage", value: stageText(run) },
            { label: "Progress", value: formatProgress(run) },
            { label: "Run ID", value: run.runId, mono: true },
            { label: "Events recorded", value: String(watched.events.length) },
          ]} />
          {run.reason && <Notice tone={run.state === "refused" ? "refusal" : "error"} announce="none" title={run.reason.code}>{run.reason.message}</Notice>}
          {run.state === "completed" && <button type="button" onClick={() => onReport(run.runId)} className={buttonClass("primary", "sm")}>Open the report in Compare →</button>}
        </>
      )}
    </section>
  );
}

interface FrozenProtocol { readonly request: ProtocolExperimentRequest; readonly key: string }

/** The chosen purpose in the protocol's own words (its scopes, verbatim), with what a qualification costs. */
function protocolPurposeCopy(purpose: ExperimentPurpose, lane: LaneView): string {
  const protocol = lane.protocol;
  if (purpose === "development") return `${protocol?.developmentScope ?? "Development reads the protocol's development scope only."} Repeat it as often as you like while you study the method; it is not a qualification.`;
  return `${protocol?.heldOutScope ?? "Qualification reads the protocol's held-out scope."} The held-out data is meant to be read once: the server records the access, a second qualification is marked, and that holdout is no longer untouched. Run it only when the development result has settled every choice.`;
}

/** A frozen-protocol lane: the protocol is fixed, so only purpose, seed and budget are chosen before the preview. */
function ProtocolDesigner({ hypothesis, lane, capabilities, lab, onReport }: { hypothesis: ResearchHypothesis; lane: LaneView; capabilities: CapabilitiesView; lab: RiemannLabState; onReport: (runId: string) => void }) {
  const [purpose, setPurpose] = React.useState<ExperimentPurpose>("development");
  const [seed, setSeed] = React.useState("1");
  const [profileId, setProfileId] = React.useState(BUDGET_PROFILES[0].profileId);
  const [frozen, setFrozen] = React.useState<FrozenProtocol | null>(null);
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setFrozen(null); };
  const built = buildProtocolExperimentRequest({ hypothesisId: hypothesis.hypothesisId, purpose, seed, profileId });
  const submitting = lab.experimentSubmit.phase === "working";
  const idBase = `riemann-protocol-${hypothesis.hypothesisId.toLowerCase()}`;
  return (
    <div className="space-y-3">
      <section className="space-y-2" aria-labelledby={`${idBase}-protocol`}>
        <h3 id={`${idBase}-protocol`} className="text-sm font-semibold text-fg">1 · The frozen protocol</h3>
        <p className="break-words text-meta text-fg/90">{lane.protocol?.summary ?? "The capabilities route offers this lane without a protocol summary; the protocol is the one frozen in the hypothesis above."}</p>
        <ul className="list-disc space-y-0.5 pl-4 text-meta text-fg/90">
          <li className="break-words">{lane.protocol?.developmentScope ?? "Development scope: not reported by the capabilities route."}</li>
          <li className="break-words">{lane.protocol?.heldOutScope ?? "Held-out scope: not reported by the capabilities route."}</li>
        </ul>
        <p className="text-meta text-muted">Grids, samples, families and the verdict rule are part of the protocol. Nothing here changes them; a change would be a new hypothesis version.</p>
      </section>
      <section className="space-y-2" aria-labelledby={`${idBase}-plan`}>
        <h3 id={`${idBase}-plan`} className="text-sm font-semibold text-fg">2 · Purpose, seed and budget</h3>
        <Segmented label="Purpose" value={purpose} onChange={edit(setPurpose)} options={EXPERIMENT_PURPOSES.map((id) => ({ id, label: id === "development" ? "Development" : "Qualification (held-out, once)" }))} />
        <p className="text-meta text-muted">{protocolPurposeCopy(purpose, lane)}</p>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1 text-meta">
            <label htmlFor={`${idBase}-seed`} className="font-semibold text-muted">Seed</label>
            <input id={`${idBase}-seed`} aria-describedby={`${idBase}-seed-help`} value={seed} onChange={(event) => edit(setSeed)(event.currentTarget.value)} spellCheck={false} className={`${INPUT_CLASS} font-mono`} />
            <span id={`${idBase}-seed-help`} className="text-muted">Recorded with the run. Where the protocol samples, the same seed draws the same sample.</span>
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-meta">
            <label htmlFor={`${idBase}-budget`} className="font-semibold text-muted">Resource budget</label>
            <Select id={`${idBase}-budget`} size="sm" className="min-w-0" value={profileId} onChange={(event) => edit(setProfileId)(event.currentTarget.value)}>
              {BUDGET_PROFILES.map((profile) => <option key={profile.profileId} value={profile.profileId}>{profile.label} ({profile.threads} threads, {String(profile.maxRssBytes / BigInt(1048576))} MiB, {profile.maxElapsedSeconds} s)</option>)}
            </Select>
          </div>
        </div>
      </section>
      <section className="space-y-2" aria-labelledby={`${idBase}-send`}>
        <h3 id={`${idBase}-send`} className="text-sm font-semibold text-fg">3 · Preview and submit</h3>
        {!built.ok && <ul className="list-disc pl-4 text-meta text-warm">{built.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        <div className="flex flex-wrap items-start gap-3">
          {built.ok
            ? <button type="button" onClick={() => setFrozen({ request: built.request, key: newIdempotencyKey() })} className={buttonClass("subtle", "sm")}>Preview frozen request</button>
            : <UnavailableAction id={`${idBase}-preview`} label="Preview frozen request" reason="Fix the fields above first." />}
          {frozen
            ? <button type="button" disabled={submitting} onClick={() => { void lab.submitExperiment(frozen.request, frozen.key); }} className={buttonClass("primary", "sm")}>{submitting ? "Submitting…" : "Submit governed run"}</button>
            : <UnavailableAction id={`${idBase}-submit`} label="Submit governed run" reason="Preview the frozen request first; that preview is exactly what is sent." />}
        </div>
        {frozen && (
          <div className="space-y-1.5">
            <p role="status" className="sr-only">Experiment request frozen. Review it below, then press Submit governed run.</p>
            <Kicker>Exactly what Submit sends</Kicker>
            <MonoBlock label="Frozen experiment request">{`POST /api/riemann/experiments\n\n${JSON.stringify(frozen.request, null, 2)}\n\nthen POST /api/riemann/experiments/<registered revision>/runs\nIdempotency-Key: ${frozen.key}\n\n${JSON.stringify({ apiVersion: RIEMANN_API_VERSION }, null, 2)}`}</MonoBlock>
            <p className="text-meta text-muted">{frozen.request.purpose === "qualification" ? "This reads the held-out scope. The server records the access when the run is admitted." : "This reads the development scope only."} One governed CPU job runs in the shared lane; nothing runs before you press Submit.</p>
          </div>
        )}
        {lab.experimentSubmit.phase === "failed" && <Notice tone="error" title="Not submitted">{lab.experimentSubmit.message}</Notice>}
        {submitting && <LoadingLine>{lab.experimentSubmit.message}</LoadingLine>}
      </section>
      <ExperimentRunMonitor lab={lab} capabilities={capabilities} onReport={onReport} />
    </div>
  );
}

// ── The workbench ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The reader's question for each frozen hypothesis (presentation copy; the frozen statement is in cell 01). */
const QUESTION: Readonly<Record<string, string>> = {
  "H-ARITH-1": "Does the Schoenfeld bound certify an interval containing ψ(x) — and at what width and cost against computing ψ(x) exactly?",
  "H-PRIM-1": "Does Miller's test with Bach's witness bound 2·ln²n agree with established truth at every bit length, and at what cost?",
  "H-CMP-1": "Do reversible byte transforms before Zstd shrink structured data, counted as complete delivered bytes?",
  "H-CMP-2": "Can a budgeted per-file transform choice beat plain zstd on real audio — without ever losing badly?",
  "H-CMP-3": "Does that result hold on fresh audio, and does the native kernel make it at least twice as fast with identical bytes?",
  "H-SPEC-1": "Does a predictor built on ζ-zero ordinates beat matched ordinary bases on signal families?",
  "H-CRYPTO-1": "Is an RH-inspired cipher idea worth a security analysis? Kept as a hypothesis; closed without a construction.",
  "H-ZK-1": "Do zeta-function and field invariants predict lattice attacks beyond the strongest conventional screening?",
  "H-ZK-2": "Could exact smoothing parameters of ideal lattices tighten Ring-LWE error widths? Rejected before any measurement.",
  "H-ZK-3P": "How fast does the class-group walk behind the ERH-conditional Ideal-SVP self-reduction actually mix?",
  "H-ZK-4": "Do distinct secret keys give distinct public keys for every published CSIDH-family parameter set?",
  "H-ZK-5": "What does the injectivity certificate buy: a meet-in-the-middle theorem, a cheaper key space, a perfectly binding commitment?",
  "H-PQ-1": "Can low-memory ML-DSA signing expand the public matrix once for several candidates, with byte-identical signatures, and is it faster?",
  "H-MIKE-1": "The frozen investigation of MIKE. Discontinued by the owner before any verdict.",
  "EF-A": "Can a proved stopping test replace the heuristic window in PARI's quadclassunit, with identical output and negligible cost, and what does it prove under the Dirichlet-GRH proof alone?",
  "H-NQR-1": "Where does the search for the least quadratic non-residue actually stop, against the GRH bound (log q)² that certifies its stop?",
  "H-GAP-1": "How far is the next prime, against the RH windows (22/25)·√x·log x and the one derived here from Schoenfeld's bound?",
  "H-APR-1": "Where does the least prime in a progression actually fall, against the GRH bound (φ(q)·log q)²?",
};
const RAIL_SUMMARY: Readonly<Record<string, string>> = {
  "H-NQR-1": "A certified stop for the least quadratic non-residue",
  "H-GAP-1": "Certified windows for the next prime under RH",
  "H-APR-1": "A certified stop for the least prime in a progression",
  "H-ARITH-1": "Certify an interval containing ψ(x) from the Schoenfeld bound",
  "H-PRIM-1": "Miller's test with Bach's witness bound 2·ln²n is deterministic",
  "H-CMP-1": "Reversible byte transforms before zstd shrink structured data",
  "H-CMP-2": "Adaptive per-file transform choice on real PCM audio",
  "H-CMP-3": "Fresh held-out audio, and the native kernel's encode speed",
  "H-SPEC-1": "A ζ-ordinate basis predicts signals better than matched bases",
  "H-CRYPTO-1": "RH-inspired cipher idea, kept as a hypothesis",
  "H-ZK-1": "Zeta and field invariants against lattice attacks (toy sizes)",
  "H-ZK-2": "Exact ideal-lattice smoothing: rejected before measurement",
  "H-ZK-3P": "H-ZK-3′: calibration of the class-group walk's mixing",
  "H-ZK-4": "Key-space injectivity certificates (Theorem T)",
  "H-ZK-5": "Certificate-driven key spaces: MITM, cost, commitment",
  "H-PQ-1": "Amortised matrix expansion in low-memory ML-DSA signing",
  "H-MIKE-1": "Investigation of MIKE: discontinued, no verdict",
  "EF-A": "A certified stopping test for PARI's quadclassunit (recorded offline)",
};

/** The frozen decision criteria, written as formulas (the rule's own constants where code holds them). */
function criteriaOf(hypothesisId: string): { label: string; formula: string }[] {
  const r = H_CMP_2_RULE;
  switch (hypothesisId) {
    case "H-CMP-2": return [
      { label: "(A) aggregate", formula: `Σ_f A_f ≤ ${(r.aggregateMaxPercent / 100).toFixed(2)} · Σ_f Z_f` },
      { label: "(B) worst file", formula: `A_f − Z_f ≤ max(⌈Z_f / ${r.perFileRelativeDivisor}⌉, ${r.perFileAbsoluteAllowanceBytes}) ∀ f` },
      { label: "restoration", formula: "every file byte-exact · SHA-256 + independent decoder" },
    ];
    case "H-CMP-3": return [
      { label: "(S) size", formula: `H-CMP-2 (A) and (B) on fresh held-out files` },
      { label: "(L) latency", formula: `Σ_f n_f / Σ_f t_f ≤ ${(H_CMP_3_RULE.latencyAggregateMaxPercent / 100).toFixed(2)} (${Math.round(H_CMP_3_RULE.confidence * 100)}% interval) · n_f < t_f ∀ f` },
      { label: "(C) conformance", formula: "native artifact = TypeScript artifact, byte for byte" },
    ];
    case "H-CMP-1": return [{ label: "restoration", formula: "B(original) = B(restored) on every trial" }, { label: "finding", formula: "paired 95% interval of A / Z excludes 1" }];
    case "H-ARITH-1": return [{ label: "enclosure", formula: "ψ(x) ∈ [x − B(x), x + B(x)]" }, { label: "bound", formula: "B(x) = √x · log²x / (8π),  x ≥ 73.2" }];
    case "H-PRIM-1": return [{ label: "Miller–Bach", formula: "n prime ⇔ test passes ∀ a < 2 · ln² n  (GRH)" }, { label: "agreement", formula: "answer(n) = established truth  ∀ n" }];
    case "H-SPEC-1": return [{ label: "per family", formula: "Σ held-out ζ bytes < Σ bytes of every matched control" }, { label: "selection", formula: "(k, B) chosen on development only" }];
    case "H-NQR-1": return [{ label: "certified stop", formula: "n(q) < (log q)²  ∀ prime q ≥ 5  (GRH, LLS Cor. 1.1)" }, { label: "independent check", formula: "a^((q−1)/2) ≡ 1 ∀ a < n(q),  n(q)^((q−1)/2) ≡ −1" }];
    case "H-GAP-1": return [{ label: "window", formula: "∃ prime ∈ [x, x + (22/25)·√x·log x]  ∀ x ≥ 4  (RH, CMS Thm 5)" }, { label: "derived", formula: "h ≥ B(x) + B(x+h) + log(x+h)·N(x,h) ⇒ ∃ prime ∈ (x, x+h]" }];
    case "H-APR-1": return [{ label: "certified stop", formula: "P(a, q) ≤ (φ(q)·log q)²  ∀ q > 3, gcd(a, q) = 1  (GRH, LLS Cor. 1.2)" }, { label: "exact", formula: "P(a, q) prime and ≡ a (mod q)" }];
    default: return [];
  }
}

function HypothesisRail({ statuses, current, onHypothesis }: { statuses: ReadonlyMap<string, ReturnType<typeof hypothesisStatus>>; current: string; onHypothesis: (id: string) => void }) {
  return (
    <nav aria-label="Hypotheses" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2">
      <Eyebrow className="px-1">Hypotheses</Eyebrow>
      <button type="button" aria-pressed={current === CUSTOM_RESEARCH_MODE} onClick={() => onHypothesis(CUSTOM_RESEARCH_MODE)}
        className={`focusable w-full min-w-0 rounded-xl border border-dashed px-3 py-2.5 text-left transition ${current === CUSTOM_RESEARCH_MODE ? "border-accent/70 bg-accent/5" : "border-line-strong/80 bg-panel/40 hover:border-line-strong"}`}>
        <span className="block font-mono text-meta text-accent">U-… <span className="font-sans uppercase tracking-[0.14em] text-muted">Custom research</span></span>
        <span className="mt-0.5 block break-words text-meta text-fg">Your own hypothesis on registered methods, data and criteria</span>
        <span className="mt-1.5 flex min-w-0 flex-wrap gap-1"><Tag hue="violet">user-defined</Tag><Tag>never a qualification</Tag></span>
      </button>
      <ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
        {HYPOTHESES.map((h) => {
          const status = statuses.get(h.hypothesisId);
          const on = h.hypothesisId === current;
          const closed = h.lane === "crypto" || offlineRecord(h.hypothesisId) !== null;
          const headline = status?.latest?.headline[0];
          return (
            <li key={h.hypothesisId} className="min-w-0">
              <button type="button" aria-pressed={on} onClick={() => onHypothesis(h.hypothesisId)}
                className={`focusable w-full min-w-0 rounded-xl border px-3 py-2.5 text-left transition ${on ? "border-accent/70 bg-accent/5 shadow-[0_0_0_1px_rgba(34,204,255,0.25)]" : "border-line/80 bg-panel/60 hover:border-line-strong"}`}>
                <span className="block font-mono text-meta text-accent">{h.hypothesisId} <span className="font-sans uppercase tracking-[0.14em] text-muted">{LANE_LABEL[h.lane]}</span></span>
                <span className="mt-0.5 block break-words text-meta text-fg">{RAIL_SUMMARY[h.hypothesisId] ?? h.statement}</span>
                <span className="mt-1.5 flex min-w-0 flex-wrap gap-1">
                  <Tag>{DERIVATION_LABEL[h.derivation]}</Tag>
                  {closed ? <Tag>{offlineRecord(h.hypothesisId)?.disposition === "recorded" ? "recorded offline · no Lab lane" : offlineRecord(h.hypothesisId)?.disposition === "incomplete" ? "incomplete · no verdict" : "closed · no experiment"}</Tag> :<Tag hue={status?.latest ? "accent" : "neutral"}>{status?.line ?? "reading"}</Tag>}
                  {status?.verdict && <Tag hue={status.verdict.tone === "good" ? "good" : status.verdict.tone === "bad" ? "danger" : status.verdict.tone === "waiting" ? "warm" : "neutral"}>{status.verdict.label}{headline ? ` · ${headlineValue(headline)}` : ""}</Tag>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="px-1 text-meta leading-snug text-muted">Every hypothesis is frozen before its experiment. A refused run never counts as a result.</p>
    </nav>
  );
}

const STAGE_TONE: Readonly<Record<FlowStage["state"], string>> = {
  frozen: "border-brand-violet/70 text-[#c4b5fd]", open: "border-accent/70 text-accent", done: "border-good/70 text-good bg-good/10",
  refused: "border-danger/70 text-danger", closed: "border-line text-muted opacity-60", pending: "border-line-strong text-muted",
};

function FlowRibbon({ stages }: { stages: readonly FlowStage[] }) {
  const groups: [string, number, number, Hue][] = [["Hypothesis & design · frozen before data", 0, 8, "violet"], ["Execution · governed worker", 8, 9, "accent"], ["Results", 9, 10, "good"]];
  return (
    <nav aria-label="Research flow" className="min-w-0">
      <div className="hidden min-w-0 grid-cols-10 gap-1 lg:grid" aria-hidden>
        {groups.map(([label, from, to, hue]) => (
          <p key={label} className="border-t-2 pt-1 text-2xs font-semibold uppercase tracking-[0.14em]" style={{ gridColumn: `${from + 1} / ${to + 1}`, borderColor: HUE_VAR[hue], color: HUE_VAR[hue] }}>{label}</p>
        ))}
      </div>
      <ol className="mt-2 grid min-w-0 grid-cols-5 gap-x-1 gap-y-3 lg:grid-cols-10">
        {stages.map((stage, index) => (
          <li key={stage.id} className="relative min-w-0 text-center">
            {index > 0 && <span aria-hidden className="absolute right-1/2 top-[18px] hidden h-px w-full bg-line-strong/60 lg:block" />}
            <a href={`#riemann-cell-${stage.id}`} className="focusable relative inline-flex flex-col items-center gap-1 rounded-lg px-1 text-center">
              <span className={`grid h-9 w-9 place-items-center rounded-full border-2 bg-bg font-serif text-base italic ${STAGE_TONE[stage.state]}`} aria-hidden>{stage.glyph}</span>
              <span className="text-meta font-semibold text-fg">{stage.label}</span>
              <span className="max-w-[7.5rem] break-words text-[10.5px] leading-tight text-muted">{stage.sub}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A left → branches → right method diagram, laid out at its measured width. */
function MethodDiagram({ input, branches, output, highlight }: { input: [string, string]; branches: readonly string[]; output: [string, string]; highlight: string | null }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(560);
  const shown = branches.slice(0, 6);
  const more = branches.length - shown.length;
  const rows = shown.length + (more > 0 ? 1 : 0);
  const height = Math.max(120, rows * 26 + 28);
  const boxW = Math.min(150, Math.max(96, width * 0.24));
  const midW = Math.min(190, Math.max(110, width * 0.3));
  const midX = (width - midW) / 2;
  const outX = width - boxW - 2;
  const cy = height / 2;
  const rowY = (i: number) => 16 + i * 26 + (height - 16 - rows * 26) / 2;
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`Method: ${input[0]} → ${branches.join(", ")} → ${output[0]}`}>
        <rect x={2} y={cy - 20} width={boxW} height={40} rx={8} fill="rgba(34,204,255,0.08)" stroke="var(--color-accent)" />
        <text x={2 + boxW / 2} y={cy - 3} fontSize={11.5} textAnchor="middle" fill="var(--color-fg)">{input[0]}</text>
        <text x={2 + boxW / 2} y={cy + 12} fontSize={10} textAnchor="middle" fill="var(--color-muted)">{input[1]}</text>
        {shown.map((branch, i) => {
          const y = rowY(i) + 10;
          const on = branch === highlight;
          return (
            <g key={branch}>
              <path d={`M${2 + boxW} ${cy} C ${midX - 20} ${cy}, ${midX - 30} ${y}, ${midX} ${y}`} fill="none" stroke={on ? "var(--color-accent)" : "var(--color-brand-violet)"} strokeOpacity={on ? 1 : 0.5} />
              <path d={`M${midX + midW} ${y} C ${outX - 30} ${y}, ${outX - 20} ${cy}, ${outX} ${cy}`} fill="none" stroke={on ? "var(--color-accent)" : "var(--color-brand-violet)"} strokeOpacity={on ? 1 : 0.35} />
              <rect x={midX} y={y - 10} width={midW} height={20} rx={5} fill={on ? "rgba(34,204,255,0.12)" : "rgba(10,16,48,0.9)"} stroke={on ? "var(--color-accent)" : "var(--color-line-strong)"} />
              <text x={midX + 8} y={y + 4} fontSize={10.5} fill={on ? "var(--color-fg)" : "var(--color-muted)"}>{branch.length > 30 ? `${branch.slice(0, 29)}…` : branch}</text>
            </g>
          );
        })}
        {more > 0 && <text x={midX + 8} y={rowY(shown.length) + 14} fontSize={10.5} fill="var(--color-muted)">+ {more} more</text>}
        <rect x={outX} y={cy - 20} width={boxW} height={40} rx={8} fill="rgba(44,239,199,0.06)" stroke="var(--color-good)" />
        <text x={outX + boxW / 2} y={cy - 3} fontSize={11.5} textAnchor="middle" fill="var(--color-fg)">{output[0]}</text>
        <text x={outX + boxW / 2} y={cy + 12} fontSize={10} textAnchor="middle" fill="var(--color-muted)">{output[1]}</text>
      </svg>
    </div>
  );
}

function methodOf(hypothesis: ResearchHypothesis, revision: ExperimentRevision | null): { input: [string, string]; branches: string[]; output: [string, string]; highlight: string | null; note: string } {
  switch (hypothesis.lane) {
    case "compression": {
      const arms = revision?.arms.filter((a) => a.startsWith("research:")) ?? (hypothesis.hypothesisId === "H-CMP-2" ? H_CMP_2_ARMS.filter((a) => a.startsWith("research:")) : RESEARCH_TRANSFORM_IDS.map((id) => researchArmId(id, 3)));
      const candidate = hypothesis.hypothesisId === "H-CMP-2" ? shortArm(H_CMP_2_RULE.candidateArm) : null;
      return { input: ["source file", "exact bytes"], branches: arms.map(shortArm), output: ["zstd → ZRE", "complete bytes counted"], highlight: candidate, note: hypothesis.candidate };
    }
    case "arithmetic": return { input: ["x grid", "frozen checkpoints"], branches: ["Schoenfeld enclosure (interval)", "exact ψ(x) by sieve (control)"], output: ["contains?", "then width and cost"], highlight: "Schoenfeld enclosure (interval)", note: hypothesis.candidate };
    case "primality": return { input: ["n by bit length", "5 input classes"], branches: ["Miller–Bach (a < 2 ln²n)", "range-proven base sets", "20-round probabilistic", "established truth"], output: ["agreement", "then cost per band"], highlight: "Miller–Bach (a < 2 ln²n)", note: hypothesis.candidate };
    case "spectral": return { input: ["signal family", "synthetic + control"], branches: ["ζ-ordinate basis", "DCT", "Fourier", "LPC", "random frequencies", "no predictor / raw-zstd"], output: ["residual + zstd", "total stream bytes"], highlight: "ζ-ordinate basis", note: hypothesis.candidate };
    default: return { input: ["—", ""], branches: [], output: ["—", ""], highlight: null, note: hypothesis.candidate };
  }
}

/** The arms around their baseline: candidate highlighted, production controls and research transforms by hue. */
function ArmConstellation({ arms, baseline, candidate }: { arms: readonly string[]; baseline: string | null; candidate: string | null }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(480);
  const others = arms.filter((a) => a !== baseline);
  if (width < 420 || others.length === 0) {
    return (
      <div ref={ref} className="flex min-w-0 flex-wrap gap-1.5">
        {baseline && <Tag hue="warm">baseline {shortArm(baseline)}</Tag>}
        {others.map((arm) => <Tag key={arm} hue={arm === candidate ? "accent" : arm.startsWith("research:") ? "violet" : "neutral"}>{arm === candidate ? `candidate ${shortArm(arm)}` : shortArm(arm)}</Tag>)}
      </div>
    );
  }
  const height = 250;
  const cx = width / 2;
  const cy = height / 2 + 6;
  const r = Math.min(width * 0.26, 96);
  const ordered = [...others].sort((a, b) => (a === candidate ? -1 : b === candidate ? 1 : Number(a.startsWith("research:")) - Number(b.startsWith("research:"))));
  return (
    <div ref={ref} className="min-w-0">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block" role="img" aria-label={`${arms.length} arms around the baseline ${baseline ?? "not named"}${candidate ? `; candidate ${candidate}` : ""}`}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--color-line-strong)" strokeDasharray="2 4" />
        <circle cx={cx} cy={cy} r={r * 0.42} fill="none" stroke="var(--color-line)" />
        {ordered.map((arm, i) => {
          const angle = -Math.PI / 2 + (i / ordered.length) * Math.PI * 2;
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;
          const isCand = arm === candidate;
          const fill = isCand ? "var(--color-accent)" : arm.startsWith("research:") ? "var(--color-brand-violet)" : "var(--color-muted)";
          const right = Math.cos(angle) >= -0.05;
          return (
            <g key={arm}>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke={fill} strokeOpacity={0.18} />
              <circle cx={x} cy={y} r={isCand ? 7 : 4.5} fill={fill} stroke="var(--color-bg)" strokeWidth={2} />
              <text x={x + (right ? 9 : -9)} y={y + 3.5} fontSize={isCand ? 11 : 10} fontWeight={isCand ? 650 : 400} textAnchor={right ? "start" : "end"} fill={isCand ? "var(--color-fg)" : "var(--color-muted)"}>{isCand ? `candidate ${shortArm(arm)}` : shortArm(arm)}</text>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={16} fill="rgba(232,196,127,0.12)" stroke="var(--color-warm)" strokeWidth={1.5} />
        <text x={cx} y={cy + 4} fontSize={12} textAnchor="middle" fontStyle="italic" fill="var(--color-warm)">Z</text>
        <text x={cx} y={cy - 22} fontSize={10.5} textAnchor="middle" fill="var(--color-warm)">baseline {baseline ? shortArm(baseline) : "—"}</text>
      </svg>
      <p className="flex flex-wrap gap-x-4 text-meta text-muted"><span><span className="text-accent">●</span> candidate</span><span><span className="text-[#c4b5fd]">●</span> research transforms as fixed arms</span><span><span className="text-muted">●</span> production controls</span></p>
    </div>
  );
}

function ExecutionStrip({ timeline }: { timeline: NonNullable<ReturnType<typeof executionTimeline>> }) {
  const total = Math.max(1, timeline.totalMs);
  const pct = (ms: number) => `${((ms / total) * 100).toFixed(2)}%`;
  const ticks = Array.from({ length: 6 }, (_, i) => (total * i) / 5);
  return (
    <div className="min-w-0">
      <div className="relative h-7 rounded-md bg-bg/70" role="img" aria-label={`Execution: ${timeline.phases.map((p) => `${p.label} ${((p.to - p.from) / 1000).toFixed(2)} s`).join(", ")}${heldOutMarks(timeline)}`}>
        {timeline.phases.map((phase) => (
          <span key={phase.label + phase.from} className={`absolute top-0 flex h-7 items-center overflow-hidden rounded-md px-1.5 text-[10.5px] font-semibold ${phase.kind === "run" ? "bg-accent/80 text-bg" : phase.kind === "finish" ? "bg-good/70 text-bg" : "bg-brand-violet/70 text-fg"}`} style={{ left: pct(phase.from), width: pct(Math.max(phase.to - phase.from, total * 0.006)) }}>
            <span className="truncate">{phase.kind === "run" ? phase.label : ""}</span>
          </span>
        ))}
        {timeline.events.filter((e) => e.heldOut).map((e) => <span key={e.sequence} title="held-out access" className="absolute -top-1 h-9 w-[2px] bg-warm" style={{ left: pct(e.at) }} />)}
      </div>
      <div className="relative mt-1 h-4 text-2xs text-muted" aria-hidden>
        {ticks.map((t, i) => <span key={i} className="absolute -translate-x-1/2" style={{ left: pct(t) }}>{(t / 1000).toFixed(total < 10_000 ? 1 : 0)} s</span>)}
      </div>
      {timeline.events.some((e) => e.heldOut) && <p className="mt-0.5 text-2xs text-muted" aria-hidden><span className="mr-1 inline-block h-2.5 w-[2px] translate-y-px bg-warm" />marks a held-out access ({timeline.events.filter((e) => e.heldOut).length})</p>}
    </div>
  );
}

/** The held-out accesses on an execution strip, in words for its label (empty when there are none). */
function heldOutMarks(timeline: NonNullable<ReturnType<typeof executionTimeline>>): string {
  const n = timeline.events.filter((e) => e.heldOut).length;
  return n ? `; ${n} held-out access${n === 1 ? "" : "es"}` : "";
}

function maxRss(report: Record<string, unknown> | null): number | null {
  if (!report) return null;
  const summary = report.summary as Record<string, unknown> | undefined;
  if (summary && typeof summary.peakRssBytes === "number") return summary.peakRssBytes;
  const trials = Array.isArray(report.trials) ? (report.trials as Record<string, unknown>[]) : [];
  let max: number | null = null;
  for (const t of trials) { const v = typeof t?.rssBytesAfter === "string" ? Number(t.rssBytesAfter) : null; if (v !== null && Number.isFinite(v)) max = Math.max(max ?? 0, v); }
  return max;
}

function verdictHue(tone: string): Hue {
  return tone === "good" ? "good" : tone === "bad" ? "danger" : tone === "waiting" || tone === "stopping" ? "warm" : tone === "active" ? "accent" : "neutral";
}

export function RiemannExperiments({ hypothesisId, capabilities, lab, onHypothesis, onData, onReport, onEvidence }: {
  hypothesisId: string;
  capabilities: CapabilitiesView;
  lab: RiemannLabState;
  onHypothesis: (id: string) => void;
  onData: () => void;
  onReport: (runId: string) => void;
  /** Opens a run's execution trace in Evidence (H-ZK-4's verified certificate runs). */
  onEvidence?: (runId: string) => void;
}) {
  const hypothesis: ResearchHypothesis = HYPOTHESES.find((entry) => entry.hypothesisId === hypothesisId) ?? HYPOTHESES[0];
  const lane = laneAvailability(capabilities, hypothesis.hypothesisId);
  const offline = offlineRecord(hypothesis.hypothesisId);
  // A question recorded offline has no Lab lane in any lane (EF-A is arithmetic); the crypto lane has none at all.
  const closed = (hypothesis.lane === "crypto" || offline !== null) && !lane.available;
  const contract = CONTRACT[hypothesis.lane];
  const runsKey = lab.runs.phase === "ready" ? lab.runs.runs.map((run) => `${run.runId}:${run.state}`).join("|") : lab.runs.phase;
  const results = useResultsIndex(true, runsKey);
  const revisions = useExperimentRevisions(true, runsKey);
  const items = results.phase === "ready" ? results.value : [];
  const statuses = new Map(HYPOTHESES.map((h) => [h.hypothesisId, hypothesisStatus(items, h.hypothesisId)]));
  const status = statuses.get(hypothesis.hypothesisId) ?? null;
  const latest: ResultEntry | null = closed ? null : status?.latest ?? null;
  const revision = closed || revisions.phase !== "ready" ? null : revisionFor(revisions.value, hypothesis.hypothesisId);
  const events = useRunEvents(latest?.runId ?? null);
  const eventList = events.phase === "ready" ? events.value : [];
  const reports = useRawReports(latest ? [latest.runId] : []);
  const reportState = latest ? reports.get(latest.runId) : undefined;
  const report = reportState?.phase === "ready" ? reportObject(reportState.value) : null;
  const timeline = executionTimeline(eventList);
  const stages = flowStages({ hypothesis, laneKind: lane.kind, closed, revision, latest, events: eventList });
  const ledger = heldOutLedger(report, latest?.runId ?? null);
  const latestQualification = items.find((item) => item.hypothesisId === hypothesis.hypothesisId && item.purpose === "qualification" && item.executionState === "completed") ?? null;
  const refusal = requalificationRefusal(latestQualification, latestQualification && latestQualification.runId === latest?.runId ? ledger : null);
  const method = methodOf(hypothesis, revision);
  const profile = BUDGET_PROFILES.find((p) => p.profileId === revision?.budgetProfileId) ?? BUDGET_PROFILES[0];
  const rss = maxRss(report);
  const charts = report && hypothesis.lane === "compression" ? compressionCharts(report, hypothesis.hypothesisId) : null;
  const datasets = lab.datasets.phase === "ready" ? lab.datasets.items : [];
  const datasetRevision = revision?.datasetRevisionId ? datasets.find((d) => d.latestRevision?.revisionId === revision.datasetRevisionId)?.latestRevision ?? null : null;
  const entries = datasetRevision?.entryList ?? [];
  const previews = usePreviews(entries.slice(0, 24).map((e) => e.artifactId));
  const titleOf = (artifactId: string) => { const a = lab.inputs.find((x) => x.artifactId === artifactId); return a ? artifactTitle(a) : artifactId.slice(0, 8); };
  // Custom research (an operator's own U- hypothesis) beside the frozen protocols: the same rail, its own workbench.
  if (hypothesisId === CUSTOM_RESEARCH_MODE) {
    return (
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,270px)_minmax(0,1fr)]" data-riemann-experiments>
        <HypothesisRail statuses={statuses} current={CUSTOM_RESEARCH_MODE} onHypothesis={onHypothesis} />
        <RiemannCustomResearch capabilities={capabilities} lab={lab} onReport={onReport}
          datasetStep={(revisionId, onRevision) => <DatasetStep lab={lab} revisionId={revisionId} onRevision={onRevision} onData={onData} />}
          monitor={<ExperimentRunMonitor lab={lab} capabilities={capabilities} onReport={onReport} />} />
      </div>
    );
  }
  const trialsHeadline = latest?.headline.find((h) => h.label === "Trials" || h.label === "Trials run" || h.label === "Development trials");
  const failedHeadline = latest?.headline.find((h) => /^Failed/.test(h.label) || h.label === "Failures");
  const restored = Array.isArray(report?.trials) ? (report!.trials as Record<string, unknown>[]).filter((t) => t?.restorationVerified === true).length : null;
  const execution = latest ? executionVerdict(latest) : null;
  const verdict = latest ? hypothesisVerdict(latest) : null;
  const eyebrow = `Research workbench · ${hypothesis.hypothesisId} v${hypothesis.version}${latest?.purpose ? ` · ${latest.purpose}` : ""}`;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,270px)_minmax(0,1fr)_minmax(0,340px)]" data-riemann-experiments>
      <HypothesisRail statuses={statuses} current={hypothesis.hypothesisId} onHypothesis={onHypothesis} />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        <header className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
          <div className="flex min-w-0 flex-wrap items-start gap-3">
            <div className="min-w-0 flex-[1_1_18rem]">
              <Eyebrow>{eyebrow}</Eyebrow>
              <p className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-fg sm:text-xl">{QUESTION[hypothesis.hypothesisId] ?? hypothesis.statement}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Tag hue="violet">frozen {hypothesis.frozenAt}</Tag>
              {ledger && ledger.granted > 0 && <Tag hue="warm">held-out · read {ledger.granted === 1 ? "once" : `${ledger.granted}×`}</Tag>}
              {verdict && <Tag hue={verdictHue(verdict.tone)}>{verdict.label}</Tag>}
              {closed && <Tag>closed</Tag>}
            </div>
          </div>
          <div className="mt-3"><FlowRibbon stages={stages} /></div>
          {results.phase === "unreadable" && <p className="mt-2 text-meta text-muted">Results could not be read ({results.reason}); the cells show the frozen design only.</p>}
        </header>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
          <Cell id="riemann-cell-question" number="01" title="Research question" hue="violet" meta={`frozen ${hypothesis.frozenAt}`}>
            <p className="break-words font-serif text-[1.05rem] leading-relaxed text-fg">{hypothesis.statement}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Tag hue="violet">derivation: {DERIVATION_LABEL[hypothesis.derivation]}</Tag>
              {hypothesis.notAClaimOf.map((claim) => <Tag key={claim}>not a claim: {claim}</Tag>)}
            </div>
            <p className="mt-2 text-meta text-muted">{DERIVATION_LABEL[hypothesis.derivation]}. {hypothesis.derivation === "proof_derived" ? "Requires a linked algorithm card with the exact effective derivation." : hypothesis.derivation === "internal_lemma" ? "Rests on Theorem T: a paper proof written here and reviewed by one independent AI agent. Not formally verified (no Lean), not reviewed by an external mathematician, novelty unconfirmed. Its ingredients are published; the potential contribution is the multi-prime formulation and its application to published parameter sets." : "Not derived from a cited theorem; selecting a zeta table or a paper URL never makes it so."}</p>
          </Cell>

          <Cell id="riemann-cell-method" number="02" title="Mathematical method" hue="violet" meta={contract.title}>
            {closed ? <p className="text-meta text-muted">{offline && hypothesis.lane !== "crypto" ? hypothesis.candidate : `${contract.formula}. ${contract.eligibility}`}</p> : (
              <>
                <MethodDiagram input={method.input} branches={method.branches} output={method.output} highlight={method.highlight} />
                <p className="mt-2 break-words text-meta leading-relaxed text-muted">{method.note}</p>
              </>
            )}
          </Cell>

          <Cell id="riemann-cell-data" number="03" title="Input set" hue="accent" meta={datasetRevision ? `revision ${datasetRevision.revisionId.slice(0, 8)} · ${entries.filter((e) => !revision || revision.splits.includes(e.split ?? "")).length} of ${entries.length} files` : undefined}>
            {closed ? <p className="text-meta text-muted">{offline && hypothesis.lane !== "crypto" ? `No data in this Lab: the question was recorded offline. ${hypothesis.dataPolicy}` : "No data: the question is closed."}</p>
              : lane.kind === "frozen-protocol" || (!revision && hypothesis.lane !== "compression") ? (
                <ul className="space-y-1.5 text-meta text-fg/90">
                  <li className="break-words"><Tag hue="good">development</Tag> {lane.protocol?.developmentScope ?? "Development scope: frozen in the protocol."}</li>
                  <li className="break-words"><Tag hue="warm">held-out</Tag> {lane.protocol?.heldOutScope ?? "Held-out scope: frozen in the protocol."}</li>
                  <li className="text-meta text-muted">{hypothesis.dataPolicy}</li>
                </ul>
              ) : entries.length ? (
                <>
                  <ul className="grid min-w-0 grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 2xl:grid-cols-5">
                    {entries.slice(0, 24).map((entry) => {
                      const p = previews.get(entry.artifactId);
                      const used = !revision || revision.splits.includes(entry.split ?? "");
                      return (
                        <li key={entry.artifactId} className={`min-w-0 rounded-md border px-1.5 py-1 ${used ? "border-line/80 bg-bg/40" : "border-dashed border-line/60 opacity-55"}`}>
                          <MiniWave preview={p?.phase === "ready" ? p.value : null} width={92} height={22} hue={used ? "accent" : "neutral"} />
                          <p className="flex justify-between gap-1 text-[10.5px] text-muted"><span className="truncate">{titleOf(entry.artifactId).replace(/^hcmp2-/, "")}</span><span className="shrink-0 tabular-nums">{entry.byteLength ? formatBytesShort(entry.byteLength) : ""}</span></p>
                          {!used && <p className="text-2xs text-warm">{(entry.split ?? "unsplit").replace(/_/g, "-")} · not read</p>}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-meta text-muted">{revision?.splits.length ? `This revision's run reads ${revision.splits.join(" + ").replace(/_/g, "-")} only; dimmed files belong to another split and were not read.` : ""} {hypothesis.dataPolicy}</p>
                </>
              ) : <p className="text-meta text-muted">{revision ? "The dataset revision's files are not listed on this page (datasets are read only when the benchmark lane is offered)." : "Chosen per run: a frozen dataset revision you pick or create in the designer below."} {hypothesis.dataPolicy}</p>}
          </Cell>

          <Cell id="riemann-cell-candidate" number="04–05" title="Candidate · baseline · controls" hue="violet" meta={revision?.arms.length ? `${revision.arms.length} arms` : undefined}>
            <span id="riemann-cell-controls" className="sr-only">Controls</span>
            {hypothesis.lane === "compression" && revision?.arms.length ? (
              <ArmConstellation arms={revision.arms} baseline={revision.baselineArmId} candidate={hypothesis.hypothesisId === "H-CMP-2" ? H_CMP_2_RULE.candidateArm : null} />
            ) : (
              <div className="space-y-2 text-meta">
                <p className="break-words text-fg/90"><span className="font-semibold text-accent">Candidate · </span>{hypothesis.candidate}</p>
                <ul className="space-y-1">{hypothesis.controls.map((control) => <li key={control} className="break-words text-fg/80"><span className="text-[#c4b5fd]">control · </span>{control}</li>)}</ul>
              </div>
            )}
          </Cell>

          <Cell id="riemann-cell-parameters" number="06–07" title="Parameters · correctness criteria" hue="accent">
            <span id="riemann-cell-criteria" className="sr-only">Criteria</span>
            <div className="flex flex-wrap gap-1.5">
              {revision ? (
                <>
                  {revision.repetitions !== null && <Tag>repetitions {revision.repetitions}</Tag>}
                  {revision.warmup !== null && <Tag>warmup {revision.warmup}</Tag>}
                  {revision.seed && <Tag>seed {revision.seed}</Tag>}
                  {revision.chunkRawBytes && <Tag>chunk {formatBytesShort(revision.chunkRawBytes)}</Tag>}
                  {revision.purpose && <Tag hue={revision.purpose === "qualification" ? "warm" : "good"}>{revision.purpose}</Tag>}
                  {revision.contention && <Tag hue={revision.contention === "contended" ? "warm" : "neutral"}>{revision.contention} host</Tag>}
                  {revision.protocolId && <Tag hue="violet">{revision.protocolId}</Tag>}
                </>
              ) : <Tag>{lane.kind === "frozen-protocol" ? "purpose · seed · budget chosen per run" : "chosen in the designer below"}</Tag>}
            </div>
            {criteriaOf(hypothesis.hypothesisId).length > 0 && (
              <dl className="mt-2.5 space-y-1.5 rounded-lg border border-line/70 bg-bg/40 p-2.5">
                {criteriaOf(hypothesis.hypothesisId).map((c) => (
                  <div key={c.label} className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2">
                    <dt className="text-[10.5px] uppercase tracking-[0.12em] text-muted">{c.label}</dt>
                    <dd className="break-words font-serif text-[0.98rem] italic text-fg">{c.formula}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-2 break-words text-meta text-muted">{hypothesis.correctnessBoundary}</p>
          </Cell>

          <Cell id="riemann-cell-budget" number="08" title="Budget" hue="accent" meta={`admission ${profile.profileId}`}>
            <div className="space-y-2.5">
              <Meter label="Memory (process RSS after trial, max)" value={rss} max={Number(profile.maxRssBytes)} valueText={rss === null ? `not measured · of ${formatBytesShort(String(profile.maxRssBytes))}` : `${formatBytesShort(String(rss))} of ${formatBytesShort(String(profile.maxRssBytes))}`} />
              <Meter label="Wall time (admitted → completed)" value={timeline ? timeline.totalMs / 1000 : null} max={profile.maxElapsedSeconds} valueText={timeline ? `${(timeline.totalMs / 1000).toFixed(1)} of ${profile.maxElapsedSeconds.toLocaleString("en-US")} s` : `not run · of ${profile.maxElapsedSeconds.toLocaleString("en-US")} s`} />
              <Meter label="Scratch" value={null} max={Number(profile.maxScratchBytes)} valueText={`not measured · of ${formatBytesShort(String(profile.maxScratchBytes))}`} />
              <div className="flex flex-wrap gap-1.5"><Tag>{profile.threads} threads max</Tag><Tag>concurrency {profile.concurrency}</Tag><Tag>never touches the planner or ComfyUI</Tag></div>
              <p className="text-meta text-muted">{hypothesis.budget} RSS after each trial is not a per-trial peak.</p>
            </div>
          </Cell>

          <Cell id="riemann-cell-execution" number="09" title="Execution & evidence" hue="accent" meta={latest ? `run ${latest.runId.slice(0, 8)}${latest.completedAt ? ` · ${formatWhen(latest.completedAt)}` : ""}` : undefined}>
            {!latest ? <p className="text-meta text-muted">{closed ? "Nothing runs for a closed question." : "No run of this hypothesis has completed on this installation. The designer below admits one."}</p> : (
              <div className="space-y-2.5">
                {timeline ? <ExecutionStrip timeline={timeline} /> : <p className="text-meta text-muted">{events.phase === "loading" ? "Reading the run's events." : "The run's events carry no times to draw."}</p>}
                {timeline && (
                  <ol className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-0.5 font-mono text-meta sm:grid-cols-2">
                    {timeline.events.map((e) => (
                      <li key={e.sequence} className="flex min-w-0 gap-2"><span className="shrink-0 text-muted">{`+${(e.at / 1000).toFixed(3)}s`}</span><span className={`min-w-0 truncate ${e.heldOut ? "text-warm" : "text-fg/85"}`}>{e.kind.replace(/^state\./, "")}{e.stage ? <span className="text-muted"> · {e.stage}</span> : null}</span></li>
                    ))}
                  </ol>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {trialsHeadline && <Tag hue="good">{headlineValue(trialsHeadline)}{failedHeadline ? ` · ${headlineValue(failedHeadline)} failed` : ""}</Tag>}
                  {restored !== null && restored > 0 && <Tag hue="good">restoration verified ×{restored.toLocaleString("en-US")}</Tag>}
                  {ledger && ledger.granted > 0 && <Tag hue="warm">held-out opened {ledger.granted === 1 ? "once" : `${ledger.granted}×`}</Tag>}
                  {latest.reportVerified === true && <Tag hue="good">report verified</Tag>}
                  {latest.reportVerified === false && <Tag hue="danger">report did not verify</Tag>}
                </div>
              </div>
            )}
          </Cell>

          <Cell id="riemann-cell-result" number="10" title="Expected outputs → result" hue="good">
            {!latest ? (offline ? (
              <div className="space-y-1.5 text-meta">
                <Tag hue="violet">{offline.run ? `recorded in qualification run ${offline.run} (offline)` : offline.disposition === "incomplete" ? offlineDispositionLabel(offline) : "decided before any measurement"}</Tag>
                <p className="break-words text-fg/90">{offline.outcome}</p>
                <p className="break-words text-muted">{offline.where ? `${offline.where}. ` : ""}Not a Lab run on this installation. See {offline.document}.</p>
                {offlineFollowUps(hypothesis.hypothesisId).map((f) => <p key={f.document} className="break-words text-fg/85"><b className="text-fg">Follow-up, {f.title}:</b> {f.outcome} See {f.document}.</p>)}
              </div>
            ) : <p className="text-meta text-muted">{closed ? "Closed without an experiment." : "No result yet. A refused run is never a result."}</p>) : (
              <div className="space-y-3">
                {charts?.hcmp2 ? (
                  <>
                    <Meter label={`(A) Σ candidate ÷ Σ zstd L3 — needs ≤ ${(H_CMP_2_RULE.aggregateMaxPercent / 100).toFixed(2)}`} value={charts.hcmp2.aggregate.ratio} max={1} threshold={H_CMP_2_RULE.aggregateMaxPercent / 100} hue={charts.hcmp2.aggregate.holds ? "good" : "danger"}
                      valueText={charts.hcmp2.aggregate.ratio === null ? "not computed" : charts.hcmp2.aggregate.ratio.toFixed(3)} note={`${charts.hcmp2.aggregate.candidateBytes.toLocaleString("en-US")} of ${charts.hcmp2.aggregate.baselineBytes.toLocaleString("en-US")} bytes`} />
                    <div>
                      <div className="flex min-w-0 flex-wrap justify-between gap-2 text-meta"><span className="text-fg/85">(B) each file against its allowance</span>
                        <span className="font-semibold text-fg">{charts.hcmp2.files.filter((f) => f.withinWorstCase).length} of {charts.hcmp2.files.length} within{charts.hcmp2.worstCase.worstExcessBytes !== null ? ` · worst ${charts.hcmp2.worstCase.worstExcessBytes >= 0 ? "+" : "−"}${Math.abs(charts.hcmp2.worstCase.worstExcessBytes).toLocaleString("en-US")} B` : ""}</span></div>
                      {/* Each cell carries its verdict as a glyph as well as a colour (✓ smaller, ~ inside the allowance, ✕ outside); the strip's
                          label counts them, so the per-file verdicts never rest on colour or a hover title alone. */}
                      <div className="mt-1 flex gap-0.5" role="img" aria-label={`Per-file verdicts: ${charts.hcmp2.files.filter((f) => f.withinWorstCase && f.excessBytes <= 0).length} smaller than zstd L3, ${charts.hcmp2.files.filter((f) => f.withinWorstCase && f.excessBytes > 0).length} larger but inside the allowance, ${charts.hcmp2.files.filter((f) => !f.withinWorstCase).length} outside`}>
                        {charts.hcmp2.files.map((f) => <span key={f.fileId} title={`${f.fileId}: ${f.excessBytes} B vs allowance ${f.allowanceBytes} B`} className="grid h-3 flex-1 place-items-center rounded-sm text-3xs font-bold leading-none text-bg" style={{ background: !f.withinWorstCase ? "var(--color-danger)" : f.excessBytes > 0 ? "var(--color-warm)" : "var(--color-good)" }}><span aria-hidden>{!f.withinWorstCase ? "✕" : f.excessBytes > 0 ? "~" : "✓"}</span></span>)}
                      </div>
                      <p className="mt-0.5 text-meta text-muted">✓ green: smaller than zstd L3 · ~ gold: larger but inside max(⌈Z/100⌉, 64) · ✕ pink: outside.</p>
                    </div>
                  </>
                ) : latest.headline.length > 0 ? (
                  <dl className="grid min-w-0 grid-cols-2 gap-2">
                    {latest.headline.map((h) => <div key={h.label} className="min-w-0 rounded-lg border border-line/70 bg-bg/40 p-2"><dt className="text-[10.5px] uppercase tracking-[0.1em] text-muted">{h.label}</dt><dd className="text-lg font-semibold tabular-nums text-fg">{headlineValue(h)}</dd></div>)}
                  </dl>
                ) : <p className="text-meta text-muted">The verified report carries no headline numbers.</p>}
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  {execution && <div className="min-w-0 rounded-lg border border-accent/40 bg-accent/5 p-2.5"><Eyebrow hue="accent">Execution</Eyebrow><p className="text-lg font-semibold text-fg">{execution.label}</p><p className="text-meta text-muted">{execution.detail}</p></div>}
                  {verdict && <div className="min-w-0 rounded-lg border border-brand-violet/50 bg-brand-violet/5 p-2.5"><Eyebrow hue="violet">Hypothesis</Eyebrow><p className="text-lg font-semibold text-fg">{verdict.label}</p><p className="text-meta text-muted">{verdict.detail}</p></div>}
                </div>
                {hypothesis.lane === "compression" && <p className="text-meta text-muted">Product status: a supported research profile is eligible for an explicit operator admission, which v1 does not implement. Export stays raw / zstd.</p>}
              </div>
            )}
          </Cell>
        </div>

        <Cell id="riemann-designer" title="Design the next run" hue={lane.available ? "accent" : "neutral"}
          meta={<StatusChip tone={lane.available ? "active" : "neutral"}>{lane.available ? lane.kind === "frozen-protocol" ? "Frozen protocol offered on this host" : "Lane offered on this host" : closed ? "Closed" : "Draft · lane not offered"}</StatusChip>}>
          {closed ? (
            <Notice tone="info" title={offline?.disposition === "recorded" ? "Recorded offline; no experiment lane here" : offline?.disposition === "incomplete" ? "Incomplete, no verdict; no experiment lane here" : "This question is closed"}>
              {lane.reason ?? "The capabilities route reports no lane for this hypothesis."} {hypothesis.hypothesisId === "H-ZK-4" ? "Its recorded certificates can be verified set by set on this machine below." : "Nothing can be run for it here; the record stays as the question it was."}
            </Notice>
          ) : lane.available && lane.kind === "frozen-protocol" ? (
            <ProtocolDesigner key={hypothesis.hypothesisId} hypothesis={hypothesis} lane={lane} capabilities={capabilities} lab={lab} onReport={onReport} />
          ) : lane.available ? (
            <ComparisonDesigner key={hypothesis.hypothesisId} hypothesis={hypothesis} capabilities={capabilities} lab={lab} onData={onData} onReport={onReport} />
          ) : (
            <div className="space-y-2">
              <UnavailableAction id="riemann-submit-experiment" label="Submit governed run" reason={lane.reason ?? "This experiment lane is not offered on this host."} />
              <p className="text-meta text-muted">The parameters this lane supports appear here once the host offers it. Nothing is drafted or sent before then.</p>
            </div>
          )}
        </Cell>
        {hypothesis.hypothesisId === "H-ZK-4" && <KeySpaceRecordedPanel capabilities={capabilities} lab={lab} onEvidence={onEvidence ?? onReport} />}
      </div>

      <aside aria-label="Protocol, ledger and next steps" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        <section aria-labelledby="riemann-protocol-title" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5 shadow-[inset_0_2px_0_0_rgba(139,92,246,0.35)]">
          <Eyebrow>Frozen protocol</Eyebrow>
          <p id="riemann-protocol-title" className="mt-1 text-sm font-semibold text-fg">{hypothesis.hypothesisId.toLowerCase()} v{hypothesis.version} · {revision?.purpose === "qualification" ? "pre-registered" : "frozen"}</p>
          {lane.protocol?.summary && <p className="mt-1.5 break-words text-meta text-fg/85">{lane.protocol.summary}</p>}
          <ul className="mt-2 list-disc space-y-1 pl-4 text-meta text-fg/85">
            <li className="break-words"><span className="text-muted">Holdout · </span>{hypothesis.holdoutPolicy}</li>
            <li className="break-words"><span className="text-muted">Stopping rule · </span>{hypothesis.stoppingRule}</li>
          </ul>
          <details className="mt-2 min-w-0 border-t border-line/60 pt-2">
            <summary className="focusable cursor-pointer rounded text-meta font-semibold text-accent">Open the full protocol</summary>
            <div className="mt-2">
              <FactList rows={[
                { label: "Hypothesis", value: hypothesis.statement },
                { label: "Derivation class", value: `${DERIVATION_LABEL[hypothesis.derivation]}${hypothesis.cardId ? ` (algorithm card ${hypothesis.cardId})` : " — no algorithm card exists, so no proof derivation is claimed"}` },
                { label: "Candidate", value: hypothesis.candidate },
                { label: "Controls", value: <ul className="list-disc space-y-0.5 pl-4">{hypothesis.controls.map((control) => <li key={control}>{control}</li>)}</ul> },
                { label: "Primary metric", value: hypothesis.primaryMetric },
                { label: "Correctness boundary", value: hypothesis.correctnessBoundary },
                { label: "Data policy", value: hypothesis.dataPolicy },
                { label: "Holdout policy", value: hypothesis.holdoutPolicy },
                { label: "Budget", value: hypothesis.budget },
                { label: "Stopping rule", value: hypothesis.stoppingRule },
                { label: "Not a claim of", value: <ul className="list-disc space-y-0.5 pl-4">{hypothesis.notAClaimOf.map((claim) => <li key={claim}>{claim}</li>)}</ul> },
                { label: "Formula", value: contract.formula },
                { label: "Eligibility", value: contract.eligibility },
              ]} />
              <p className="mt-2 text-meta text-muted">Novel transforms and ciphers cannot become product features by a registry flag; promotion is a separate, explicit operator decision.</p>
            </div>
          </details>
        </section>

        {!closed && (
          <section aria-labelledby="riemann-ledger-title" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
            <div id="riemann-ledger-title"><Eyebrow>Held-out ledger</Eyebrow></div>
            {ledger ? (
              <>
                <div className="mt-2 grid grid-cols-2 gap-2 text-meta">
                  <div className="min-w-0"><p className="text-fg/85">qualification read</p><p className="mt-1 flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-warm" />{ledger.accessedAt ? ledger.accessedAt.slice(11, 19) : "time not recorded"} · {ledger.granted} granted</p></div>
                  <div className="min-w-0"><p className="text-danger">refused by policy</p><p className="mt-1 flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-dashed border-danger" />any further read · {ledger.refused} refused</p></div>
                </div>
                <p className="mt-2 text-meta text-muted">Held-out accessed more than once: <b className="text-fg">{ledger.moreThanOnce ? "yes" : "no"}</b>. Development experiments cannot select these files.</p>
              </>
            ) : <p className="mt-1.5 text-meta text-muted">{latest ? "This run's report records no held-out access." : "No held-out access is recorded for this hypothesis on this installation."}</p>}
          </section>
        )}

        {!closed && (
          <section aria-labelledby="riemann-next-title" className="min-w-0 space-y-2 rounded-xl border border-line/80 bg-panel/70 p-3.5">
            <div id="riemann-next-title"><Eyebrow>Next</Eyebrow></div>
            {latest && <button type="button" onClick={() => onReport(latest.runId)} className={buttonClass("primary", "sm", "w-full justify-start")}>Open result in Compare →</button>}
            <a href="#riemann-designer" className={buttonClass("subtle", "sm", "w-full justify-start")}>Fork as a new development experiment</a>
            {refusal ? (
              <div className="space-y-1">
                <button type="button" disabled aria-describedby="riemann-requalify-reason" className={buttonClass("subtle", "sm", "w-full cursor-not-allowed justify-start opacity-55")}>Run qualification again — refused</button>
                <p id="riemann-requalify-reason" className="break-words text-meta text-muted">{refusal}</p>
              </div>
            ) : <p className="text-meta text-muted">{latestQualification ? "A qualification ran; its ledger is above." : "No qualification has read held-out data yet. Choose Qualification in the designer when the development result has settled every choice."}</p>}
            <TechDetails title="Experiment identifiers">
              {revision ? (
                <>
                  <p>experiment revision {revision.experimentRevisionId}</p>
                  {revision.harness && <p>harness {revision.harness}</p>}
                  {revision.configSha256 && <p>config {revision.configSha256}</p>}
                  {revision.manifestSha256 && <p>manifest {revision.manifestSha256}</p>}
                  {revision.protocolSha256 && <p>protocol {revision.protocolSha256}</p>}
                  {revision.datasetRevisionId && <p>dataset revision {revision.datasetRevisionId}</p>}
                </>
              ) : <p className="font-sans text-muted">{revisions.phase === "unreadable" ? revisions.reason : "No experiment revision is registered for this hypothesis yet."}</p>}
              {latest && <p>run {latest.runId}</p>}
              {latest?.hypothesisResultBasis && <p className="font-sans">verdict basis: {latest.hypothesisResultBasis}</p>}
            </TechDetails>
          </section>
        )}
      </aside>
    </div>
  );
}
