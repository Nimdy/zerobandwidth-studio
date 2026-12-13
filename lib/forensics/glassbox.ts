/** GlassBox: the evidence chain Source → Analysis → Recorded observation → Investigator finding → Report, built
 * only from relationships the records state. A source feeds an analysis because the analysis's frozen
 * specification names it as input; an observation belongs to the receipt that sealed it; a finding cites a
 * receipt (and, when it says so, specific observations) in its own retained revision; a report includes what its
 * retained selection lists. No relationship is inferred from timing, names or similarity. */
import type { Finding, ForensicReceipt } from "./contracts";
import type { ForensicCaseView } from "./view-types";
import type { InvestigatorFinding, InvestigatorRecordView } from "./investigator-types";
import type { ProvenanceReport } from "./investigation-map";
import { receiptState, INSTRUMENT_STATE_LABELS, type InstrumentState } from "./investigation-map";

export type GlassNodeKind = "source" | "analysis" | "observation" | "observations" | "finding" | "report";
export type GlassBasis = "input" | "recorded" | "cited" | "about" | "included";
/** Epistemic class shown on each node: what kind of statement it is, never whether it is true. */
export type GlassClass = "recorded-fact" | "measurement" | "unknown" | "interpretation" | "refused" | "failed" | "research" | "package";
export interface GlassNode {
  id: string; kind: GlassNodeKind; column: 0 | 1 | 2 | 3 | 4; label: string; detail: string; cls: GlassClass;
  recordId: string; receiptId?: string; evidenceId?: string; state?: InstrumentState; superseded?: boolean; count?: number;
}
export interface GlassEdge { from: string; to: string; basis: GlassBasis; relation: string }
export interface GlassCitationCheck { total: number; resolved: number; unresolved: { findingEventId: string; receiptId: string; reason: string }[] }
export interface GlassBox { nodes: GlassNode[]; edges: GlassEdge[]; citations: GlassCitationCheck; observationTotal: number; unknownTotal: number }

const RESEARCH = new Set(["spatial-dataset", "gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency", "spatial-runtime-probe", "oracle-init-validate", "oracle-scale-validate", "oracle-orient-validate"]);
export const isResearchAnalyzer = (id: string) => RESEARCH.has(id);
const short = (s: string) => s.slice(0, 8);
const observationClass = (f: Finding): GlassClass => f.kind === "unknown" ? "unknown" : f.kind === "inference" || f.kind === "hypothesis" ? "interpretation" : "measurement";
function analysisClass(r: ForensicReceipt): GlassClass {
  if (isResearchAnalyzer(r.analyzer.id)) return "research";
  const s = receiptState(r);
  return s === "completed" ? "measurement" : s === "unsupported" ? "refused" : "failed";
}

/** Sources a receipt analyzed, from its frozen specification (and its direct inputs as a fallback). */
export function receiptSources(detail: ForensicCaseView, r: ForensicReceipt): string[] {
  const spec = detail.experiments.find(s => s.id === r.experimentId && s.caseId === r.caseId);
  const fromSpec = spec?.inputs.map(i => i.evidenceId) ?? [];
  const direct = detail.evidence.filter(e => r.inputs.some(i => i.id === e.original.id)).map(e => e.id);
  return [...new Set([...fromSpec, ...direct])].filter(id => detail.evidence.some(e => e.id === id));
}

/** Each current citation resolves when its receipt is a sealed receipt of this case and every observation it names
 * is recorded in that receipt. This checks references between records, never the truth of any of them. */
export function checkCitations(detail: ForensicCaseView, findings: readonly InvestigatorRecordView<InvestigatorFinding>[]): GlassCitationCheck {
  const out: GlassCitationCheck = { total: 0, resolved: 0, unresolved: [] };
  for (const f of findings) {
    if (f.status !== "CURRENT") continue;
    for (const c of f.record.citations) {
      out.total++;
      const r = detail.receipts.find(x => x.id === c.receiptId && x.caseId === detail.case.id);
      const missing = r ? c.findingIds.filter(id => !r.findings.some(o => o.id === id)) : [];
      if (!r) out.unresolved.push({ findingEventId: f.event.id, receiptId: c.receiptId, reason: "receipt not in this case" });
      else if (r.receiptSha256 !== c.receiptSha256) out.unresolved.push({ findingEventId: f.event.id, receiptId: c.receiptId, reason: "receipt hash differs from the cited hash" });
      else if (missing.length) out.unresolved.push({ findingEventId: f.event.id, receiptId: c.receiptId, reason: `observation ${missing.join(", ")} not recorded in that receipt` });
      else out.resolved++;
    }
  }
  return out;
}

export function glassBox(detail: ForensicCaseView, findings: readonly InvestigatorRecordView<InvestigatorFinding>[], reports: readonly ProvenanceReport[],
  options: { focusEvidenceId?: string | null; expandReceiptId?: string | null; includeSuperseded?: boolean } = {}): GlassBox {
  const nodes = new Map<string, GlassNode>(), edges: GlassEdge[] = [];
  const add = (n: GlassNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const link = (from: string, to: string, basis: GlassBasis, relation: string) => { if (nodes.has(from) && nodes.has(to) && !edges.some(e => e.from === from && e.to === to)) edges.push({ from, to, basis, relation }); };
  const focus = options.focusEvidenceId ?? null;
  const shownFindings = findings.filter(f => options.includeSuperseded || f.status === "CURRENT");
  const receipts = detail.receipts.filter(r => !focus || receiptSources(detail, r).includes(focus) || shownFindings.some(f => f.record.source.evidenceId === focus && f.record.citations.some(c => c.receiptId === r.id)));
  const sourceIds = new Set(focus ? [focus] : detail.evidence.map(e => e.id));
  for (const e of detail.evidence) if (sourceIds.has(e.id)) add({ id: `src:${e.id}`, kind: "source", column: 0, label: e.originalFilename, detail: `Original preserved · SHA-256 ${short(e.original.sha256)}… · ${e.original.byteLength.toLocaleString()} bytes`, cls: "recorded-fact", recordId: e.id, evidenceId: e.id });
  const cited = new Map<string, Set<string>>();
  for (const f of shownFindings) for (const c of f.record.citations) { const set = cited.get(c.receiptId) ?? new Set<string>(); c.findingIds.forEach(id => set.add(id)); cited.set(c.receiptId, set); }
  let observationTotal = 0, unknownTotal = 0;
  for (const r of receipts) {
    const id = `rc:${r.id}`, state = receiptState(r);
    add({ id, kind: "analysis", column: 1, label: `${r.analyzer.id} v${r.analyzer.version}`, detail: `${isResearchAnalyzer(r.analyzer.id) ? "Unqualified research · " : ""}${INSTRUMENT_STATE_LABELS[state]} · receipt ${short(r.id)}`, cls: analysisClass(r), recordId: r.id, receiptId: r.id, state });
    for (const s of receiptSources(detail, r)) link(`src:${s}`, id, "input", "analyzed as frozen input");
    observationTotal += r.findings.length; unknownTotal += r.findings.filter(f => f.kind === "unknown").length;
    const citedHere = cited.get(r.id) ?? new Set<string>(), expanded = options.expandReceiptId === r.id;
    const shown = r.findings.filter(f => expanded || citedHere.has(f.id));
    for (const o of shown) {
      const oid = `ob:${r.id}:${o.id}`;
      add({ id: oid, kind: "observation", column: 2, label: o.name, detail: `${o.kind === "unknown" ? "UNKNOWN" : o.kind}${o.unit ? ` · ${o.unit}` : ""} · ${r.analyzer.id}`, cls: observationClass(o), recordId: o.id, receiptId: r.id });
      link(id, oid, "recorded", "recorded in sealed receipt");
    }
    const rest = r.findings.length - shown.length;
    if (rest > 0) {
      const sid = `obs:${r.id}`, unknown = r.findings.filter(f => f.kind === "unknown" && !shown.includes(f)).length;
      add({ id: sid, kind: "observations", column: 2, label: `${rest} ${shown.length ? "more " : ""}${rest === 1 ? "observation" : "observations"}`, detail: `${r.analyzer.id}${unknown ? ` · ${unknown} UNKNOWN` : ""} · select to expand`, cls: unknown ? "unknown" : "measurement", recordId: r.id, receiptId: r.id, count: rest });
      link(id, sid, "recorded", "recorded in sealed receipt");
    }
  }
  for (const f of shownFindings) {
    if (focus && f.record.source.evidenceId !== focus && !f.record.citations.some(c => receipts.some(r => r.id === c.receiptId))) continue;
    const id = `fd:${f.event.id}`;
    add({ id, kind: "finding", column: 3, label: f.record.observation, detail: `Analyst ${f.record.review.status} · ${f.record.citations.length} ${f.record.citations.length === 1 ? "citation" : "citations"}${f.status === "SUPERSEDED" ? " · superseded" : ""}`, cls: "interpretation", recordId: f.event.id, evidenceId: f.record.source.evidenceId, superseded: f.status === "SUPERSEDED" });
    link(`src:${f.record.source.evidenceId}`, id, "about", "finding about this source");
    for (const c of f.record.citations) {
      const named = c.findingIds.map(o => `ob:${c.receiptId}:${o}`).filter(o => nodes.has(o));
      if (named.length) named.forEach(o => link(o, id, "cited", `cited · ${c.relation}`));
      else link(`rc:${c.receiptId}`, id, "cited", `cited · ${c.relation} (recorded scope)`);
    }
  }
  for (const rep of reports) {
    const touches = rep.receiptIds.some(r => nodes.has(`rc:${r}`)) || rep.findingEventIds.some(f => nodes.has(`fd:${f}`));
    if (!touches) continue;
    const id = `rp:${rep.exportId}`;
    add({ id, kind: "report", column: 4, label: rep.kind === "case-report" ? "Case report" : rep.kind === "investigator-report" ? "Investigator report" : "Receipt export", detail: `Archive SHA-256 ${short(rep.sha256)}… · export ${short(rep.exportId)}`, cls: "package", recordId: rep.exportId });
    rep.receiptIds.forEach(r => link(`rc:${r}`, id, "included", "included in the sealed package"));
    rep.findingEventIds.forEach(f => link(`fd:${f}`, id, "included", "included in the sealed package"));
  }
  return { nodes: [...nodes.values()], edges, citations: checkCitations(detail, findings), observationTotal, unknownTotal };
}

/** Every node reachable upstream or downstream from one node: the chain that supports it and what it supports. */
export function connectedChain(box: Pick<GlassBox, "edges">, start: string): Set<string> {
  const keep = new Set([start]);
  for (const direction of ["down", "up"] as const) {
    const queue = [start], seen = new Set([start]);
    while (queue.length) {
      const at = queue.shift()!;
      for (const e of box.edges) {
        // Upstream and downstream are walked separately, so a sibling record that shares an ancestor (another finding
        // about the same source) is never reached through that ancestor.
        const next = direction === "down" ? (e.from === at ? e.to : null) : (e.to === at ? e.from : null);
        if (!next || seen.has(next)) continue;
        seen.add(next); keep.add(next); queue.push(next);
      }
    }
  }
  return keep;
}
