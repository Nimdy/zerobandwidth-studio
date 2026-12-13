"use client";

import { useMemo } from "react";
import { Select } from "@/components/ui/primitives";
import { INSTRUMENT_STATE_LABELS, instrumentStatus, mediaKind, type InstrumentState } from "@/lib/forensics/investigation-map";
import { recordedPixels } from "@/lib/forensics/workspace-stages";
import { PIXEL_DOMAIN_LIMITS } from "@/lib/forensics/pixel-types";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { formatBytes, mediaHint, suggestedTools, toolGuidance, type AnalystTool } from "./analyst-tools";
import { StateBadge } from "./analyst-primitives";
import { useInvestigationGuide } from "./use-investigation-guide";
import { ForensicIcon, kindIcon } from "./forensic-icons";
import styles from "./evidence-stage.module.css";

type Props = { workspace: AnalystWorkspace };
type ChipState = InstrumentState | "unavailable" | "scope-refused" | "over-limit" | "research";
const CHIP_LABEL: Record<ChipState, string> = { ...INSTRUMENT_STATE_LABELS, unavailable: "Analyzer unavailable", "scope-refused": "Refused by scope", "over-limit": "Outside method limit", research: "Unqualified research" };

/** The recorded state of an instrument for this source, then the runtime's standing. A recorded receipt always
 * wins: an unavailable service never hides what was measured, and availability never implies qualification. */
function chipState(tool: AnalystTool, recorded: InstrumentState | undefined, overLimit: boolean): ChipState {
  if (recorded && recorded !== "not-run") return recorded;
  if (tool.qualification === "research") return "research";
  if (tool.scope?.authorized === false) return "scope-refused";
  if (overLimit) return "over-limit";
  if (!tool.available) return "unavailable";
  return "not-run";
}

/** The evidence in focus heads every Examine view: what it is, where it sits in the case, and the instruments
 * that apply to it with each one's recorded state. Choosing an instrument is navigation; only the instrument's
 * own control admits work. */
export function SourceMediaGuidance({ workspace: w, compare = false }: Props & { compare?: boolean }) {
  const guide = useInvestigationGuide(w);
  const d = w.detail, e = w.evidence;
  const rows = useMemo(() => d && e ? instrumentStatus(d, e.id) : [], [d, e]);
  if (!e || !d) return null;
  const kind = mediaKind(e.declaredMime), hint = mediaHint(e), index = d.evidence.findIndex(x => x.id === e.id), total = d.evidence.length;
  const facts = guide && Array.isArray(guide.identity?.facts) ? guide.identity.facts : [];
  const pixels = recordedPixels(facts);
  const pixelOver = !!pixels && (pixels.width * pixels.height > PIXEL_DOMAIN_LIMITS.maxPixels || Math.max(pixels.width, pixels.height) > PIXEL_DOMAIN_LIMITS.maxDimension);
  const suggested = suggestedTools(e, w.tools, d);
  const dock = w.tool && !suggested.some(t => t.id === w.tool!.id) ? [...suggested, w.tool] : suggested;
  const guidance = w.tool && toolGuidance(w.tool, e, w.analyzers, d);
  const currentAttempt = w.activeAttempts.some(a => d.experiments.some(s => s.id === a.experimentId && w.tool?.analyzerIds.includes(s.analyzer.id) && s.inputs.some(i => i.evidenceId === w.evidenceId)));
  const limits = dock.flatMap(t => { const reason = toolGuidance(t, e, w.analyzers, d).sizeReason; return reason && t.id !== w.tool?.id ? [reason] : []; });
  const go = (step: number) => { if (total > 1) w.chooseEvidence(d.evidence[(index + step + total) % total].id); };
  return <section aria-label="Source media guidance" className={styles.stage} data-kind={kind}>
    <div className={styles.identity}>
      <span className={styles.kindTile} data-kind={kind}><ForensicIcon name={kindIcon(kind)} size={22} /></span>
      <div className={styles.name}>
        <span className={styles.crumb}><button type="button" onClick={() => w.setTab("evidence")}>Evidence</button><ForensicIcon name="chevronRight" size={12} />Source {index + 1} of {total}</span>
        <h2 title={e.originalFilename}>{e.originalFilename}</h2>
      </div>
      <ul className={styles.meta} aria-label="Recorded source identity">
        <li><span className={styles.kindChip} data-kind={kind}>{hint === "unknown" ? "Media type unknown" : `${hint === "jpeg" ? "JPEG" : hint} hint`}</span></li>
        {pixels && <li title={`Recorded by receipt ${pixels.receiptIds.map(id => id.slice(0, 8)).join(", ")}`}><strong>{pixels.width.toLocaleString()} × {pixels.height.toLocaleString()}</strong> px · {(pixels.width * pixels.height / 1e6).toFixed(1)} MP</li>}
        <li><strong>{formatBytes(e.original.byteLength)}</strong></li>
        <li>Declared type: {e.declaredMime ?? "not supplied"}</li>
        <li><code title={e.original.sha256}>SHA-256 {e.original.sha256.slice(0, 12)}…</code></li>
      </ul>
      <div className={styles.pager} role="group" aria-label="Move between sources">
        <button type="button" aria-label="Previous source" disabled={total < 2} onClick={() => go(-1)}><ForensicIcon name="chevronLeft" size={16} /></button>
        <span>{index + 1}<i>/</i>{total}</span>
        <button type="button" aria-label="Next source" disabled={total < 2} onClick={() => go(1)}><ForensicIcon name="chevronRight" size={16} /></button>
      </div>
    </div>
    <div className={styles.dock}>
      <span className={styles.dockLabel}>Instruments</span>
      <ul className={styles.chips} aria-label="Suggested source instruments">{dock.map(t => {
        const recorded = rows.find(r => r.analyzerId === t.id)?.state, g = toolGuidance(t, e, w.analyzers, d);
        const state = chipState(t, recorded, !!g.sizeReason || (t.id === "pixel-domain" && pixelOver));
        return <li key={t.id}><button type="button" aria-label={`Use ${t.label}`} aria-pressed={w.tool?.id === t.id} className={styles.chip} data-state={state}
          title={`${t.label} · ${CHIP_LABEL[state]}${g.sizeReason ? ` · ${g.sizeReason}` : t.id === "pixel-domain" && pixelOver ? ` · recorded ${pixels!.width} × ${pixels!.height} exceeds ${PIXEL_DOMAIN_LIMITS.maxPixels.toLocaleString("en-US")} pixels` : ""}`}
          onClick={() => { w.chooseTool(t.id); if (!compare) w.setTab("analyze"); }}>
          <i className={styles.dot} aria-hidden="true" /><strong>{t.label}</strong><small>{CHIP_LABEL[state]}</small></button></li>; })}</ul>
      <label className={styles.picker}><span>All instruments</span><Select aria-label="Choose analyzer" size="sm" value={w.tool?.id ?? ""} onChange={ev => w.chooseTool(ev.target.value)}>{w.tools.map(t => <option value={t.id} key={t.id}>{t.label} · {t.family}{!t.available ? " · unavailable" : t.scope?.authorized === false ? " · refused by scope" : ""}</option>)}</Select></label>
    </div>
    {limits.length > 0 && <ul className={styles.limits} aria-label="Instruments outside their method limits">{limits.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    {w.tool && <div className={styles.standing}>
      <div className={styles.badges}>
        <StateBadge tone={w.tool.scope?.authorized === false ? "danger" : w.tool.available ? "good" : "unknown"}>{w.tool.surface === "scene" ? (w.tool.available ? "Retained archive" : "Not on this host") : w.tool.scope?.authorized === false ? `${w.tool.available ? "Installed" : "Unavailable"} · Refused by ${w.tool.scope.name}` : w.tool.available ? "Runtime available" : "Unavailable"}</StateBadge>
        {w.tool.scope?.authorized && <StateBadge tone="neutral">Authorized by {w.tool.scope.name} · not qualification</StateBadge>}
        {w.tool.qualification === "research" && <StateBadge tone="unknown">UNQUALIFIED</StateBadge>}
      </div>
      {!compare && guidance && <div className={styles.eligibility} aria-label="Selected instrument eligibility">
        <p title={`${w.tool.label} · ${guidance.suitability} · ${guidance.runtime}`}><strong>{w.tool.label}</strong> · {guidance.suitability} · {guidance.runtime}</p>
        {(guidance.sizeReason || guidance.prerequisite) && <p className={styles.limit}>{guidance.sizeReason ?? guidance.prerequisite}</p>}
        {w.tool.id === "pixel-domain" && pixelOver && <p className={styles.limit}>Recorded {pixels!.width.toLocaleString()} × {pixels!.height.toLocaleString()} ({(pixels!.width * pixels!.height / 1e6).toFixed(1)} MP) is above this method&apos;s {PIXEL_DOMAIN_LIMITS.maxPixels.toLocaleString("en-US")}-pixel bound. Admission reads the actual header and refuses it whole; nothing is tiled or resized.</p>}
        {d.case.status !== "open" && <p className={styles.limit}>This case is {d.case.status}; new inspections require an open case. Recorded results remain readable.</p>}
        {currentAttempt && <p className={styles.active}>This inspection is already queued or running. Open History for its existing status and stop controls.</p>}
        {w.busy && <p className={styles.active}>An explicit action is pending: {w.busy}.</p>}
        <details className={styles.method}><summary>Method &amp; standing</summary>
          {!guidance.sizeReason && !guidance.prerequisite && <p>{guidance.eligibility}</p>}
          <small>{guidance.science} Suggestions use the declared type or filename only. Eligibility UNKNOWN until native inspection; recorded native observations remain authoritative. Tool selection alone creates no experiment, job or receipt.</small>
        </details>
      </div>}
    </div>}
  </section>;
}
