"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { recordedExports, receiptFailureDetail } from "@/lib/forensics/investigation-map";
import { recordedOutcome } from "@/lib/forensics/recorded-outcome";
import { connectedChain, glassBox, type GlassBasis, type GlassClass, type GlassNode } from "@/lib/forensics/glassbox";
import type { InvestigatorFinding, InvestigatorRecordView } from "@/lib/forensics/investigator-types";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { formatBytes, formatTime } from "./analyst-tools";
import { ProvenanceGraph, useReportSelections } from "./provenance-graph";
import { ForensicIcon, type ForensicIconName } from "./forensic-icons";
import styles from "./glassbox.module.css";

const COLUMNS: { title: string; icon: ForensicIconName; note: string }[] = [
  { title: "Source evidence", icon: "evidence", note: "Preserved originals" },
  { title: "Analysis", icon: "analyze", note: "Sealed instrument receipts" },
  { title: "Recorded observations", icon: "receipt", note: "What each receipt recorded" },
  { title: "Investigator findings", icon: "flag", note: "Analyst-authored interpretation" },
  { title: "Reports", icon: "reports", note: "Sealed packages" },
];
const CLASS_LABEL: Record<GlassClass, string> = { "recorded-fact": "Recorded fact", measurement: "Instrument-derived", unknown: "UNKNOWN", interpretation: "Investigator interpretation", refused: "Refused · unsupported", failed: "Failed", research: "Unqualified research", package: "Sealed package" };
const LEGEND: GlassClass[] = ["recorded-fact", "measurement", "interpretation", "unknown", "refused", "failed", "research"];
const BASIS_LABEL: Record<GlassBasis, string> = { input: "Frozen input of the analysis", recorded: "Recorded in the sealed receipt", cited: "Cited by the analyst", about: "Finding about this source", included: "Included in the sealed package" };
type Path = { key: string; d: string; basis: GlassBasis; on: boolean };

/** GlassBox: select any record to light the chain that supports it and everything it supports. */
export function GlassBox({ workspace: w }: { workspace: AnalystWorkspace }) {
  const d = w.detail!;
  const exports = useMemo(() => recordedExports(d), [d]);
  const { reports, error } = useReportSelections(d.case.id, exports);
  // The retained selections load per export; until they arrive the report column says so rather than "none".
  const reportsLoading = !error && exports.length > 0 && reports.length === 0;
  const [mode, setMode] = useState<"chain" | "map">("chain"), [scope, setScope] = useState<"focus" | "case">("focus");
  const [superseded, setSuperseded] = useState(false), [selected, setSelected] = useState<string | null>(null), [expand, setExpand] = useState<string | null>(null);
  const findings = useMemo(() => (w.investigation?.caseId === d.case.id ? w.investigation.findings : []) as InvestigatorRecordView<InvestigatorFinding>[], [w.investigation, d.case.id]);
  const box = useMemo(() => glassBox(d, findings, reports, { focusEvidenceId: scope === "focus" ? w.evidenceId || null : null, expandReceiptId: expand, includeSuperseded: superseded }), [d, findings, reports, scope, w.evidenceId, expand, superseded]);
  const chain = useMemo(() => selected && box.nodes.some(n => n.id === selected) ? connectedChain(box, selected) : null, [box, selected]);
  // A new scope or source starts on its first finding, so the chain that supports it is visible at once.
  useEffect(() => { setSelected(old => old && box.nodes.some(n => n.id === old) ? old : box.nodes.find(n => n.kind === "finding" && !n.superseded)?.id ?? null); }, [box]);
  useEffect(() => { setExpand(null); }, [scope, w.evidenceId]);

  const canvas = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<Path[]>([]), [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || mode !== "chain") return;
    const measure = () => {
      const base = el.getBoundingClientRect(), pos = new Map<string, { l: number; r: number; y: number }>();
      el.querySelectorAll<HTMLElement>("[data-node]").forEach(n => { const r = n.getBoundingClientRect(); pos.set(n.dataset.node!, { l: r.left - base.left, r: r.right - base.left, y: r.top - base.top + r.height / 2 }); });
      setPaths(box.edges.flatMap(e => { const a = pos.get(e.from), b = pos.get(e.to); if (!a || !b) return [];
        const x1 = a.r, x2 = b.l, dx = Math.max(28, (x2 - x1) * .45);
        return [{ key: `${e.from}>${e.to}`, d: `M${x1},${a.y} C${x1 + dx},${a.y} ${x2 - dx},${b.y} ${x2},${b.y}`, basis: e.basis, on: !!chain && chain.has(e.from) && chain.has(e.to) }]; }));
      setSize({ w: el.scrollWidth, h: el.scrollHeight });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure); observer.observe(el); return () => observer.disconnect();
  }, [box, chain, mode]);

  const node = box.nodes.find(n => n.id === selected) ?? null;
  const counts = { sources: box.nodes.filter(n => n.kind === "source").length, analyses: box.nodes.filter(n => n.kind === "analysis"), findings: box.nodes.filter(n => n.kind === "finding" && !n.superseded).length, reports: box.nodes.filter(n => n.kind === "report").length };
  const unresolvedAnalyses = counts.analyses.filter(n => n.state === "failed" || n.state === "unsupported").length;
  return <section className={styles.box} aria-label="GlassBox evidence chain">
    <div className={styles.head}>
      <div><span className={styles.eyebrow}><ForensicIcon name="lineage" size={14} />GlassBox · evidence provenance</span><h2>How each finding is supported</h2>
        <p>Every line is a relationship the records state. Select any record to light the chain behind it. An archive hash shows package integrity only, never that its contents are authentic.</p></div>
      <div className={styles.controls}>
        <div className={styles.segmented} role="group" aria-label="GlassBox view"><button type="button" aria-pressed={mode === "chain"} onClick={() => setMode("chain")}><ForensicIcon name="lineage" size={14} />Chain</button><button type="button" aria-pressed={mode === "map"} onClick={() => setMode("map")}><ForensicIcon name="overview" size={14} />Records map</button></div>
        {mode === "chain" && <div className={styles.segmented} role="group" aria-label="Chain scope"><button type="button" aria-pressed={scope === "focus"} disabled={!w.evidenceId} onClick={() => setScope("focus")}>Evidence in focus</button><button type="button" aria-pressed={scope === "case"} onClick={() => setScope("case")}>Whole case</button></div>}
        {mode === "chain" && <label className={styles.check}><input type="checkbox" checked={superseded} onChange={e => setSuperseded(e.target.checked)} />Superseded findings</label>}
      </div>
    </div>
    {mode === "map" ? <ProvenanceGraph workspace={w} /> : <>
      <ul className={styles.legend} aria-label="Record classes">{LEGEND.map(c => <li key={c} data-cls={c}><i aria-hidden="true" />{CLASS_LABEL[c]}</li>)}</ul>
      {error && <p role="alert" className={styles.warn}>Report selections could not be read: {error}. Reports are shown only where they loaded.</p>}
      <div className={styles.stageWrap}>
        <div ref={canvas} className={styles.canvas} data-selecting={chain ? true : undefined}>
          <svg className={styles.wires} width={size.w} height={size.h} aria-hidden="true">{paths.map(p => <path key={p.key} d={p.d} data-basis={p.basis} data-on={p.on || undefined} />)}</svg>
          {COLUMNS.map((c, i) => { const items = box.nodes.filter(n => n.column === i);
            return <div key={c.title} className={styles.column} role="group" aria-label={`${c.title} · ${items.length}`}>
              <div className={styles.columnHead}><ForensicIcon name={c.icon} size={15} /><span><strong>{c.title}</strong><small>{c.note}</small></span><b>{items.length}</b></div>
              {items.map(n => <NodeCard key={n.id} node={n} selected={selected === n.id} lit={!!chain?.has(n.id)} dim={!!chain && !chain.has(n.id)} onSelect={() => { setSelected(n.id); if (n.kind === "observations") setExpand(n.receiptId ?? null); }} />)}
              {!items.length && <p className={styles.none} role={i === 4 && reportsLoading ? "status" : undefined}>{i === 3 ? "No findings in this scope yet." : i === 4 ? reportsLoading ? "Reading retained report selections…" : "No sealed package includes these records." : i === 2 ? "No observations recorded." : "None in this scope."}</p>}
            </div>; })}
        </div>
      </div>
      <div className={styles.bottom}>
        <dl className={styles.summary} aria-label="Chain summary">
          <div><dt>Sources</dt><dd>{counts.sources}</dd><small>preserved</small></div>
          <div><dt>Analyses</dt><dd>{counts.analyses.length}</dd><small>{unresolvedAnalyses ? `${unresolvedAnalyses} failed or refused` : "sealed receipts"}</small></div>
          <div><dt>Observations</dt><dd>{box.observationTotal}</dd><small>{box.unknownTotal ? `${box.unknownTotal} UNKNOWN` : "recorded"}</small></div>
          <div><dt>Findings</dt><dd>{counts.findings}</dd><small>analyst-authored</small></div>
          <div><dt>Reports</dt><dd>{counts.reports}</dd><small>sealed packages</small></div>
          <div className={styles.citations} data-ok={box.citations.total > 0 && !box.citations.unresolved.length || undefined} data-bad={box.citations.unresolved.length > 0 || undefined}>
            <dt>Citations</dt><dd>{box.citations.total ? `${box.citations.resolved}/${box.citations.total}` : "—"}</dd>
            <small>{box.citations.total ? box.citations.unresolved.length ? `${box.citations.unresolved.length} do not resolve` : "resolve to sealed records" : "none recorded"}</small></div>
        </dl>
        <Detail node={node} workspace={w} findings={findings} unresolved={box.citations.unresolved} onExpand={id => setExpand(id)} />
      </div>
    </>}
  </section>;
}

function NodeCard({ node, selected, lit, dim, onSelect }: { node: GlassNode; selected: boolean; lit: boolean; dim: boolean; onSelect: () => void }) {
  return <button type="button" data-node={node.id} className={styles.node} data-kind={node.kind} data-cls={node.cls} data-lit={lit || undefined} data-dim={dim || undefined} data-superseded={node.superseded || undefined} aria-pressed={selected} onClick={onSelect}
    title={`${node.label}\n${node.detail}`}>
    <span className={styles.nodeClass}><i aria-hidden="true" />{node.kind === "observations" ? "Recorded observations" : CLASS_LABEL[node.cls]}</span>
    <strong>{node.label}</strong>
    <small>{node.detail}</small>
  </button>;
}

const recordedArchiveSha = (audit: readonly { kind: string; subjectId: string; details: Record<string, unknown> }[], exportId: string): string | null => {
  const value = audit.find(a => a.kind === "export-created" && a.subjectId === exportId)?.details.sha256;
  return typeof value === "string" ? value : null;
};
const Row = ({ k, v, mono = false }: { k: string; v: string; mono?: boolean }) => <div><dt>{k}</dt><dd className={mono ? styles.mono : undefined}>{v}</dd></div>;

/** Exact identities for the selected record, and the existing navigation that applies to it. */
function Detail({ node, workspace: w, findings, unresolved, onExpand }: { node: GlassNode | null; workspace: AnalystWorkspace; findings: InvestigatorRecordView<InvestigatorFinding>[]; unresolved: { findingEventId: string; receiptId: string; reason: string }[]; onExpand: (id: string) => void }) {
  const d = w.detail!;
  if (!node) return <aside className={styles.detail} aria-label="Selected record"><p className={styles.hint}>Select a source, analysis, observation, finding or report to see its exact identity and the records it connects to.</p></aside>;
  const receipt = node.receiptId ? d.receipts.find(r => r.id === node.receiptId) : undefined;
  const evidence = node.evidenceId ? d.evidence.find(e => e.id === node.evidenceId) : undefined;
  const finding = node.kind === "finding" ? findings.find(f => f.event.id === node.recordId) : undefined;
  const observation = node.kind === "observation" && receipt ? receipt.findings.find(f => f.id === node.recordId) : undefined;
  const failure = receipt ? receiptFailureDetail(receipt) : null;
  return <aside className={styles.detail} aria-label="Selected record" data-cls={node.cls}>
    <span className={styles.detailClass}><i aria-hidden="true" />{node.kind === "observations" ? "Recorded observations" : CLASS_LABEL[node.cls]}</span>
    <h3>{node.kind === "finding" ? "Investigator finding" : node.kind === "report" ? node.label : node.label}</h3>
    {node.kind === "finding" && finding && <p className={styles.quote}>{finding.record.observation}</p>}
    <dl className={styles.facts}>
      {node.kind === "source" && evidence && <><Row k="Evidence" v={evidence.id} mono /><Row k="Original SHA-256" v={evidence.original.sha256} mono /><Row k="Size" v={`${formatBytes(evidence.original.byteLength)} · ${evidence.original.byteLength.toLocaleString()} bytes`} /><Row k="Acquired" v={formatTime(evidence.receivedAt)} /></>}
      {(node.kind === "analysis" || node.kind === "observations") && receipt && <><Row k="Analyzer" v={`${receipt.analyzer.id} v${receipt.analyzer.version}`} /><Row k="Completion" v={receipt.completion} /><Row k="Receipt" v={receipt.id} mono /><Row k="Receipt SHA-256" v={receipt.receiptSha256} mono /><Row k="Sealed" v={formatTime(receipt.sealedAt)} /><Row k="Recorded observations" v={String(receipt.findings.length)} /></>}
      {node.kind === "observation" && observation && receipt && <><Row k="Kind" v={observation.kind === "unknown" ? "UNKNOWN" : observation.kind} /><Row k="Value" v={typeof observation.value === "object" ? JSON.stringify(observation.value).slice(0, 160) + (JSON.stringify(observation.value).length > 160 ? "…" : "") : String(observation.value)} />{observation.unit && <Row k="Unit" v={observation.unit} />}<Row k="Method" v={observation.method} /><Row k="Receipt" v={`${receipt.analyzer.id} · ${receipt.id}`} mono /></>}
      {node.kind === "finding" && finding && <><Row k="Review" v={`Analyst ${finding.record.review.status} · ${finding.status}`} />{finding.record.interpretation && <Row k="Interpretation" v={finding.record.interpretation} />}<Row k="Citations" v={finding.record.citations.map(c => `${c.relation} · ${c.receiptId.slice(0, 8)}${c.findingIds.length ? ` (${c.findingIds.join(", ")})` : " (recorded scope)"}`).join("\n") || "none"} /><Row k="Revision" v={`${finding.event.id} · ${finding.eventSha256}`} mono /></>}
      {node.kind === "report" && <><Row k="Export" v={node.recordId} mono /><Row k="Archive SHA-256 (server record)" v={recordedArchiveSha(d.audit, node.recordId) ?? "not recorded"} mono /></>}
    </dl>
    {receipt && (node.kind === "analysis" || node.kind === "observations") && (() => { const o = recordedOutcome(d, receipt.id); return o.outcome === "cancelled" ? <p className={styles.hint}><strong>{o.label}</strong> · {o.explanation}</p> : null; })()}
    {failure && <p className={styles.warn}><strong>Why this failed:</strong> {failure.detail}</p>}
    {node.kind === "report" && <p className={styles.hint}>This hash was recorded by the server when the archive was created. Retain it and verify the downloaded bytes offline; it establishes package integrity, not authenticity or trusted time.</p>}
    {node.kind === "finding" && unresolved.some(u => u.findingEventId === node.recordId) && <p className={styles.warn}>A citation of this finding does not resolve: {unresolved.filter(u => u.findingEventId === node.recordId).map(u => `${u.receiptId.slice(0, 8)} · ${u.reason}`).join("; ")}.</p>}
    <div className={styles.detailActions}>
      {node.kind === "source" && evidence && <button type="button" onClick={() => { w.chooseEvidence(evidence.id); w.setTab("analyze"); }}><ForensicIcon name="analyze" size={14} />Examine source</button>}
      {receipt && <button type="button" onClick={() => w.openReceipt(receipt.id)}><ForensicIcon name="receipt" size={14} />Open receipt</button>}
      {receipt && node.kind !== "observation" && <button type="button" onClick={() => { w.openReceipt(receipt.id); w.setTab("analyze"); }}><ForensicIcon name="analyze" size={14} />Review in instrument</button>}
      {node.kind === "observations" && receipt && <button type="button" onClick={() => onExpand(receipt.id)}><ForensicIcon name="chevronDown" size={14} />Show all observations</button>}
      {node.kind === "observation" && receipt && w.evidence && receipt.inputs.some(i => i.id === w.evidence!.original.id) && d.case.status === "open" && <button type="button" onClick={() => w.beginReceiptFinding(receipt.id, [node.recordId])}><ForensicIcon name="flag" size={14} />Cite in a finding</button>}
      {finding && <button type="button" onClick={() => w.reopenFinding(finding)}><ForensicIcon name="external" size={14} />Reopen saved location</button>}
      {node.kind === "report" && <button type="button" onClick={() => w.setTab("reports")}><ForensicIcon name="reports" size={14} />Open in Reports</button>}
    </div>
  </aside>;
}
