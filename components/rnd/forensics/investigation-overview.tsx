"use client";

import { useMemo } from "react";
import Link from "next/link";
import { isReconstructionMethod, RECONSTRUCTION_METHOD_LABEL, reconstructionWorkspaceRoute } from "@/lib/forensics/scene-source-types";
import { coverageFor, INSTRUMENT_STATE_LABELS, INSTRUMENT_STATE_MEANING, mediaKind, unionLength, type InstrumentState } from "@/lib/forensics/investigation-map";
import { partitionGuideActions, type GuideAction } from "@/lib/forensics/investigation-guide";
import { caseProgress, recentActivity, STATE_ORDER, type CaseProgress } from "@/lib/forensics/workspace-stages";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { formatBytes, formatTime } from "./analyst-tools";
import { EmptyState } from "./analyst-primitives";
import { performGuideAction } from "./investigation-guide";
import { useInvestigationGuide } from "./use-investigation-guide";
import { MediaPreview } from "./media-preview";
import { ForensicIcon, kindIcon, type ForensicIconName } from "./forensic-icons";
import shared from "./analyst-workspace.module.css";
import styles from "./investigation-overview.module.css";

type Props = { workspace: AnalystWorkspace };
const ACTION_ICON: Record<GuideAction["kind"], ForensicIconName> = { "run-instrument": "analyze", "open-analysis": "receipt", "review-interval": "coverage", compare: "compare", "create-finding": "flag", "continue-report": "reports", "run-controls": "history" };

/** Recorded analysis states for the whole case, as a ring. Not run is hollow: it is no measurement of absence. */
function StatusRing({ progress }: { progress: CaseProgress }) {
  const r = 52, c = 2 * Math.PI * r, total = progress.total || 1;
  let offset = 0;
  const arcs = STATE_ORDER.filter(s => s !== "not-run" && progress.counts[s]).map(s => { const len = progress.counts[s] / total * c, arc = { s, len, offset }; offset += len; return arc; });
  return <div className={styles.ring}>
    <svg viewBox="0 0 132 132" width="132" height="132" role="img" aria-label={`${progress.counts.completed} of ${progress.total} instrument analyses recorded complete`}>
      <circle cx="66" cy="66" r={r} className={styles.ringTrack} />
      {arcs.map(a => <circle key={a.s} cx="66" cy="66" r={r} className={styles.ringArc} data-state={a.s} strokeDasharray={`${Math.max(0, a.len - 2)} ${c}`} strokeDashoffset={-a.offset} transform="rotate(-90 66 66)" />)}
    </svg>
    <div className={styles.ringCenter}><strong>{progress.counts.completed}<span>/{progress.total}</span></strong><small>recorded</small></div>
  </div>;
}

function NextAction({ workspace: w }: Props) {
  const guide = useInvestigationGuide(w);
  if (!w.evidence || !guide || !Array.isArray(guide.actions)) return <section className={`${styles.card} ${styles.next}`} aria-label="Next action"><h3 className={styles.cardTitle}>Next action</h3><p className={shared.muted}>Select or acquire a source to see what applies to it.</p></section>;
  const { primary } = partitionGuideActions(guide.actions), [first, ...rest] = primary;
  return <section className={`${styles.card} ${styles.next}`} aria-label="Next action">
    <h3 className={styles.cardTitle}>Next action<span title={w.evidence.originalFilename}>for {w.evidence.originalFilename}</span></h3>
    {first ? <button type="button" className={styles.nextPrimary} onClick={() => performGuideAction(w, first)} data-guide-action={first.kind}>
      <span className={styles.nextIcon}><ForensicIcon name={ACTION_ICON[first.kind]} size={22} /></span>
      <span><strong>{first.label}</strong><small>{first.detail}</small></span>
      <span className={styles.nextGo} aria-hidden="true"><ForensicIcon name="arrowRight" size={18} /></span>
    </button> : <p className={shared.muted}>No further action applies with the instruments currently offered.</p>}
    {rest.length > 0 && <ul className={styles.nextMore}>{rest.map(a => <li key={a.key}><button type="button" onClick={() => performGuideAction(w, a)} title={a.detail}><ForensicIcon name={ACTION_ICON[a.kind]} size={15} />{a.label}</button></li>)}</ul>}
    <p className={styles.fine}>Guidance navigates only; nothing runs until an instrument&apos;s own control is used.</p>
  </section>;
}

function EvidenceGallery({ workspace: w, progress }: Props & { progress: CaseProgress }) {
  const d = w.detail!;
  return <section className={styles.gallerySection} aria-label="Evidence in this case">
    <div className={styles.sectionHead}><h3>Evidence<span>{d.evidence.length} preserved {d.evidence.length === 1 ? "source" : "sources"}</span></h3>
      <div><button type="button" className={shared.textButton} onClick={() => w.setTab("coverage")}><ForensicIcon name="coverage" size={14} />Coverage map</button><button type="button" className={shared.textButton} onClick={() => w.setTab("evidence")}>All evidence<ForensicIcon name="arrowRight" size={14} /></button></div></div>
    {!d.evidence.length ? <div className={styles.emptyGallery}><ForensicIcon name="upload" size={26} /><strong>No evidence acquired yet</strong><span>Use Acquire in the header. The original bytes are preserved before any inspection.</span></div>
      : <ul className={styles.gallery}>{d.evidence.map((e, i) => {
        const p = progress.sources.find(s => s.evidenceId === e.id), kind = mediaKind(e.declaredMime), selected = w.evidenceId === e.id;
        const cov = kind === "video" || kind === "audio" ? coverageFor(d, e.id) : null, measured = cov?.extent ? unionLength(cov.tracks.find(t => t.id === "measured")?.intervals ?? []) / cov.extent.value : null;
        const unresolved = (p?.counts.failed ?? 0) + (p?.counts.unsupported ?? 0);
        return <li key={e.id} className={styles.sourceCard} data-selected={selected || undefined}>
          <MediaPreview detail={d} evidence={e} />
          <button type="button" className={styles.sourceMain} aria-pressed={selected} onClick={() => w.chooseEvidence(e.id)} title={e.originalFilename}>
            <span className={styles.sourceText}>
              <span className={styles.sourceTop}><span className={styles.kindChip} data-kind={kind}><ForensicIcon name={kindIcon(kind)} size={13} />{kind === "other" ? "Source" : kind}</span><em>{String(i + 1).padStart(2, "0")}</em></span>
              <strong>{e.originalFilename}</strong>
              <small>{e.declaredMime ?? "undeclared type"} · {formatBytes(e.original.byteLength)}</small>
            </span>
          </button>
          <div className={styles.sourceFoot}>
            {p && <div className={styles.sourceState}><span className={shared.stateBar} aria-hidden="true">{STATE_ORDER.map(s => p.counts[s] ? <i key={s} data-state={s} style={{ flexGrow: p.counts[s] }} /> : null)}</span>
              <small>{p.counts.completed} of {p.total} recorded{unresolved ? ` · ${unresolved} failed or refused` : ""}{p.counts.running ? ` · ${p.counts.running} running` : ""}</small></div>}
            {cov && <small className={styles.coverage} title="Share of the recorded whole-stream axis measured by completed windows">{cov.extent ? `${(measured! * 100).toFixed(measured! > 0 && measured! < .001 ? 3 : 1)}% measured` : "Extent UNKNOWN"}</small>}
            <button type="button" className={styles.examine} onClick={() => { w.chooseEvidence(e.id); w.setTab("analyze"); }} aria-label={`Examine ${e.originalFilename}`}>Examine<ForensicIcon name="arrowRight" size={14} /></button>
          </div>
        </li>; })}</ul>}
  </section>;
}

function FindingsDigest({ workspace: w }: Props) {
  const v = w.investigation?.caseId === w.caseId ? w.investigation : null;
  const findings = v?.findings.filter(f => f.status === "CURRENT") ?? [], questions = v?.questions.filter(q => q.status === "CURRENT") ?? [];
  return <section className={styles.card} aria-label="Investigator findings summary">
    <div className={styles.cardHead}><h3 className={styles.cardTitle}>Investigator findings<span>Analyst-authored · separate from instrument observations</span></h3><button type="button" className={shared.textButton} onClick={() => w.setTab("findings")}>Open findings<ForensicIcon name="arrowRight" size={14} /></button></div>
    {w.investigationError && !v ? <p role="alert" className={styles.unavailable}>Investigation records unavailable: {w.investigationError}. No records were replaced.</p>
      : !v ? <p role="status" className={shared.muted}>Loading investigation records…</p>
      : <>
        <p className={styles.tally}><strong>{questions.length}</strong> {questions.length === 1 ? "question" : "questions"}<i /><strong>{findings.length}</strong> current {findings.length === 1 ? "finding" : "findings"}</p>
        {findings.length ? <ul className={styles.findings}>{findings.slice(0, 4).map(f => { const source = w.detail?.evidence.find(e => e.id === f.record.source?.evidenceId);
          return <li key={f.event.id}><button type="button" onClick={() => w.reopenFinding(f)} title="Reopen the saved media location">
            <span className={styles.findingMark} aria-hidden="true"><ForensicIcon name="flag" size={14} /></span>
            <span><strong>{f.record.observation}</strong><small>{source?.originalFilename ?? f.record.source?.evidenceId ?? "source not recorded"} · {f.record.citations?.length ?? 0} {f.record.citations?.length === 1 ? "receipt cited" : "receipts cited"} · analyst {f.record.review.status}</small></span>
          </button></li>; })}</ul>
          : <p className={shared.muted}>No findings yet. Record one from the header, a viewer location or an inspection result.</p>}
      </>}
  </section>;
}

/** The case's completed 3D reconstructions, each a link into the scene workspace (UI review, 2026-12-12: the owner
 * found reconstruction results hard to reach; the only way in was Examine → the geometry tool → a receipt → the link
 * under its viewer). Read from the case records already loaded, the same filter the workspace's own source route
 * applies (a complete scene-geometry, scene-geometry-incremental or learned-geometry receipt); following a link
 * reads, it starts nothing. Drawn only when the case holds one. */
export function SceneReconstructions({ workspace: w }: Props) {
  const d = w.detail;
  const rows = useMemo(() => d ? reconstructionReceipts(d.receipts) : [], [d]);
  if (!d || !rows.length) return null;
  return <section className={styles.card} aria-label="3D reconstructions in this case" data-case-reconstructions={rows.length}>
    <div className={styles.cardHead}><h3 className={styles.cardTitle}>3D reconstructions<span>{rows.length} sealed {rows.length === 1 ? "reconstruction" : "reconstructions"} · open one in the scene workspace: photographs on their cameras, look through, save views</span></h3></div>
    <ul className={styles.scenes}>{rows.map(r => <li key={r.id}>
      <Link href={reconstructionWorkspaceRoute(d.case.id, r.id)} data-open-workspace="true">
        <span className={styles.sceneMark} aria-hidden="true"><ForensicIcon name="spark" size={15} /></span>
        <span><strong>{RECONSTRUCTION_METHOD_LABEL[r.analyzer.id as keyof typeof RECONSTRUCTION_METHOD_LABEL]}</strong><small>Sealed {formatTime(r.sealedAt)} · receipt {r.id.slice(0, 8)}</small></span>
        <span className={styles.sceneGo}>Open in 3D<ForensicIcon name="arrowRight" size={14} /></span>
      </Link>
    </li>)}</ul>
  </section>;
}

/** Complete reconstruction receipts the scene workspace opens, newest first. */
export function reconstructionReceipts<R extends { readonly analyzer: { readonly id: string }; readonly completion: string; readonly sealedAt: string }>(receipts: readonly R[]): R[] {
  return receipts.filter(r => r.completion === "complete" && isReconstructionMethod(r.analyzer.id)).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
}

const relative = (iso: string) => { const s = (Date.now() - Date.parse(iso)) / 1000; return !Number.isFinite(s) ? "" : s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : formatTime(iso); };
function ActivityFeed({ workspace: w }: Props) {
  const rows = useMemo(() => w.detail ? recentActivity(w.detail, 7) : [], [w.detail]);
  return <section className={styles.card} aria-label="Recent recorded activity">
    <div className={styles.cardHead}><h3 className={styles.cardTitle}>Recent activity<span>From sealed receipts, attempts and the case audit</span></h3><button type="button" className={shared.textButton} onClick={() => w.setTab("history")}>History<ForensicIcon name="arrowRight" size={14} /></button></div>
    {!rows.length ? <p className={shared.muted}>No recorded activity yet. Selecting a tool never starts an execution.</p>
      : <ol className={styles.timeline}>{rows.map(r => <li key={r.id} data-tone={r.tone}>
        <i aria-hidden="true" />
        {r.receiptId ? <button type="button" onClick={() => w.openReceipt(r.receiptId!)}><strong>{r.label}</strong><small>{r.detail}</small></button> : <div><strong>{r.label}</strong><small>{r.detail}</small></div>}
        <time dateTime={r.at} title={new Date(r.at).toLocaleString()}>{relative(r.at)}</time>
      </li>)}</ol>}
  </section>;
}

/** The investigation at a glance: what it is, how far it has been examined, the next step, the evidence, the
 * human findings and the recorded activity. Every number is read from the case's records. */
export function OverviewPanel({ workspace: w }: Props) {
  const d = w.detail;
  const progress = useMemo(() => d ? caseProgress(d) : null, [d]);
  if (!d || !progress) return <EmptyState title={w.error && w.caseId ? "Investigation unavailable" : w.loading || w.caseId ? "Loading investigation" : "Begin an investigation"}><p>{w.error && w.caseId ? "The case could not be loaded. Its stored records have not been changed." : "Open the investigation browser from the header to choose or create a case."}</p>{w.error && w.caseId && <button type="button" className={shared.button} onClick={() => w.refresh().then(() => w.setError(null)).catch(e => w.setError(String(e.message)))}>Retry case</button>}</EmptyState>;
  const exports = d.audit.filter(a => a.kind === "export-created").length, unresolved = progress.counts.failed + progress.counts.unsupported, failedReceipts = d.receipts.filter(r => r.completion !== "complete").length;
  return <div className={`${shared.overview} ${styles.overview}`}>
    <div className={styles.hero}>
      <section className={`${styles.card} ${styles.caseCard}`} aria-label="Investigation summary">
        <span className={shared.eyebrow}>Investigation · opened {formatTime(d.case.createdAt)}</span>
        <h2>{d.case.title}</h2>
        <p>{d.case.description || "Preserved originals, instrument receipts and analyst findings for this investigation. Every observation traces back to a sealed receipt."}</p>
        <ul className={styles.facts}>
          <li><ForensicIcon name="evidence" size={16} /><strong>{d.evidence.length}</strong> preserved {d.evidence.length === 1 ? "source" : "sources"}</li>
          <li><ForensicIcon name="receipt" size={16} /><strong>{d.receipts.length}</strong> sealed {d.receipts.length === 1 ? "receipt" : "receipts"}</li>
          <li><ForensicIcon name="shield" size={16} /><strong>{exports}</strong> {exports === 1 ? "export" : "exports"}</li>
          {w.activeAttempts.length > 0 && <li data-tone="running"><ForensicIcon name="spark" size={16} /><strong>{w.activeAttempts.length}</strong> active</li>}
        </ul>
        <p className={styles.principle}><ForensicIcon name="lock" size={14} />No universal authenticity verdict. Instruments record descriptive observations; cause and authenticity remain UNKNOWN unless a method states otherwise.</p>
      </section>
      <section className={`${styles.card} ${styles.statusCard}`} aria-label="Analysis status">
        <h3 className={styles.cardTitle}>Analysis status<span>Instrument states across all sources</span></h3>
        <div className={styles.statusBody}><StatusRing progress={progress} />
          <ul className={styles.legend}>{STATE_ORDER.map((s: InstrumentState) => <li key={s} data-state={s} title={INSTRUMENT_STATE_MEANING[s]}><i aria-hidden="true" /><span>{INSTRUMENT_STATE_LABELS[s]}</span><strong>{progress.counts[s]}</strong></li>)}</ul></div>
        <p className={styles.receiptLine}><ForensicIcon name="receipt" size={14} /><span><strong>{d.receipts.length}</strong> sealed receipts</span><span data-tone="good"><strong>{d.receipts.filter(r => r.completion === "complete").length}</strong> complete</span><span data-tone={failedReceipts ? "danger" : undefined}><strong>{failedReceipts}</strong> failed</span></p>
        <p className={styles.fine}>{unresolved ? `${unresolved} instruments failed or refused · ` : ""}A failed window beside a completed one stays a failed receipt. Not run means no attempt is recorded; requests refused at admission leave no record.</p>
      </section>
      <NextAction workspace={w} />
    </div>
    <EvidenceGallery workspace={w} progress={progress} />
    <SceneReconstructions workspace={w} />
    <div className={styles.lower}><FindingsDigest workspace={w} /><ActivityFeed workspace={w} /></div>
  </div>;
}
