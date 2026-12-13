"use client";
import type { KeyboardEvent } from "react";
import { coverageFor, instrumentStatus, mediaKind, unionLength, INSTRUMENT_STATE_LABELS, INSTRUMENT_STATE_MEANING, type CoverageInterval, type InstrumentState } from "@/lib/forensics/investigation-map";
import { coverageTarget, type CoverageTarget } from "@/lib/forensics/investigation-guide";
import { intervalActivity, type IntervalInspectionRecord } from "@/lib/forensics/interval-inspection";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { guideFor, performGuideAction } from "./investigation-guide";
import { EmptyState } from "./analyst-primitives";
import { Select } from "@/components/ui/primitives";
import styles from "./investigation-map.module.css";

const STATES = Object.keys(INSTRUMENT_STATE_LABELS) as InstrumentState[];
const bytes = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MiB` : n >= 1024 ? `${Math.round(n / 1024)} KiB` : `${n} B`;
const activate = (run: () => void) => (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); run(); } };

export function StatusLegend() {
  return <ul className={styles.legend} aria-label="Analysis status legend">{STATES.map(s => <li key={s}><i className={styles[s]} aria-hidden="true" /><strong>{INSTRUMENT_STATE_LABELS[s]}</strong><span>{INSTRUMENT_STATE_MEANING[s]}</span></li>)}</ul>;
}

/** Every case source with its instruments' recorded states; selecting a card changes the evidence in focus. */
export function EvidenceBoard({ workspace: w }: { workspace: AnalystWorkspace }) {
  const d = w.detail;
  if (!d) return null;
  return <section className={styles.board} aria-label="Evidence in this case">
    <div className={styles.boardHeading}><h3>Evidence · {d.evidence.length} preserved {d.evidence.length === 1 ? "source" : "sources"}</h3><button type="button" className={styles.link} onClick={() => w.setTab("coverage")}>Coverage map →</button></div>
    <div className={styles.cards}>{d.evidence.map(e => {
      const rows = instrumentStatus(d, e.id), selected = e.id === w.evidenceId, done = rows.filter(r => r.state === "completed").length;
      return <article key={e.id} className={`${styles.card} ${selected ? styles.selected : ""}`}>
        <button type="button" className={styles.cardMain} aria-pressed={selected} onClick={() => w.chooseEvidence(e.id)}>
          <span className={styles.kind} data-kind={mediaKind(e.declaredMime)}>{mediaKind(e.declaredMime)}</span>
          <strong title={e.originalFilename}>{e.originalFilename}</strong>
          <small>{e.declaredMime ?? "undeclared type"} · {bytes(e.original.byteLength)}</small>
          <code title={e.original.sha256}>SHA-256 {e.original.sha256.slice(0, 16)}…</code>
        </button>
        <ul className={styles.chips} aria-label={`${e.originalFilename} instrument states`}>{rows.map(r => <li key={r.analyzerId} className={styles[r.state]} title={`${r.analyzerId}: ${INSTRUMENT_STATE_LABELS[r.state]}${r.code ? ` (${r.code})` : ""}`}>{r.analyzerId}</li>)}</ul>
        <p className={styles.cardFoot}>{done} of {rows.length} instruments completed</p>
      </article>;
    })}</div>
    <StatusLegend />
  </section>;
}

/** A recorded interval opens the viewer at its exact position when a navigation receipt covers it, otherwise its receipt. */
function Track({ label, meaning, intervals, extent, tone, target, onFocus, onOpen }: { label: string; meaning: string; intervals: CoverageInterval[]; extent: number; tone: string; target: (i: CoverageInterval) => CoverageTarget | null; onFocus: (t: CoverageTarget) => void; onOpen: (id: string) => void }) {
  return <div className={styles.track}><div className={styles.trackLabel}><strong>{label}</strong><small>{meaning}</small></div>
    <svg className={styles.trackBar} viewBox={`0 0 1000 24`} preserveAspectRatio="none" role="group" aria-label={`${label}: ${intervals.length ? intervals.map(i => i.label).join("; ") : "none recorded"}`}>
      <rect x="0" y="4" width="1000" height="16" className={styles.trackEmpty} />
      {intervals.map(i => { const x = i.start / extent * 1000, width = Math.max(3, (i.end - i.start + 1) / extent * 1000), t = target(i), open = () => t ? onFocus(t) : onOpen(i.receiptId);
        return <rect key={`${i.receiptId}-${i.start}`} x={x} y="4" width={width} height="16" className={styles[tone]} tabIndex={0} role="button" aria-label={`${i.label}. ${t ? `Show in the viewer; source receipt ${i.receiptId.slice(0, 8)}` : `Open receipt ${i.receiptId.slice(0, 8)}`}`}
          onClick={open} onKeyDown={activate(open)}><title>{i.label} · receipt {i.receiptId.slice(0, 8)} · {i.findingName}{t ? " · opens the viewer at this position" : ""}</title></rect>; })}
    </svg></div>;
}

/** Inspections that added no coverage, drawn at the windows their frozen specifications requested. */
function ActivityTrack({ label, meaning, records, extent, tone, onOpen }: { label: string; meaning: string; records: IntervalInspectionRecord[]; extent: number; tone: string; onOpen: (r: IntervalInspectionRecord) => void }) {
  if (!records.length) return null;
  return <div className={styles.track}><div className={styles.trackLabel}><strong>{label}</strong><small>{meaning}</small></div>
    <svg className={styles.trackBar} viewBox="0 0 1000 24" preserveAspectRatio="none" role="group" aria-label={`${label}: ${records.length}`}>
      <rect x="0" y="4" width="1000" height="16" className={styles.trackEmpty} />
      {records.map(r => { const q = r.requested!, open = () => onOpen(r), text = `${r.analyzerId} · requested ${q.start}–${q.end} · ${r.receipt ? `receipt ${r.receipt.id.slice(0, 8)}` : `attempt ${r.attempt.id.slice(0, 8)} ${r.attempt.status}`} · not measured`;
        return <rect key={r.attempt.id} x={Math.min(q.start, extent - 1) / extent * 1000} y="4" width={Math.max(3, (q.end - q.start + 1) / extent * 1000)} height="16" className={styles[tone]} tabIndex={0} role="button" aria-label={`${text}. ${r.receipt ? "Open its receipt" : "Open History"}`} onClick={open} onKeyDown={activate(open)}><title>{text}</title></rect>; })}
    </svg></div>;
}

/** Coverage of the evidence in focus, drawn only from completed receipts' own counts and recorded scopes. */
export function CoverageMap({ workspace: w }: { workspace: AnalystWorkspace }) {
  const d = w.detail;
  if (!d) return <EmptyState title="Select a case"><p>Its recorded coverage will appear here.</p></EmptyState>;
  if (!w.evidenceId || !w.evidence) return <><EvidenceBoard workspace={w} /><EmptyState title="Select evidence"><p>Choose a source above to see what was indexed, measured and left uninspected.</p></EmptyState></>;
  const coverage = coverageFor(d, w.evidenceId), rows = instrumentStatus(d, w.evidenceId), guide = guideFor(w, null), activity = intervalActivity(d, w.evidenceId);
  const explained = new Map(guide?.instruments.map(i => [i.analyzerId, i]) ?? []);
  const basis = { indexed: "indexed", selected: "listening", measured: "measured" } as const;
  const measuredTracks = coverage?.tracks.filter(t => t.id === "measured") ?? [];
  const measured = measuredTracks.flatMap(t => t.intervals), indexed = coverage?.tracks.find(t => t.id === "indexed")?.intervals[0];
  const extent = coverage?.extent?.value ?? Math.max(1, ...measured.map(i => i.end + 1));
  const covered = { size: unionLength(measured) };
  const unit = coverage?.unit === "sample frame" ? "sample frames" : "frames";
  return <div className={styles.coverage}>
    <header className={styles.coverageHeading}><div><span className={styles.eyebrow}>COVERAGE AND MEASUREMENT MAP</span><h2 title={w.evidence.originalFilename}>{w.evidence.originalFilename}</h2>
      <p><code>SHA-256 {w.evidence.original.sha256}</code> · {bytes(w.evidence.original.byteLength)} · {w.evidence.declaredMime ?? "undeclared type"}</p></div>
      <label className={styles.picker}>Evidence in focus<Select aria-label="Evidence in focus" size="sm" value={w.evidenceId} onChange={e => w.chooseEvidence(e.target.value)}>{d.evidence.map(e => <option key={e.id} value={e.id}>{e.originalFilename}</option>)}</Select></label></header>
    {coverage && (coverage.kind === "video" || coverage.kind === "audio") ? <section aria-label="Recorded coverage timeline">
      <dl className={styles.totals}>
        <div><dt>{coverage.kind === "video" ? "Indexed for navigation" : "Decoded for navigation"}</dt><dd>{coverage.extent ? `${coverage.extent.value.toLocaleString()} ${unit}` : "UNKNOWN · no navigation receipt"}</dd></div>
        <div><dt>Actually measured</dt><dd>{covered.size.toLocaleString()} {unit} in {measured.length} {measured.length === 1 ? "window" : "windows"}{coverage.extent ? ` · ${(covered.size / coverage.extent.value * 100).toFixed(1)}%` : ""}{activity?.remeasured ? ` · ${activity.remeasured.toLocaleString()} measured more than once, counted once` : ""}</dd></div>
        <div><dt>Never measured</dt><dd>{coverage.extent ? `${(coverage.extent.value - covered.size).toLocaleString()} ${unit}` : "UNKNOWN extent"}</dd></div>
        <div><dt>Queued or running</dt><dd>{activity?.active.length ? `${activity.active.length} ${activity.active.length === 1 ? "inspection" : "inspections"} · requested only, not counted` : "None"}</dd></div>
        <div><dt>Failed or refused</dt><dd>{activity?.unsuccessful.length ? `${activity.unsuccessful.length} · nothing measured, not counted` : "None"}</dd></div>
      </dl>
      {!coverage.extent && <p className={styles.note}>No navigation index is recorded, so the stream's full extent is UNKNOWN. The axis ends at the last measured {coverage.unit}; it is not the end of the source.</p>}
      <div className={styles.axis}><span>{coverage.unit} 0</span><span>{Math.round(extent / 2).toLocaleString()}</span><span>{(extent - 1).toLocaleString()}{coverage.extent ? "" : " (last measured)"}</span></div>
      {coverage.tracks.map(t => <Track key={t.id} label={t.label} meaning={t.meaning} intervals={t.intervals} extent={extent} tone={t.id === "measured" ? "measured" : t.id === "selected" ? "selectedWindow" : "indexed"}
        target={i => coverageTarget(w.evidenceId, coverage, i, basis[t.id as keyof typeof basis] ?? "indexed", i)} onFocus={w.focusCoverage} onOpen={w.openReceipt} />)}
      {activity && <><ActivityTrack label="Requested · queued or running" meaning="Windows admitted for inspection. Nothing is measured until a completed receipt is sealed." records={activity.active} extent={extent} tone="activeWindow" onOpen={() => w.setTab("history")} />
        <ActivityTrack label="Requested · failed or refused" meaning="Windows whose inspection ended without a complete result. They add no coverage." records={activity.unsuccessful} extent={extent} tone="failedWindow" onOpen={r => r.receipt ? w.openReceipt(r.receipt.id) : w.setTab("history")} /></>}
      {guide?.unexamined.known && guide.unexamined.gaps.length > 0 && <section className={styles.gaps} aria-label="Unexamined intervals"><h3 className={styles.subheading}>Unexamined · {guide.unexamined.gaps.length} {guide.unexamined.gaps.length === 1 ? "interval" : "intervals"} no recorded instrument measured</h3>
        <ul>{guide.unexamined.gaps.slice(0, 24).map((g, i) => { const t = guide.unexamined.targets[i]; return <li key={g.start}><span>{coverage.kind === "video" ? "Ordinals" : "Samples"} {g.start.toLocaleString()}–{g.end.toLocaleString()} · {(g.end - g.start + 1).toLocaleString()} {unit}</span>{t ? <button type="button" className={styles.link} onClick={() => w.focusCoverage(t)}>Inspect in viewer →</button> : <small className={styles.muted}>No navigation receipt covers this span</small>}</li>; })}</ul>
        {guide.unexamined.gaps.length > 24 && <p className={styles.note}>{guide.unexamined.gaps.length - 24} further unexamined intervals follow in axis order.</p>}</section>}
      <p className={styles.note}>An index lists frames; it does not measure them. A measured window is placed at its recorded start for the count its own receipt reports. Everything outside those windows is uninspected by any recorded instrument. Selecting a window or interval opens the existing viewer at its exact recorded position with the instrument that can measure it prepared; nothing runs until you choose Inspect selected interval.{indexed ? "" : " Run Video or Audio navigation to record the whole-stream extent."}</p>
      {coverage.unplaced.length > 0 && <details className={styles.unplaced}><summary>{coverage.unplaced.length} completed {coverage.unplaced.length === 1 ? "receipt has" : "receipts have"} no placeable interval</summary><ul>{coverage.unplaced.map(u => <li key={u.receiptId}><button type="button" className={styles.link} onClick={() => w.openReceipt(u.receiptId)}>{u.analyzerId} · {u.receiptId.slice(0, 8)}</button> {u.reason}</li>)}</ul></details>}
    </section> : <p className={styles.note}>No region or interval coverage is recorded for {coverage?.kind === "image" ? "still images" : "this kind of source"}. Each instrument below reports on the stored raster or file as its own receipt describes; no measured region is drawn unless a receipt establishes one.</p>}
    <section aria-label="Instrument states for this source"><h3 className={styles.subheading}>Instruments</h3>
      <table className={styles.grid}><thead><tr><th scope="col">Instrument</th><th scope="col">State</th><th scope="col">What this means</th><th scope="col">Next valid action</th><th scope="col">Receipts</th></tr></thead>
        <tbody>{rows.map(r => { const g = explained.get(r.analyzerId); return <tr key={r.analyzerId}><th scope="row">{r.analyzerId}</th><td><span className={`${styles.state} ${styles[r.state]}`}>{INSTRUMENT_STATE_LABELS[r.state]}</span></td>
          <td>{g?.explanation ?? (r.code ? <code>{r.code}</code> : "No attempt recorded")}</td>
          <td>{g?.next ? <button type="button" className={styles.link} onClick={() => performGuideAction(w, g.next!)}>{g.next.label} →</button> : <span className={styles.muted}>None available</span>}</td>
          <td>{r.receipts.slice(0, 4).map(x => <button type="button" key={x.id} className={styles.link} onClick={() => w.openReceipt(x.id)}>{x.id.slice(0, 8)}</button>)}{r.receipts.length > 4 && <span className={styles.muted}> +{r.receipts.length - 4}</span>}</td></tr>; })}</tbody></table>
      <StatusLegend />
    </section>
  </div>;
}
