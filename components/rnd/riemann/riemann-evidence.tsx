"use client";
import * as React from "react";
import { Segmented, Select, buttonClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice, WorkbenchPanel } from "@/components/ui/workbench";
import { ExternalLink, FactList, Kicker, MonoBlock, SCROLL_X, StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { ARM64_EXPORT_ROUTE, LOCAL_REPLAY_BLOCKERS, SOURCE_RECORDS, type SourceRecord } from "@/lib/riemann/sources/registry";
import { THEOREMS } from "@/lib/riemann/sources/theorems";
import {
  DEVELOPMENT_RECORD_LABEL, RECORDED_LEAN_CHECKS, axiomPolicyText, checkScopeText, exportCheckSummary, localDeclarationCheck, verificationLadder,
  type LadderState, type LocalLeanCheck,
} from "@/lib/riemann/research/proof/lean-results";
import { LEAN_CHECKERS, LEAN_EXPORT_TARGETS, buildLeanCheckRequest, leanCheckCost, leanExportTarget, type LeanCheckerId, type LeanTargetId } from "@/lib/riemann/research/proof/lean-route";
import { useLocalLeanChecks, type LocalLeanChecks } from "@/components/rnd/riemann/use-riemann-results";
import { DECLARATION_INDEX, DECLARATION_INDEX_SCOPE, ELABORATED_DEPENDENCIES, ELABORATED_DEPENDENCY_ORIGIN } from "@/lib/riemann/research/proof/declaration-index";
import { cardEvidence } from "@/lib/riemann/research/card-evidence";
import { LineageLegend, LineageLoading, LineageRing, NodeInspector, PathStrip, RegionChips, RegionDrill, ExecutionPanel, SourceFocus, defaultLineageNode } from "@/components/rnd/riemann/riemann-lineage";
import { useRiemannLineage } from "@/components/rnd/riemann/use-riemann-lineage";
import type { RegionId } from "@/lib/riemann/ui/lineage";
import { EVIDENCE_VIEWS, EVIDENCE_VIEW_LABEL, type EvidenceView } from "@/lib/riemann/ui/links";
import { describeRun, formatProgress, isComputationRun, newIdempotencyKey, stageText, summarizeRun, type StatusTone } from "@/lib/riemann/ui/view-model";
import type { RiemannLabState, RunsState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * EVIDENCE: what supports a result, with every dimension kept separate. The Lineage ring (riemann-lineage.tsx) is the
 * mathematical glass box: every recorded and registered link from source to report, from GET /api/riemann/lineage,
 * with the selected node's inspector, its path and its runs' recorded lifecycles. The Theorem catalog shows each
 * source as a compact card — title, role, its six independent status chips and one identity line — with its full
 * identity and terms one disclosure away, and each declaration's full source text, never truncated. Executions lists
 * a run's recorded events only.
 */

const STATUS_FIELDS: ReadonlyArray<[keyof SourceRecord, string]> = [
  ["sourceStatus", "Source"], ["statementStatus", "Statement"], ["externalVerification", "External verification"],
  ["localVerification", "Local verification (recorded)"], ["algorithmStatus", "Algorithm"], ["adoptionStatus", "Adoption"],
];

function words(value: unknown): string {
  return String(value ?? "—").replace(/_/g, " ");
}

const ROLE: Readonly<Record<SourceRecord["kind"], string>> = {
  formal_source: "Formal source — a Lean development whose statements this lab reads",
  formal_dependency: "Formal dependency — definitions the formal sources import",
  verification_report: "Verification report — an external party's check, linked, not archived",
  endorsement: "Endorsement — a statement by a third party, not a check",
  navigation_aid: "Navigation aid — a pointer to sources, not evidence",
  reference_data: "Reference data — published values with attribution",
  research_document: "Research document — this repository's own recorded result, pinned by its commit; not an external check",
  external_research_note: "External research note — an unrefereed note published elsewhere, pinned by its commit and credited; not a check",
};

/** A status value's tone: only a pass is good, a failure is bad, a blocked or partial check waits; the rest is neutral. */
function statusTone(value: unknown): StatusTone {
  if (value === "passed" || value === "matched") return "good";
  if (value === "failed" || value === "mismatch" || value === "withdrawn") return "bad";
  if (value === "resource_blocked" || value === "partial") return "waiting";
  return "neutral";
}

function SourceCard({ record }: { record: SourceRecord }) {
  const identity = [
    record.revision ? `rev ${record.revision.slice(0, 8)}` : "no revision pinned",
    record.toolchain ?? "toolchain not stated",
  ].join(" · ");
  return (
    <li className="min-w-0 rounded-lg border border-line bg-panel-2/30 p-2.5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-fg">{record.title}</p>
          <p className="break-words text-meta text-muted">{ROLE[record.kind]}</p>
        </div>
        {record.externalVerification === "reported" && <StatusChip tone="neutral">External report</StatusChip>}
      </div>
      <ul className="mt-2 flex min-w-0 flex-wrap gap-1.5" aria-label="Status, each independent">
        {STATUS_FIELDS.map(([key, label]) => (
          <li key={key}><StatusChip tone={statusTone(record[key])}>{label}: {words(record[key])}</StatusChip></li>
        ))}
      </ul>
      <p className="mt-1.5 break-all font-mono text-meta text-muted" title={record.revision ?? undefined}>{record.sourceId} · {identity}</p>
      <details className="mt-1.5">
        <summary className="focusable cursor-pointer rounded text-meta font-semibold text-accent">Identity and terms</summary>
        <div className="mt-2 space-y-2">
          <FactList rows={[
            { label: "URL", value: <ExternalLink href={record.url}>{record.url}</ExternalLink> },
            { label: "Revision", value: record.revision ?? "None pinned", mono: Boolean(record.revision) },
            ...(record.treeObject ? [{ label: "Tree object (host-reported)", value: record.treeObject, mono: true }] : []),
            ...(record.committedAt ? [{ label: "Committed", value: record.committedAt }] : []),
            { label: "Toolchain", value: record.toolchain ?? "Not stated", mono: Boolean(record.toolchain) },
          ]} />
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <div className="min-w-0 rounded-md border border-line/70 p-2">
              <Kicker>Publisher-claimed hash</Kicker>
              {record.publisherClaimedHash ? (
                <>
                  <p className="mt-1 break-all font-mono text-meta text-fg/90">{record.publisherClaimedHash.algorithm}:{record.publisherClaimedHash.value}</p>
                  <p className="text-meta text-muted">Claimed by {record.publisherClaimedHash.claimedBy}; {record.publisherClaimedHash.observedByThisProject ? "observed by this project" : "not observed by this project"}.</p>
                </>
              ) : <p className="mt-1 text-meta text-muted">None claimed.</p>}
            </div>
            <div className="min-w-0 rounded-md border border-line/70 p-2">
              <Kicker>Locally computed SHA-256 (recorded)</Kicker>
              <p className={`mt-1 text-meta ${record.locallyComputedSha256 ? "break-all font-mono text-fg/90" : "text-muted"}`}>{record.locallyComputedSha256 ?? "Not computed — no source bytes acquired."}</p>
              {record.locallyComputedSha256 && <p data-recorded-hash className="text-meta text-muted">Computed where the bytes were acquired (a development record); this page does not re-read them, and they are not part of an installation.</p>}
            </div>
          </div>
          <FactList rows={[
            { label: "Licence", value: `${record.licenseExpression ?? "Unresolved"} (${words(record.licenseStatus)}). ${record.licenseNote}` },
            ...(record.localVerificationReason ? [{ label: "Local verification (recorded)", value: record.localVerificationReason }] : []),
            { label: "Observed", value: `${record.observedAt} — ${record.observationScope}` },
            { label: "Notes", value: record.notes },
          ]} />
          {record.dependencyPins.length > 0 && (
            <div>
              <Kicker>Dependency pins ({record.dependencyPins.length})</Kicker>
              <ul className="mt-1 space-y-1 text-meta">{record.dependencyPins.map((pin) => <li key={pin.name} className="min-w-0"><span className="text-fg/90">{pin.name}</span> <span className="break-all font-mono text-muted">{pin.revision}</span></li>)}</ul>
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

/**
 * Each ladder step's state comes from THIS installation's verified Lean reports (lean-results.ts verificationLadder),
 * never from prose and never from the development record.
 */
const LADDER_TONE: Readonly<Record<LadderState, StatusTone>> = {
  done_external: "neutral", done_local: "good", partial_local: "waiting", not_run: "waiting", blocked: "bad",
};
const LADDER_WORD: Readonly<Record<LadderState, string>> = {
  done_external: "Reported externally", done_local: "Done here", partial_local: "Partly checked here", not_run: "Not run here", blocked: "Not offered",
};

const VERDICT_TONE: Readonly<Record<string, StatusTone>> = { accepted: "good", rejected: "bad", inconclusive: "waiting", resource_exhausted: "waiting", not_run: "neutral" };
const seconds = (value: number | null | undefined) => (typeof value === "number" ? `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} s` : "—");

/** The ladder for THIS installation, with what its own runs say; a fresh install reads "not run here". */
function LocalLadder({ local }: { local: LocalLeanChecks }) {
  if (local.phase === "loading" || local.phase === "idle") return <LoadingLine>Reading this installation&apos;s Lean export checks.</LoadingLine>;
  return (
    <>
      {local.phase === "unreadable" && <Notice tone="warning" title="This installation's checks could not be read">{local.reason} Nothing below is marked done here.</Notice>}
      {local.unreadable.length > 0 && <p className="text-meta text-warm">{local.unreadable.length} completed check{local.unreadable.length === 1 ? "" : "s"} whose report could not be read here count{local.unreadable.length === 1 ? "s" : ""} for nothing: {local.unreadable.map((id) => id.slice(0, 8)).join(", ")}.</p>}
      <ol className="space-y-1.5 text-meta">
        {verificationLadder(local.checks).map(({ step, label, state, detail }) => (
          <li key={step} className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono text-muted">{step}</span><span className="flex-1 text-fg/90">{label}</span>
              <StatusChip tone={LADDER_TONE[state]}>{LADDER_WORD[state]}</StatusChip>
            </div>
            <p className="ml-5 break-words text-muted">{detail}</p>
          </li>
        ))}
      </ol>
      {local.checks.length > 0 && <LocalChecks checks={local.checks} />}
    </>
  );
}

/** Every check this installation's verified reports record, with its run and report. */
function LocalChecks({ checks }: { checks: readonly LocalLeanCheck[] }) {
  return (
    <div className={`mt-2 ${SCROLL_X}`}>
      <table className="w-full text-left text-meta" aria-label="Lean export checks run on this installation">
        <thead><tr className="text-muted"><th scope="col" className="py-1 pr-3">Target</th><th scope="col" className="py-1 pr-3">Checker</th><th scope="col" className="py-1 pr-3">Subject</th><th scope="col" className="py-1 pr-3">Verdict</th><th scope="col" className="py-1 pr-3">Run time</th><th scope="col" className="py-1">Run · report</th></tr></thead>
        <tbody>{checks.map((c) => (
          <tr key={`${c.runId}:${c.checker}:${c.subject}`} className="border-t border-line/60 align-top">
            <td className="py-1 pr-3 font-mono">{c.targetId}</td><td className="py-1 pr-3">{c.checker}</td><td className="py-1 pr-3">{c.subject}</td>
            <td className="py-1 pr-3"><StatusChip tone={VERDICT_TONE[c.verdict] ?? "neutral"}>{c.verdict.replace(/_/g, " ")}</StatusChip></td>
            <td className="py-1 pr-3 tabular-nums">{seconds(c.reportWallSeconds)}</td>
            <td className="break-all py-1 font-mono text-muted">{c.runId.slice(0, 8)} · {c.reportSha256.slice(0, 12)}…</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** RECORDED_LEAN_CHECKS, drawn as what it is: the project's development record on its DGX Spark, not this installation's. */
function DevelopmentRecord() {
  const targets = LEAN_EXPORT_TARGETS.filter((t) => RECORDED_LEAN_CHECKS.some((r) => r.targetId === t.targetId));
  return (
    <div className="space-y-2.5" data-riemann-lean-development-record>
      <p className="text-meta text-fg/90">{DEVELOPMENT_RECORD_LABEL} Those run IDs and reports exist in the project&apos;s development data; an installation&apos;s own checks are the ladder above.</p>
      {targets.map((target) => {
        const rows = RECORDED_LEAN_CHECKS.filter((r) => r.targetId === target.targetId);
        return (
          <section key={target.targetId} aria-label={`Development record: ${target.targetId}`} className="min-w-0 space-y-1">
            <p className="break-words text-meta font-semibold text-fg">{target.label} <span className="font-mono font-normal text-muted">{target.targetId}</span></p>
            <p className="break-words text-meta text-muted">{checkScopeText(target.targetId)}</p>
            <div className={SCROLL_X}>
              <table className="w-full text-left text-meta">
                <thead><tr className="text-muted"><th scope="col" className="py-1 pr-3">Checker</th><th scope="col" className="py-1 pr-3">Subject</th><th scope="col" className="py-1 pr-3">Verdict</th><th scope="col" className="py-1 pr-3">Checker · run time</th><th scope="col" className="py-1 pr-3">Axiom policy</th><th scope="col" className="py-1">Run · report</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={`${r.runId}:${r.checker}:${r.subject}`} className="border-t border-line/60 align-top">
                    <td className="py-1 pr-3">{r.checker}</td><td className="py-1 pr-3">{r.subject}</td>
                    <td className="py-1 pr-3"><StatusChip tone={VERDICT_TONE[r.verdict] ?? "neutral"}>{r.verdict.replace(/_/g, " ")}</StatusChip><span className="mt-0.5 block break-words text-muted">{r.verdictLine}</span></td>
                    <td className="py-1 pr-3 tabular-nums">{seconds(r.wallSeconds)}{r.reportWallSeconds !== undefined ? ` · ${seconds(r.reportWallSeconds)}` : ""}</td>
                    <td className="min-w-[12rem] break-words py-1 pr-3 text-muted">{axiomPolicyText(r.targetId, r.checker)}</td>
                    <td className="break-all py-1 font-mono text-muted">{r.runId.slice(0, 8)} · {r.reportSha256 ? `${r.reportSha256.slice(0, 12)}…` : "no report"} · {r.observedAt.slice(0, 10)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}

/**
 * RUN A CHECK: one Lean export check through the existing computation route (POST /api/riemann/computations
 * {kind: "lean-export-check", target, checker}) under an Idempotency-Key kept for a resend, admitted by the Lab's own
 * compute hook exactly as the Atlas admits its computations; its cost is stated before admission; the run is then
 * watched with Cancel reachable. The guardian may refuse it.
 */
function RunLeanCheck({ lab }: { lab: RiemannLabState }) {
  const [targetId, setTargetId] = React.useState<LeanTargetId>("fixture/v1");
  const [checker, setChecker] = React.useState<LeanCheckerId>("nanoda");
  const [frozen, setFrozen] = React.useState<{ json: string; key: string } | null>(null);
  const target = leanExportTarget(targetId)!;
  const built = buildLeanCheckRequest(targetId, target.kind === "fixture" ? null : checker);
  const watched = lab.watched?.run ?? null;
  const active = watched && isComputationRun(watched) && describeRun(watched).active ? watched : null;
  const busy = lab.computeSubmit.phase === "working" && lab.computeKind === "lean-export-check";
  const capabilities = lab.capabilities;
  const send = () => {
    if (!built.ok) return;
    const json = JSON.stringify(built.request);
    const next = frozen && frozen.json === json ? frozen : { json, key: newIdempotencyKey() };
    setFrozen(next);
    void lab.compute(built.request, next.key);
  };
  return (
    <section aria-labelledby="riemann-lean-run" className="min-w-0 space-y-2 rounded-lg border border-line/70 bg-panel-2/20 p-2.5">
      <h4 id="riemann-lean-run" className="text-meta font-semibold text-fg">Run a check</h4>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1 text-meta">
          <span className="font-semibold text-muted">Target</span>
          <Select size="sm" className="min-w-0" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value as LeanTargetId)}>
            {LEAN_EXPORT_TARGETS.map((t) => <option key={t.targetId} value={t.targetId}>{t.targetId} — {t.kind === "fixture" ? "self-made fixture" : t.targetId.startsWith("grh-compact-challenge") ? "published challenge export" : "published solution export"}</option>)}
          </Select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-meta">
          <span className="font-semibold text-muted">Checker</span>
          <Select size="sm" className="min-w-0" value={target.kind === "fixture" ? "" : checker} disabled={target.kind === "fixture"} onChange={(event) => setChecker(event.currentTarget.value as LeanCheckerId)}>
            {target.kind === "fixture" ? <option value="">Every checker (the fixture runs all five)</option> : LEAN_CHECKERS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </Select>
        </label>
      </div>
      <p className="break-words text-meta text-fg/90" id="riemann-lean-cost">Cost before admission: {leanCheckCost(targetId)}</p>
      <p className="break-words text-meta text-muted">{checkScopeText(targetId)}</p>
      {capabilities.connection === "ready" && capabilities.enabled === false
        ? <UnavailableAction id="riemann-lean-run-check" label="Run check" reason={capabilities.enabledReason ?? "The Riemann Lab is turned off on this host."} />
        : (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button type="button" disabled={!built.ok || busy || Boolean(active)} aria-describedby="riemann-lean-cost" onClick={send} className={buttonClass("primary", "sm")}>{busy ? "Admitting…" : "Run check"}</button>
            <span className="min-w-0 flex-[1_1_14rem] break-words text-meta text-muted">{active ? "Waits for the running computation to finish." : built.ok ? `POST /api/riemann/computations ${JSON.stringify({ kind: built.request.kind, target: built.request.target, ...(built.request.checker ? { checker: built.request.checker } : {}) })}` : built.problem}</span>
          </div>
        )}
      {lab.computeSubmit.phase === "failed" && lab.computeKind === "lean-export-check" && <Notice tone="error" title="Not admitted">{lab.computeSubmit.message}</Notice>}
      <LeanCheckMonitor lab={lab} />
    </section>
  );
}

/** The watched Lean check: what it checks, its state, stage and progress, Cancel; the ladder reads again when it ends. */
function LeanCheckMonitor({ lab }: { lab: RiemannLabState }) {
  const watched = lab.watched;
  const run = watched?.run ?? null;
  if (!watched || !(run ? run.computation === "lean-export-check" : lab.computeSubmit.result === watched.runId && lab.computeKind === "lean-export-check")) return null;
  const display = run ? describeRun(run) : null;
  return (
    <div className="min-w-0 space-y-1.5 rounded-md border border-accent/30 bg-accent/5 px-2.5 py-2" data-riemann-lean-monitor>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-meta font-semibold text-fg">Lean export check</span>
        {display ? <StatusChip tone={display.tone} live>{display.label}</StatusChip> : <StatusChip tone="neutral" live>Reading</StatusChip>}
        {run && <span className="text-meta text-muted">{stageText(run)} · {formatProgress(run)}</span>}
        {display?.cancellable && <button type="button" onClick={() => { void lab.cancelRun(watched.runId); }} className={buttonClass("danger", "xs", "ml-auto")}>Request cancellation</button>}
      </div>
      {display && <p className="text-meta text-fg/90">{display.sentence}</p>}
      {(run?.state === "queued" || run?.state === "requested") && lab.capabilities.laneNote && <p className="text-meta text-muted">Why it may wait: {lab.capabilities.laneNote}</p>}
      {watched.connection === "lost" && <Notice tone="warning" title="Connection lost">{watched.reason}</Notice>}
      {lab.cancelMessage && <Notice tone="info" announce="polite">{lab.cancelMessage}</Notice>}
      {run?.reason && <Notice tone={run.state === "refused" ? "refusal" : "error"} announce="none" title={run.reason.code}>{run.reason.message}</Notice>}
      <p className="break-all font-mono text-meta text-muted">run {watched.runId}</p>
    </div>
  );
}

function Proofs({ lab, runs }: { lab: RiemannLabState; runs: RunsState }) {
  const [theoremName, setTheoremName] = React.useState(THEOREMS[0].name);
  const theorem = THEOREMS.find((entry) => entry.name === theoremName) ?? THEOREMS[0];
  const formal = SOURCE_RECORDS.filter((record) => record.kind === "formal_source" || record.kind === "formal_dependency");
  const others = SOURCE_RECORDS.filter((record) => !formal.includes(record));
  // Read again whenever a lean-export-check run on this installation changes state (the Lab reloads runs when one ends).
  const leanKey = runs.phase === "ready" ? runs.runs.filter((run) => run.computation === "lean-export-check").map((run) => `${run.runId}:${run.state}`).join("|") : runs.phase;
  const local = useLocalLeanChecks(true, leanKey);
  const localWord = local.phase === "ready" || local.phase === "unreadable" ? null : "Reading this installation's checks.";
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
        <WorkbenchPanel id="riemann-sources" title="Formal proof explorer" meta={<StatusChip tone="neutral">External validation is not local verification</StatusChip>}>
          <ul className="grid min-w-0 gap-2 2xl:grid-cols-2">{formal.map((record) => <SourceCard key={record.sourceId} record={record} />)}</ul>
          <details className="mt-3">
            <summary className="focusable cursor-pointer rounded text-meta font-semibold text-fg">Reports, endorsements and navigation aids ({others.length})</summary>
            <ul className="mt-2 grid min-w-0 gap-2 2xl:grid-cols-2">{others.map((record) => <SourceCard key={record.sourceId} record={record} />)}</ul>
          </details>
        </WorkbenchPanel>
        <WorkbenchPanel id="riemann-ladder" title="Verification ladder" meta={<StatusChip tone="neutral">From this installation&apos;s own runs</StatusChip>}>
          <LocalLadder local={local} />
          <div className="mt-3"><RunLeanCheck lab={lab} /></div>
          <Kicker className="mt-3">Why local replay is blocked here</Kicker>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-meta text-muted">{LOCAL_REPLAY_BLOCKERS.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2"><Kicker>Local route: checking published exports on ARM64</Kicker><StatusChip tone={local.checks.length ? "waiting" : "neutral"}>{localWord ?? (local.checks.length ? `${local.checks.length} check${local.checks.length === 1 ? "" : "s"} run here` : "Not run here")}</StatusChip></div>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-meta text-muted">{ARM64_EXPORT_ROUTE.map((stage) => <li key={stage} className="break-words">{stage}</li>)}</ol>
          <p className="mt-1 text-meta text-muted">Its result is a locally checked published export: not a source rebuild, and not proof that the export came from the pinned revision.</p>
          <p className="mt-2 text-meta text-muted">No stage here shows “RH verified here”: completed external reports and missing local stages are shown as they are.</p>
        </WorkbenchPanel>
        <WorkbenchPanel id="riemann-lean-development" title="Development record · DGX Spark" meta={<StatusChip tone="neutral">Not run on this installation</StatusChip>}>
          <DevelopmentRecord />
        </WorkbenchPanel>
      </div>
      <WorkbenchPanel id="riemann-theorems" title="Theorem catalog">
        <p className="mb-2 text-meta text-muted">Exact scope: RH and GRH for Dirichlet L-functions only, plus Theorem T (H-ZK-4): a paper proof about class groups of Z[√−p] (internally proved · independently ai-reviewed · novelty unconfirmed; not formalized in Lean, not externally peer-reviewed, and not about any L-function).</p>
        <p className="mb-2 text-meta text-muted">Also paper statements about hash-chain signature encodings, none formalized in Lean or externally peer-reviewed: Theorem L, credited to PR #17 of MuncleUscles/post-quantum-signatures (not this project&apos;s), and Theorems G and N, proved here as stronger forms of statements in that note. Each record&apos;s external-verification line gives its exact attribution and review status.</p>
        <ul className="space-y-1" role="radiogroup" aria-label="Declaration">
          {THEOREMS.map((entry) => (
            <li key={entry.name}>
              <button type="button" role="radio" aria-checked={entry.name === theorem.name} onClick={() => setTheoremName(entry.name)} className={`focusable w-full break-all rounded-md border px-2 py-1 text-left font-mono text-meta ${entry.name === theorem.name ? "border-accent/60 text-fg" : "border-line text-muted hover:text-fg"}`}>{entry.name}</button>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-2" aria-live="polite">
          <Kicker>Selected declaration</Kicker>
          <p className="break-all font-mono text-sm text-fg">{theorem.name}{theorem.alias ? ` : ${theorem.alias}` : ""}</p>
          <MonoBlock label="Statement source text">{theorem.statementSource}</MonoBlock>
          <p className="text-meta text-fg/90">{theorem.plainStatement}</p>
          <FactList rows={[
            { label: "Scope", value: words(theorem.scope) },
            { label: "Exceptions", value: <ul className="list-disc space-y-0.5 pl-4">{theorem.exceptions.map((item) => <li key={item}>{item}</li>)}</ul> },
            { label: "Not this", value: <ul className="list-disc space-y-0.5 pl-4">{theorem.notThis.map((item) => <li key={item}>{item}</li>)}</ul> },
            { label: "Axioms reported", value: theorem.permittedAxiomsReported.join(", ") || "None: not a formal statement", mono: theorem.permittedAxiomsReported.length > 0 },
            { label: "Read from", value: theorem.statementLocation.map((location) => `${location.sourceId}: ${location.path}`).join("; ") },
            { label: "Elaborated type", value: exportCheckSummary(theorem.name)?.printedStatement ? <span className="whitespace-pre-wrap break-words font-mono">{exportCheckSummary(theorem.name)!.printedStatement}</span> : "Not exported here" },
            { label: "Statement review", value: words(theorem.statementStatus) },
            { label: "External verification", value: `${words(theorem.externalVerification)} — ${theorem.externalVerificationScope}` },
            { label: "Local verification (this installation)", value: localWord ?? localDeclarationCheck(theorem.name, local.checks) },
            { label: "Development record (DGX Spark)", value: `${words(theorem.localVerification)}${theorem.localVerificationScope ? ` — ${theorem.localVerificationScope}` : ""}. Not run on this installation.` },
            { label: "Pinned source", value: declarationSource(theorem.name) },
            { label: "Elaborated dependencies", value: elaboratedDependencies(theorem.name) },
            { label: "Cards relying on it (development record)", value: cardStates(theorem.name) },
          ]} />
        </div>
      </WorkbenchPanel>
    </div>
  );
}

/** The partial declaration index's pinned location (P00-T05); labelled partial, never a computed graph. */
function declarationSource(name: string): React.ReactNode {
  const entry = DECLARATION_INDEX.find((d) => d.name === name);
  if (!entry) return "Not in the partial declaration index";
  const l = entry.location;
  return <span className="break-words" title={DECLARATION_INDEX_SCOPE}><span className="font-mono">{l.path}{l.line ? `:${l.line}` : ""} @ {l.revision.slice(0, 8)}</span> · blob {l.blob.slice(0, 8)} · partial index</span>;
}

/**
 * The statement's direct elaborated dependencies read from the pinned export (P00-T05), each with its origin; one level
 * further for an indexed definition it names. Absent from every acquired export: said so, never inferred.
 */
function elaboratedDependencies(name: string): React.ReactNode {
  const entry = ELABORATED_DEPENDENCIES[name];
  const o = ELABORATED_DEPENDENCY_ORIGIN;
  if (!entry) return "In no acquired export; edges are source text only";
  const direct = entry.valueConstants ?? entry.typeConstants;
  return (
    <span className="break-words">
      <span className="font-mono">{direct.join(", ") || "none"}</span>
      {direct.filter((c) => ELABORATED_DEPENDENCIES[c]?.valueConstants).map((c) => <span key={c} className="block font-mono text-muted">{c} := … {ELABORATED_DEPENDENCIES[c].valueConstants!.length} constants, incl. {ELABORATED_DEPENDENCIES[c].valueConstants!.filter((v) => /[a-z]/.test(v[0]) || v.includes("LFunction") || v.includes("Dirichlet")).slice(0, 4).join(", ")}</span>)}
      <span className="block text-muted">from {o.exportTarget} (sha256 {o.exportSha256.slice(0, 8)}…, {o.exporter}, Lean {o.leanGithash.slice(0, 8)}); statement level only</span>
    </span>
  );
}

/** Each card's recorded evidence state for this statement (P00-T06): external and the development record kept separate. */
function cardStates(name: string): React.ReactNode {
  const rows = cardEvidence().flatMap((card) => card.statements.filter((s) => s.theoremName === name).map((s) => ({ cardId: card.cardId, s })));
  if (!rows.length) return "No card relies on it";
  return <ul className="list-disc space-y-0.5 pl-4">{rows.map(({ cardId, s }) => <li key={cardId} className="break-words"><span className="font-mono">{cardId}</span>: external {words(s.external)}, development record {words(s.local.replace(/^local_/, ""))}</li>)}</ul>;
}

function Execution({ runs, lab }: { runs: RunsState; lab: RiemannLabState }) {
  const watched = lab.watched;
  const run = watched?.run ?? null;
  if (runs.phase === "loading") return <LoadingLine>Reading recorded runs.</LoadingLine>;
  if (runs.phase === "unreadable") return <Notice tone="warning" title="Runs could not be read">{runs.reason}</Notice>;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
      <WorkbenchPanel id="riemann-trace" title="Attempt timeline" meta={<StatusChip tone="neutral">Observed events only</StatusChip>}>
        <p className="mb-2 text-meta text-muted">Read-only evidence of recorded lifecycle events: HTTP owner → durable ledger → existing worker → evidence. Nothing here is decorative activity.</p>
        {runs.runs.length > 0 && (
          <label className="mb-3 flex min-w-0 flex-col gap-1 text-meta">
            <span className="font-semibold text-muted">Run</span>
            <Select size="sm" className="min-w-0" value={watched?.runId ?? ""} onChange={(event) => lab.watch(event.currentTarget.value || null)}>
              <option value="">Choose a recorded run</option>
              {runs.runs.map((entry) => { const summary = summarizeRun(entry); return <option key={entry.runId} value={entry.runId}>{summary.title} · {summary.state.label} · {summary.when}</option>; })}
            </Select>
          </label>
        )}
        {!watched ? (
          <EmptyState title={runs.runs.length ? "No run selected" : "No recorded attempts"}>{runs.runs.length ? "Choose a run to read its recorded events." : "Events appear here once a run is queued from Exports."}</EmptyState>
        ) : watched.events.length === 0 ? (
          <EmptyState title="No events recorded for this run">{watched.connection === "reading" ? "Reading events." : watched.reason ?? "The run has not recorded an event yet."}</EmptyState>
        ) : (
          <div className={SCROLL_X}>
            <table className="w-full text-left text-meta">
              <thead><tr className="text-muted"><th scope="col" className="py-1 pr-3">#</th><th scope="col" className="py-1 pr-3">Recorded at</th><th scope="col" className="py-1 pr-3">Event</th><th scope="col" className="py-1 pr-3">Stage</th><th scope="col" className="py-1">Detail</th></tr></thead>
              <tbody>{watched.events.map((event) => (
                <tr key={event.sequence} className="border-t border-line/60 align-top"><td className="py-1 pr-3 font-mono">{event.sequence}</td><td className="py-1 pr-3 font-mono">{event.at ?? "—"}</td><td className="py-1 pr-3">{event.kind}</td><td className="py-1 pr-3">{event.stage ?? "—"}</td><td className="break-words py-1">{event.message ?? ""}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </WorkbenchPanel>
      <WorkbenchPanel id="riemann-attempt" title="Attempt inspector">
        {run ? (
          <FactList rows={[
            { label: "State", value: describeRun(run).label },
            { label: "Run ID", value: run.runId, mono: true },
            { label: "Job ID", value: run.jobId ?? "Not reported", mono: true },
            { label: "Attempt ID", value: run.attemptId ?? "Not reported", mono: true },
            { label: "Frozen spec SHA-256", value: run.specSha256 ?? "Not reported", mono: true },
            { label: "Receipt", value: run.receiptId ?? "None yet", mono: Boolean(run.receiptId) },
            { label: "Output SHA-256", value: run.output?.sha256 ?? "No output", mono: Boolean(run.output) },
            { label: "Revision", value: String(run.revision ?? "Not reported") },
            { label: "Created / updated", value: `${run.createdAt ?? "—"} / ${run.updatedAt ?? "—"}` },
          ]} />
        ) : <p className="text-meta text-muted">No run selected.</p>}
      </WorkbenchPanel>
    </div>
  );
}

export function RiemannEvidence({ view, onView, node, onNode, runs, lab, onOpenResult }: {
  view: EvidenceView; onView: (view: EvidenceView) => void; node: string | null; onNode: (node: string | null) => void;
  runs: RunsState; lab: RiemannLabState; onOpenResult: (runId: string) => void;
}) {
  const lineage = useRiemannLineage(runs);
  const graph = lineage.state.phase === "ready" ? lineage.state.graph : null;
  const selected = graph ? defaultLineageNode(graph, node) : null;
  const [pathOnly, setPathOnly] = React.useState(false);
  const [region, setRegion] = React.useState<RegionId | null>(null);
  const select = (id: string) => { setRegion(null); onNode(id); };
  return (
    <div data-riemann-evidence className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[268px_minmax(0,1fr)_372px]">
      <aside aria-label="Sources" className="order-3 min-w-0 lg:col-span-2 2xl:order-none 2xl:col-span-1">
        <SourceFocus graph={graph} selected={selected} onSelect={select} />
      </aside>
      <div className="order-1 min-w-0 space-y-3.5 2xl:order-none">
        <section aria-labelledby="riemann-glass-box" className="min-w-0 overflow-hidden rounded-xl border border-line-strong/40 bg-gradient-to-b from-panel/80 to-bg/70">
          <header className="flex min-w-0 flex-wrap items-start gap-3 px-3.5 pb-2 pt-2.5">
            <div className="min-w-0 flex-[1_1_18rem]">
              <p className="text-2xs font-bold uppercase tracking-[0.16em] text-muted">Mathematical glass box</p>
              <h3 id="riemann-glass-box" className="mt-0.5 text-sm font-semibold text-fg">From published theorem to measured run — every link and how we know it</h3>
            </div>
            <Segmented label="Evidence view" semantics="tabs" size="xs" value={view} onChange={onView} options={EVIDENCE_VIEWS.map((id) => ({ id, label: EVIDENCE_VIEW_LABEL[id] }))} />
          </header>
          {view === "lineage" ? (
            graph ? (
              <>
                <div className="px-3.5 pb-1"><LineageLegend graph={graph} /></div>
                {graph.truncated && <div className="px-3.5 pb-1"><Notice tone="info" title="Bounded">Some lineages reached the route&apos;s 200-node bound; links beyond it are not drawn.</Notice></div>}
                {lineage.state.phase === "ready" && lineage.state.failures.length > 0 && <p className="px-3.5 text-2xs text-warm">{lineage.state.failures.length} subject{lineage.state.failures.length === 1 ? "" : "s"} could not be read: {lineage.state.failures.slice(0, 2).join("; ")}</p>}
                {graph.nodes.length ? (
                  <>
                    <div className="px-3.5 py-2"><LineageRing graph={graph} selected={selected} pathOnly={pathOnly} onSelect={select} region={region} onRegion={setRegion} /></div>
                    <RegionChips graph={graph} region={region} onRegion={setRegion} />
                    {region && <RegionDrill graph={graph} region={region} selected={selected} onSelect={select} />}
                    <PathStrip graph={graph} selected={selected} onSelect={select} />
                  </>
                ) : <div className="px-3.5 pb-3.5"><EmptyState title="No lineage recorded">No hypothesis, theorem record or computation on this installation has a lineage yet.</EmptyState></div>}
              </>
            ) : <LineageLoading state={lineage.state} />
          ) : view === "proofs" ? <div className="px-3.5 pb-3.5"><Proofs lab={lab} runs={runs} /></div> : <div className="px-3.5 pb-3.5"><Execution runs={runs} lab={lab} /></div>}
        </section>
        {view === "lineage" && graph && graph.nodes.length > 0 && (
          <section aria-labelledby="riemann-execution" className="min-w-0 overflow-hidden rounded-xl border border-line-strong/40 bg-gradient-to-b from-panel/80 to-bg/70">
            <header className="flex flex-wrap items-start gap-2 px-3.5 pb-2 pt-2.5">
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className="text-2xs font-bold uppercase tracking-[0.16em] text-muted">Execution · worker lifecycle · resource admission</p>
                <h3 id="riemann-execution" className="mt-0.5 text-sm font-semibold text-fg">The runs on this lineage, from their recorded events</h3>
              </div>
              <StatusChip tone="neutral">shared worker lane · CPU</StatusChip>
            </header>
            <ExecutionPanel graph={graph} selected={selected} lineage={lineage} />
          </section>
        )}
      </div>
      <div className="order-2 min-w-0 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)] 2xl:order-none">
        {graph ? <NodeInspector graph={graph} selected={selected} pathOnly={pathOnly} onPathOnly={setPathOnly} onSelect={select} onOpenResult={onOpenResult} />
          : <aside aria-label="Selected node" className="rounded-xl border border-line-strong/45 bg-panel/80 p-4"><p className="text-meta text-muted">{lineage.state.phase === "loading" ? "Reading the lineage." : "No lineage to inspect."}</p></aside>}
      </div>
    </div>
  );
}
