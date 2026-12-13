"use client";

import { useEffect, useRef, useState } from "react";
import { executionMemoryGib, type PackageExecutionMemoryReport, type ExecutionMemoryObservationRow } from "@/lib/receipts/execution-memory-observations";

import type { SelectedRunCapabilityReport } from "@/lib/system/hardware/capability-server";

function at(value: number | null): string {
  if (value === null) return "unrecorded";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : `${value} ms since epoch`;
}

function RunCapabilityCheck({ packageId, runId }: { packageId: string; runId: string }) {
  const [report, setReport] = useState<SelectedRunCapabilityReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(0);
  useEffect(() => () => { active.current += 1; }, []);
  async function inspect() {
    const request = ++active.current;
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/lab/engines/${encodeURIComponent(packageId)}/capability?runId=${encodeURIComponent(runId)}`, { cache: "no-store" });
      const value = await response.json() as SelectedRunCapabilityReport;
      if (!response.ok || value.status !== "available") throw new Error(value.reason ?? `Capability inspection answered HTTP ${response.status}.`);
      if (value.version !== 1 || value.packageId !== packageId || value.runId !== runId || !Array.isArray(value.observations)) throw new Error("Capability inspection returned another configuration.");
      if (active.current === request) setReport(value);
    } catch (cause) { if (active.current === request) setError(cause instanceof Error ? cause.message : "Capability inspection failed."); }
    finally { if (active.current === request) setLoading(false); }
  }
  return <div className="mt-2">
    <button type="button" disabled={loading} onClick={() => void inspect()} className="focusable rounded border border-line px-2 py-1 text-accent disabled:opacity-50">{loading ? "Checking configuration…" : "Check this configuration here"}</button>
    {error && <p role="alert" className="text-warm">{error}{report ? " Previous inspection retained." : ""}</p>}
    {report && <div className="mt-1 space-y-1">
      <p>Advisory inspection · {report.readAt}. Current controls and admission are unchanged.</p>
      {report.reason && <p>{report.reason}</p>}
      {report.observations.map(({ eventId, evaluation }) => <div key={eventId}>
        <p className="font-medium">{evaluation.status === "measured" ? "Successful execution witnessed for the recorded scope" : evaluation.status === "missing-files" ? "Required files are missing now" : evaluation.status === "disabled" ? "Current policy or a known requirement blocks this configuration" : evaluation.status === "allowed-untested" ? "Declared checks met; untested for this scope" : "Capability unresolved"}</p>
        <p>Current requirements: {evaluation.requirementsMet ? "declared checks met" : "not established as met"}. Historical success does not verify current file bytes.</p>
        {evaluation.evidence.witnesses.map(witness => <p key={witness.row.eventId}><a className="text-accent underline" href={`/runs/${encodeURIComponent(witness.row.runId)}`}>Receipt {witness.row.runId.slice(0, 8)}</a> · {witness.row.observation.outcome} · {witness.memoryCoverage}. Unrecorded: {witness.unknownFields.join(", ") || "none in the comparison"}. Unavailable counters: {witness.unavailableMetrics.join(", ") || "none"}.</p>)}
        <details><summary className="cursor-pointer text-accent">Reasons and exact dependencies</summary>
          {evaluation.reasons.map((reason, index) => <p key={`${reason.code}-${index}`}>{reason.message}</p>)}
          {report.adapterFiles.map(adapter => <p key={adapter.sha256} className="break-all font-mono">Selected Run adapter: {adapter.locator} · SHA-256 {adapter.sha256}</p>)}
          {evaluation.missingFiles.map(file => <p key={file.artifact.locator}>{file.artifact.locator}{file.installCommand ? <code className="ml-1">{file.installCommand.join(" ")}</code> : " · no established install command"}</p>)}
        </details>
      </div>)}
    </div>}
  </div>;
}

function RecordedMemoryRow({ row }: { row: ExecutionMemoryObservationRow }) {
  const p = row.observation;
  const m = p.metrics;
  const metric = (key: keyof typeof m) => <span title={`${m[key].valueBytes ?? "unrecorded"} bytes; ${m[key].samples} samples; first ${at(m[key].firstSampleMs)}; last ${at(m[key].lastSampleMs)}; largest gap ${m[key].maxGapMs ?? "unrecorded"} ms`}>{executionMemoryGib(m[key].valueBytes)}</span>;
  return (
    <tr className="border-t border-line/50 align-top">
      <td className="p-2"><a className="focusable font-mono text-accent hover:underline" href={`/runs/${encodeURIComponent(row.runId)}`}>{row.runId.slice(0, 8)}</a>
        <div>{p.outcome} execution · current Run {row.runStatus ?? "unrecorded"}</div>
        <div className="text-muted">recorded {row.recordedAt}</div>
        {p.workload.packageId && <RunCapabilityCheck key={`${p.workload.packageId}:${row.runId}`} packageId={p.workload.packageId} runId={row.runId} />}
        {row.recordedFactsForRun > 1 && <div className="text-warm">{row.recordedFactsForRun} memory facts for this Run; none selected as authoritative over the others.</div>}
      </td>
      <td className="p-2">{p.rig.gpuName ?? "GPU unrecorded"}<div>{p.rig.memoryArchitecture} · {p.rig.memoryPolicy ?? "policy unrecorded"}</div>
        <div>{p.workload.bound.width ?? "?"}×{p.workload.bound.height ?? "?"} bound · {p.workload.bound.frameCount === null ? "bound frame count unrecorded" : `${p.workload.bound.frameCount} bound frames`}</div>
        <div>{p.workload.bound.fps ?? "?"} fps · {p.workload.bound.durationSeconds ?? "?"} s bound</div>
      </td>
      <td className="p-2">{metric("deviceMemoryUsedPeak")}<div className="text-muted">device-wide</div>{metric("hostMemoryUsedPeak")}<div className="text-muted">host-wide</div></td>
      <td className="p-2">{executionMemoryGib(p.baseline.hostMemAvailableBytes)} before submit<div>{metric("hostMemAvailableMin")} lowest observed</div><div>{metric("swapFreeMin")} swap free, lowest</div></td>
      <td className="p-2">{p.coverage.attribution} · {p.coverage.continuity}<div>history window {at(p.window.startMs)} → {at(p.window.endMs)}</div><div>{p.coverage.retainedSamples} retained · {p.coverage.failedSamples ?? "?"} failed</div>
        <div>{p.coverage.truncatedSamples} truncated · {p.coverage.excludedSamples} excluded · {p.coverage.restartGaps} restart gaps</div>
        <details className="mt-1"><summary className="cursor-pointer text-accent">All counters and provenance</summary><pre className="max-h-80 max-w-xl overflow-auto whitespace-pre-wrap text-2xs">{JSON.stringify({ eventId: row.eventId, eventKey: row.eventKey, ...p }, null, 2)}</pre></details>
      </td>
    </tr>
  );
}

/** An explicit read per package, with no mount fetch or polling timer. */
export function PackageMemoryTable({ packageId }: { packageId: string }) {
  const [report, setReport] = useState<PackageExecutionMemoryReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function load(older = false) {
    setLoading(true); setError(null);
    const cursor = older && report && report.scan.nextBeforeSequence !== null && report.scan.asOfSequence !== null
      ? `?asOf=${report.scan.asOfSequence}&before=${report.scan.nextBeforeSequence}` : "";
    try {
      const response = await fetch(`/api/lab/engines/${encodeURIComponent(packageId)}/memory${cursor}`, { cache: "no-store" });
      const value = await response.json() as PackageExecutionMemoryReport;
      if (!response.ok || value.status !== "available") throw new Error(value.reason ?? `Memory observations answered HTTP ${response.status}.`);
      if (value.version !== 1 || value.packageId !== packageId || !Array.isArray(value.groups) || !value.scan) throw new Error("Memory observations returned an invalid report.");
      setReport(value);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Memory observations could not be read."); }
    finally { setLoading(false); }
  }
  return <div className="mt-2">
    <button type="button" disabled={loading} title="How much memory past Runs of this engine were recorded using. A read: it changes nothing." className="focusable rounded border border-line/70 px-1.5 py-0.5 text-2xs text-muted hover:border-line-strong hover:text-accent disabled:opacity-50" onClick={() => void load()}>{loading ? "Reading memory…" : report ? "Read latest memory observations" : "Read memory observations"}</button>
    {error && <p role="alert" className="mt-1 text-meta text-warm">{error}{report ? " Showing the previous page." : ""}</p>}
    {report && <div className="mt-2 space-y-2 rounded border border-line bg-panel-2/40 p-2">
      <p className="text-meta text-muted">Recorded observations across rigs, in GiB (2³⁰ bytes). Shared-pool device and host readings overlap; other consumers are included. Sampled peaks can miss brief spikes. These are observations, not package requirements or admission floors.</p>
      <p className="text-meta">This page: {report.scan.verifiedObservations} observations from {report.scan.distinctRunsRead} Runs read; {report.scan.candidateEvents}/{report.scan.limit} candidate slots used; {report.scan.unreadableEvents} candidates in {report.scan.unreadableRuns.length} unreadable Runs; {report.scan.excludedEvents} excluded candidates. Receipt sequence cutoff {report.scan.asOfSequence}.</p>
      {report.scan.verifiedObservations === 0 && <p className="text-meta text-muted">No verified execution-memory observation on this page. Historical Runs without recorded observations remain unmeasured.</p>}
      {report.scan.unreadableRuns.map((row) => <p key={row.runId} className="text-meta text-warm"><a className="text-accent underline" href={`/runs/${encodeURIComponent(row.runId)}`}>{row.runId.slice(0, 8)}</a>: {row.reason}</p>)}
      {report.groups.map((group) => <section key={group.id} className="space-y-1">
        <p className="text-meta">{group.completeRecordedConfiguration ? "Matching recorded rig, engine, package and bound geometry" : "Incomplete provenance — this observation is not grouped with another Run"} · {group.distinctRuns} Runs · {group.rows.length} observations</p>
        {!group.completeRecordedConfiguration && <p className="text-2xs text-muted">Unrecorded or unverified: {group.unknownFields.join(", ")}</p>}
        <p className="break-all font-mono text-2xs text-muted">{group.rows[0].observation.workload.revisionId ?? "Package revision unrecorded in memory evidence"} · model {group.rows[0].observation.workload.modelManifestSha256 ?? "unrecorded"}</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-2xs"><thead className="text-muted"><tr><th className="p-2">Run and execution outcome</th><th className="p-2">Recorded rig and bound slots</th><th className="p-2">Sampled used peaks</th><th className="p-2">Host available and swap free</th><th className="p-2">Coverage</th></tr></thead><tbody>{group.rows.map((row) => <RecordedMemoryRow key={row.eventId} row={row} />)}</tbody></table></div>
      </section>)}
      {report.scan.nextBeforeSequence !== null ? <button type="button" disabled={loading} onClick={() => void load(true)} className="focusable rounded border border-line px-2 py-1 text-meta text-accent disabled:opacity-50">Read older observations</button>
        : <p className="text-2xs text-muted">No older candidates at this sequence cutoff.{report.scan.beforeSequence !== null ? " Earlier pages are not included in this page." : ""}</p>}
    </div>}
  </div>;
}
