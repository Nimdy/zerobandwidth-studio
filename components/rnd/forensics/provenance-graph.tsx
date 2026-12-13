"use client";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { provenanceGraph, recordedExports, type ProvenanceNode, type ProvenanceNodeKind, type ProvenanceReport } from "@/lib/forensics/investigation-map";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { useKnownLineages } from "./use-known-lineages";
import styles from "./investigation-map.module.css";

const COLUMNS: { kind: ProvenanceNodeKind[]; title: string }[] = [
  { kind: ["evidence"], title: "Acquired sources" }, { kind: ["declaration"], title: "Supplied transformations" }, { kind: ["receipt"], title: "Analysis receipts" },
  { kind: ["finding"], title: "Analyst findings" }, { kind: ["report", "archive"], title: "Reports · archives" },
];
const W = 192, H = 40, GAP = 10, COL = 232, TOP = 34;
const BASIS_LABEL = { observed: "Observed in sealed records", declared: "Supplied declaration (not verified)", authored: "Analyst-authored link" } as const;

/** Loads the selected records inside each retained report through the existing report routes. */
export function useReportSelections(caseId: string, exports: ReturnType<typeof recordedExports>) {
  const [reports, setReports] = useState<ProvenanceReport[]>([]), [error, setError] = useState<string | null>(null);
  const key = exports.map(e => e.exportId).join(",");
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const loaded: ProvenanceReport[] = [];
        for (const e of exports.slice(-24)) {
          if (e.schema?.startsWith("forensic-case-export/")) {
            const body = await fetch(`/api/forensics/cases/${caseId}/reports?exportId=${e.exportId}&format=json`, { signal: abort.signal }).then(r => r.ok ? r.json() : null);
            loaded.push({ exportId: e.exportId, kind: "case-report", sha256: e.sha256, receiptIds: body?.report?.receipts?.map((x: { receipt: { id: string } }) => x.receipt.id) ?? [],
              findingEventIds: [], declarationEventIds: body?.report?.knownTransformations?.map((x: { event: { id: string } }) => x.event.id) ?? [] });
          } else if (e.schema === "forensic-investigator-export/v1") {
            const body = await fetch(`/api/forensics/cases/${caseId}/investigator-reports?exportId=${e.exportId}&format=json`, { signal: abort.signal }).then(r => r.ok ? r.json() : null);
            loaded.push({ exportId: e.exportId, kind: "investigator-report", sha256: e.sha256, receiptIds: [], declarationEventIds: [],
              findingEventIds: body?.report?.selection?.findings?.map((x: { eventId: string }) => x.eventId) ?? [] });
          } else loaded.push({ exportId: e.exportId, kind: "receipt-export", sha256: e.sha256, receiptIds: e.receiptId ? [e.receiptId] : [], findingEventIds: [], declarationEventIds: [] });
        }
        if (!abort.signal.aborted) { setReports(loaded); setError(null); }
      } catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    })();
    return () => abort.abort();
  }, [caseId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { reports, error };
}

export function ProvenanceGraph({ workspace: w }: { workspace: AnalystWorkspace }) {
  const d = w.detail!, exports = useMemo(() => recordedExports(d), [d]);
  const { lineages, error: lineageError } = useKnownLineages(d.case.id, d.audit?.length), { reports, error: reportError } = useReportSelections(d.case.id, exports), error = lineageError ?? reportError;
  const [scope, setScope] = useState<"focus" | "case">("focus");
  const findings = useMemo(() => w.investigation?.caseId === d.case.id ? w.investigation.findings : [], [w.investigation, d.case.id]);
  const graph = useMemo(() => {
    const full = provenanceGraph(d, findings, lineages, reports);
    if (scope === "case" || !w.evidenceId) return full;
    // Focus: what follows from the selected source (its receipts, findings, reports and archives, and the derived
    // sources it was declared to produce), plus declarations that name it as their target. A report never pulls in
    // the other sources it also includes.
    const start = `evidence:${w.evidenceId}`, keep = new Set([start]), queue = [start];
    while (queue.length) { const at = queue.shift()!;
      for (const e of full.edges) if (e.from === at && !keep.has(e.to) && !(e.to.startsWith("evidence:") && at.startsWith("declaration:") && keep.has(e.to))) {
        keep.add(e.to); if (!e.to.startsWith("evidence:")) queue.push(e.to); } }
    for (const e of full.edges) if (e.to === start && e.from.startsWith("declaration:")) { keep.add(e.from); for (const f of full.edges) if (f.to === e.from) keep.add(f.from); }
    return { nodes: full.nodes.filter(n => keep.has(n.id)), edges: full.edges.filter(e => keep.has(e.from) && keep.has(e.to)) };
  }, [d, findings, lineages, reports, scope, w.evidenceId]);
  const placed = new Map<string, { x: number; y: number; node: ProvenanceNode }>();
  // Each column is ordered by the mean row of its recorded upstream neighbours, which keeps related records level.
  COLUMNS.forEach((column, c) => {
    const rowOf = (id: string) => placed.get(id) ? (placed.get(id)!.y - TOP) / (H + GAP) : null;
    const weight = (n: ProvenanceNode) => { const rows = graph.edges.filter(e => e.to === n.id).map(e => rowOf(e.from)).filter((r): r is number => r !== null); return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : Infinity; };
    const weights = new Map(graph.nodes.filter(n => column.kind.includes(n.kind) && n.kind !== "archive").map((n, i) => [n.id, c ? weight(n) : i]));
    graph.nodes.filter(n => column.kind.includes(n.kind)).map((n, i) => ({ n, i, w: n.kind === "archive" ? (weights.get(`report:${n.recordId}`) ?? Infinity) + 1e-6 : weights.get(n.id)! })).sort((a, b) => a.w - b.w || a.i - b.i)
      .forEach(({ n }, row) => placed.set(n.id, { x: c * COL + 8, y: TOP + row * (H + GAP), node: n }));
  });
  const height = Math.max(160, ...[...placed.values()].map(p => p.y + H + 16));

  function open(node: ProvenanceNode) {
    if (node.kind === "evidence") w.chooseEvidence(node.recordId);
    else if (node.kind === "receipt") w.openReceipt(node.recordId);
    else if (node.kind === "finding") { const view = findings.find(f => f.event.id === node.recordId); if (view) w.reopenFinding(view); }
    else if (node.kind === "declaration") { const l = lineages.find(x => x.event.id === node.recordId); if (l) w.chooseEvidence(l.declaration.target.evidenceId); }
    else {
      const rep = reports.find(r => r.exportId === node.recordId);
      const url = node.kind === "archive" || rep?.kind === "receipt-export" ? `/api/forensics/exports/${node.recordId}`
        : rep?.kind === "case-report" ? `/api/forensics/cases/${d.case.id}/reports?exportId=${node.recordId}&format=html` : `/api/forensics/cases/${d.case.id}/investigator-reports?exportId=${node.recordId}&format=html`;
      window.open(url, "_blank", "noopener");
    }
  }
  const key = (node: ProvenanceNode) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(node); } };
  return <section className={styles.graphPanel} aria-label="Evidence and provenance graph">
    <div className={styles.graphHeading}><div><span className={styles.eyebrow}>EVIDENCE AND PROVENANCE</span><h2>How the records connect</h2>
      <p>Each line is a recorded relationship. Selecting a node opens its record. A retained archive's hash establishes package integrity only, never the authenticity of its contents.</p></div>
      <div className={styles.segmented} role="group" aria-label="Graph scope"><button type="button" aria-pressed={scope === "focus"} onClick={() => setScope("focus")} disabled={!w.evidenceId}>Evidence in focus</button><button type="button" aria-pressed={scope === "case"} onClick={() => setScope("case")}>Whole case</button></div></div>
    <ul className={styles.edgeLegend} aria-label="Line meanings">{(Object.keys(BASIS_LABEL) as (keyof typeof BASIS_LABEL)[]).map(b => <li key={b}><svg width="34" height="10" aria-hidden="true"><line x1="0" y1="5" x2="34" y2="5" className={styles[`edge_${b}`]} /></svg>{BASIS_LABEL[b]}</li>)}</ul>
    {error && <p role="alert" className={styles.note}>Declarations or report selections could not be read: {error}. The graph shows only what loaded.</p>}
    <div className={styles.graphScroll}><svg className={styles.graph} viewBox={`0 0 ${COLUMNS.length * COL} ${height}`} width={COLUMNS.length * COL} height={height} role="img" aria-label={`${graph.nodes.length} records and ${graph.edges.length} recorded relationships`}>
      {COLUMNS.map((c, i) => <text key={c.title} x={i * COL + 8} y={18} className={styles.columnTitle}>{c.title.toUpperCase()}</text>)}
      {graph.edges.map((e, i) => { const a = placed.get(e.from), b = placed.get(e.to); if (!a || !b) return null;
        const sameColumn = a.x === b.x, x1 = a.x + W, y1 = a.y + H / 2, x2 = sameColumn ? b.x + W : b.x, y2 = b.y + H / 2;
        const path = sameColumn ? `M${x1},${y1} C${x1 + 40},${y1} ${x2 + 40},${y2} ${x2},${y2}` : `M${x1},${y1} C${x1 + 40},${y1} ${x2 - 40},${y2} ${x2},${y2}`;
        return <path key={i} d={path} className={styles[`edge_${e.basis}`]}><title>{e.relation} · {BASIS_LABEL[e.basis]}</title></path>; })}
      {[...placed.values()].map(({ x, y, node }) => <g key={node.id} transform={`translate(${x},${y})`} className={`${styles.node} ${styles[`node_${node.kind}`]} ${node.status === "SUPERSEDED" ? styles.superseded : ""} ${node.kind === "evidence" && node.recordId === w.evidenceId ? styles.nodeFocus : ""}`}
        role="button" tabIndex={0} aria-label={`${node.kind}: ${node.label}. ${node.detail}`} onClick={() => open(node)} onKeyDown={key(node)}>
        <rect width={W} height={H} rx="4" /><text x="9" y="16" className={styles.nodeLabel}>{node.label.length > 28 ? node.label.slice(0, 27) + "…" : node.label}</text>
        <text x="9" y="31" className={styles.nodeDetail}>{node.detail.length > 34 ? node.detail.slice(0, 33) + "…" : node.detail}</text><title>{node.label} · {node.detail}</title></g>)}
    </svg></div>
    <details className={styles.unplaced}><summary>Relationships as a list · {graph.edges.length}</summary><ul>{graph.edges.map((e, i) => <li key={i}>{placed.get(e.from)?.node.label} → <em>{e.relation}</em> → {placed.get(e.to)?.node.label} <span className={styles.muted}>({BASIS_LABEL[e.basis]})</span></li>)}</ul></details>
  </section>;
}
