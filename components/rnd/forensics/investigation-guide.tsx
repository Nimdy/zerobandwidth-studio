"use client";
import type { KeyboardEvent } from "react";
import { coverageFor, INSTRUMENT_STATE_LABELS } from "@/lib/forensics/investigation-map";
import { coverageTarget, investigationGuide, partitionGuideActions, type GuideAction } from "@/lib/forensics/investigation-guide";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { formatBytes, toolInputLimit } from "./analyst-tools";
import { useKnownLineages } from "./use-known-lineages";
import styles from "./investigation-map.module.css";

const activate = (run: () => void) => (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); run(); } };

/** Every guide action is navigation inside the workspace. None admits a job or writes a record:
 * "Prepare" opens the instrument, whose own control admits; a finding opens the existing drawer. */
export function performGuideAction(w: AnalystWorkspace, action: GuideAction) {
  if (action.kind === "run-instrument" && action.analyzerId) { w.chooseTool(action.analyzerId); w.setTab("analyze"); }
  else if (action.kind === "open-analysis" && action.receiptId) { w.openReceipt(action.receiptId); w.setTab("analyze"); }
  else if (action.kind === "review-interval" && action.target) w.focusCoverage(action.target);
  else if (action.kind === "compare") w.setTab("compare");
  else if (action.kind === "create-finding") w.beginSourceFinding();
  else if (action.kind === "continue-report") w.setTab("reports");
  else if (action.kind === "run-controls") w.setTab("history");
}

export function guideFor(w: AnalystWorkspace, lineages: Parameters<typeof investigationGuide>[0]["lineages"]) {
  if (!w.detail || !w.evidenceId) return null;
  return investigationGuide({ detail: w.detail, evidenceId: w.evidenceId, tools: w.tools, inputLimit: id => toolInputLimit(id, w.analyzers),
    findings: w.investigation?.caseId === w.caseId ? w.investigation.findings : null, lineages });
}

function GuideBody({ workspace: w }: { workspace: AnalystWorkspace }) {
  const { lineages, error } = useKnownLineages(w.caseId, w.detail?.audit.length);
  const guide = guideFor(w, error ? null : lineages);
  if (!guide || !w.detail) return <p className={styles.note}>Select preserved evidence to see what is recorded for it and what you can do next.</p>;
  const coverage = coverageFor(w.detail, w.evidenceId), measured = coverage?.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals) ?? [];
  const { identity, counts, unexamined } = guide, unit = guide.measured.unit;
  const { primary, more } = partitionGuideActions(guide.actions);
  const action = (a: GuideAction, compact = false) => <li key={a.key}><button type="button" className={compact ? styles.guideLink : styles.guideAction} onClick={() => performGuideAction(w, a)} data-guide-action={a.kind} title={a.detail}><strong>{a.label}</strong>{!compact && <small>{a.detail}</small>}</button></li>;
  const extent = guide.measured.extent, interval = coverage?.kind === "video" || coverage?.kind === "audio";
  const firstGap = unexamined.targets.find(Boolean);
  const unresolved = counts.failed + counts.unsupported;
  return <div className={styles.guide} aria-label="Guided investigation" data-evidence-id={w.evidenceId}>
    <section aria-label="What this evidence is"><span className={styles.eyebrow}>WHAT THIS IS</span>
      <h3 className={styles.guideTitle} title={identity.filename}><span className={styles.kind} data-kind={identity.kind}>{identity.kind}</span>{identity.filename}</h3>
      <p className={styles.guideMeta}>{identity.declaredMime ?? "undeclared type"} · {formatBytes(identity.byteLength)} · <code title={identity.sha256}>SHA-256 {identity.sha256.slice(0, 12)}…</code></p>
      {identity.facts.length ? <dl className={styles.guideFacts}>{identity.facts.map(f => <div key={f.label}><dt>{f.label}</dt><dd><button type="button" className={styles.link} title={`From receipt ${f.receiptId}`} onClick={() => w.openReceipt(f.receiptId)}>{f.value}</button></dd></div>)}</dl>
        : <p className={styles.note}>Native format UNKNOWN · no completed Container or Metadata receipt. The declared type is the uploader&apos;s statement.</p>}
    </section>
    <dl className={styles.guideStatus} aria-label="Investigation status at a glance">
      <div><dt>Analyses</dt><dd>{counts.completed} of {guide.instruments.length}</dd><small>{unresolved ? `${unresolved} failed or refused` : counts.running ? `${counts.running} running` : "completed"}</small></div>
      <div><dt>Measured</dt><dd>{interval ? extent ? `${(guide.measured.covered / extent * 100).toFixed(guide.measured.covered && guide.measured.covered / extent < .001 ? 3 : 1)}%` : "UNKNOWN" : "—"}</dd><small>{interval ? `${guide.measured.covered.toLocaleString()} ${unit}` : "no region recorded"}</small></div>
      <div><dt>Unexamined</dt><dd>{interval ? unexamined.known ? (unexamined.total ?? 0).toLocaleString() : "UNKNOWN" : "—"}</dd><small>{interval ? unexamined.known ? `${unit} · ${unexamined.gaps.length} ${unexamined.gaps.length === 1 ? "gap" : "gaps"}` : "no recorded extent" : "not stated"}</small>
        {firstGap && <button type="button" className={styles.link} onClick={() => w.focusCoverage(firstGap)}>Review first →</button>}</div>
    </dl>
    <section aria-label="Next investigator actions"><span className={styles.eyebrow}>NEXT</span>
      {primary.length ? <ul className={styles.guideActions}>{primary.map(a => action(a))}</ul> : <p className={styles.note}>No further action applies to this source with the instruments currently offered.</p>}
      {more.length > 0 && <details className={styles.guideMore}><summary>More actions · {more.length}</summary><ul className={styles.guideActions}>{more.map(a => action(a, true))}</ul></details>}
    </section>
    <section aria-label="What was measured"><span className={styles.eyebrow}>MEASURED</span>
      {coverage && (coverage.kind === "video" || coverage.kind === "audio") ? <>
        <p className={styles.guideStat}>{guide.measured.covered.toLocaleString()} {unit} in {guide.measured.windows} {guide.measured.windows === 1 ? "window" : "windows"}{extent ? ` · ${(guide.measured.covered / extent * 100).toFixed(guide.measured.covered && guide.measured.covered / extent < .001 ? 3 : 1)}% of ${extent.toLocaleString()}` : " · stream extent UNKNOWN"}</p>
        {extent ? <svg className={styles.guideBar} viewBox="0 0 1000 14" preserveAspectRatio="none" role="group" aria-label={`Measured windows on the recorded ${extent.toLocaleString()}-${coverage.unit} axis`}>
          <rect x="0" y="2" width="1000" height="10" className={styles.trackEmpty} />
          {measured.map(i => { const target = coverageTarget(w.evidenceId, coverage, i, "measured", i), open = () => target ? w.focusCoverage(target) : w.openReceipt(i.receiptId);
            return <rect key={`${i.receiptId}-${i.start}`} x={i.start / extent * 1000} y="2" width={Math.max(4, (i.end - i.start + 1) / extent * 1000)} height="10" className={styles.measured} tabIndex={0} role="button" aria-label={`${i.label}. ${target ? "Open in the viewer" : "Open receipt"}`} onClick={open} onKeyDown={activate(open)}><title>{i.label}</title></rect>; })}
        </svg> : <p className={styles.note}>No navigation receipt records the whole-stream length, so the share measured cannot be stated.</p>}
        {guide.inspections && guide.inspections.active.length + guide.inspections.unsuccessful.length + guide.inspections.remeasured > 0 && <ul className={styles.guideActivity} aria-label="Inspections that have not added coverage">
          {guide.inspections.active.map(i => <li key={`a${i.start}-${i.end}`} data-activity="active"><button type="button" className={styles.link} onClick={() => w.setTab("history")}>{i.status === "queued" ? "Queued" : "Running"} · requested {coverage.kind === "video" ? "ordinals" : "samples"} {i.start.toLocaleString()}–{i.end.toLocaleString()}</button><small>Not measured until its receipt is sealed</small></li>)}
          {guide.inspections.unsuccessful.map(i => <li key={`u${i.receiptId ?? i.start}`} data-activity="unsuccessful">{i.receiptId ? <button type="button" className={styles.link} onClick={() => w.openReceipt(i.receiptId!)}>Failed · requested {i.start.toLocaleString()}–{i.end.toLocaleString()}</button> : <span>Failed · requested {i.start.toLocaleString()}–{i.end.toLocaleString()}</span>}<small>{i.detail} · coverage unchanged</small></li>)}
          {guide.inspections.remeasured > 0 && <li data-activity="remeasured"><span>{guide.inspections.remeasured.toLocaleString()} {unit} measured by more than one window</span><small>Each is counted once</small></li>}
        </ul>}
      </> : <p className={styles.note}>No region or interval coverage is recorded for {coverage?.kind === "image" ? "still images" : "this kind of source"}. Each instrument reports on the stored raster or file as its receipt describes.</p>}
    </section>
    <section aria-label="What remains unexamined"><span className={styles.eyebrow}>NOT YET EXAMINED</span>
      {coverage && (coverage.kind === "video" || coverage.kind === "audio") ? unexamined.known
        ? unexamined.gaps.length ? <><p className={styles.guideStat}>{unexamined.total!.toLocaleString()} {unit} in {unexamined.gaps.length} {unexamined.gaps.length === 1 ? "gap" : "gaps"}</p>
          <ul className={styles.guideGaps}>{unexamined.gaps.slice(0, 3).map((g, i) => { const t = unexamined.targets[i]; return <li key={g.start}>{t ? <button type="button" className={styles.link} onClick={() => w.focusCoverage(t)}>{g.start.toLocaleString()}–{g.end.toLocaleString()}</button> : <span>{g.start.toLocaleString()}–{g.end.toLocaleString()}</span>} <small>{(g.end - g.start + 1).toLocaleString()} {unit}</small></li>; })}</ul>
          {unexamined.gaps.length > 3 && <button type="button" className={styles.link} onClick={() => w.setTab("coverage")}>All {unexamined.gaps.length} gaps on the coverage map →</button>}</>
          : <p className={styles.guideStat}>None: measured windows cover the whole recorded extent.</p>
        : <p className={styles.note}>UNKNOWN. {unexamined.extentRefusal ?? "Without a recorded whole-stream extent no portion can be called unexamined."}</p>
        : <p className={styles.note}>Not stated. No instrument here records a measured region of a still image, so examined and unexamined areas are not distinguished.</p>}
    </section>
    <section aria-label="Analyses for this source"><span className={styles.eyebrow}>ANALYSES · {counts.completed} OF {guide.instruments.length} COMPLETED</span>
      <ul className={styles.guideInstruments}>{guide.instruments.map(i => <li key={i.analyzerId} data-analyzer={i.analyzerId} data-state={i.state}>
        <div><span className={`${styles.state} ${styles[i.state]}`}>{i.label}</span><small>{INSTRUMENT_STATE_LABELS[i.state]}</small></div>
        <p>{i.explanation}</p>
        {i.next && <button type="button" className={styles.link} onClick={() => performGuideAction(w, i.next!)}>{i.next.label} →</button>}
      </li>)}</ul>
    </section>
  </div>;
}

/** The inspector's Guide tab: the evidence in focus, read from its records, and the existing actions that apply. */
export function InvestigationGuide({ workspace: w }: { workspace: AnalystWorkspace }) {
  if (!w.detail) return <p className={styles.note}>Select an investigation to see guidance for its evidence.</p>;
  return <GuideBody key={w.caseId} workspace={w} />;
}
