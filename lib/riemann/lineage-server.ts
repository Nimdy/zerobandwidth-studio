import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { RiemannContractError, isUuid } from "./contracts";
import {
  getArtifact,
  getBenchmarkReport,
  getDataset,
  getDatasetRevision,
  getExperimentRevision,
  getExperimentRun,
  getProtocolExperiment,
  getReceipt,
  getResearchReport,
  getResearchRun,
  getRun,
  getSpec,
  uploadLabelForArtifact,
  type RunRecord,
} from "./store-server";
import { CARDS, card as cardRecord } from "./research/cards";
import { HYPOTHESES, hypothesis as hypothesisRecord } from "./research/hypotheses";
import { isUserHypothesisId } from "./custom-research";
import { THEOREMS } from "./sources/theorems";
import { sourceRecord } from "./sources/registry";

/**
 * LINEAGE (GET /api/riemann/lineage?subject=…): the records and registry entries a run, an experiment revision, a
 * theorem or a hypothesis stands in, as a bounded graph. Read-only.
 *
 * Every edge carries a BASIS, assigned by the closed table EDGE_BASIS from its kind and never chosen per edge:
 *  - "recorded"   an actual database link (a foreign key or a frozen-spec field): experiment → run, run → report →
 *                 artifact, run → receipt, run → input artifact, experiment → dataset revision → bound file, …
 *  - "declared"   a link written in this repository's registries (lib/riemann/research/{hypotheses,cards}.ts,
 *                 lib/riemann/sources/{theorems,registry}.ts): hypothesis → algorithm card, card → theorem record,
 *                 theorem record → the source its statement was read from, and a hypothesis whose frozen method uses
 *                 a theorem record as stated → that record (`usesTheorems`, "uses-theorem": H-ZK-4 → Theorem T).
 *  - "conceptual" a stated relationship with no formal dependency data: a hypothesis whose frozen `derivation` is
 *                 "rh_inspired_heuristic" is inspired by the RH statement record; nothing more is implied.
 * NO EDGE IS A PROOF DEPENDENCY. No formal dependency metadata has been acquired (no elaborated types, no kernel
 * export), so no edge kind says that one statement proves, implies or depends on another, and no theorem → theorem
 * edge exists at all (the Schoenfeld equivalence is a theorem RECORD, not an edge between records).
 *
 * Traversal is lineage, not neighbourhood: from the subject, upstream links are followed upstream only (what it was
 * made from or tests) and downstream links downstream only (what was made from it), so a run's lineage never pulls in
 * its experiment's other runs. At most LINEAGE_MAX_NODES nodes; when the bound stops expansion, `truncated` is true.
 */

export const LINEAGE_MAX_NODES = 200;

export const NODE_KINDS = ["source", "theorem", "card", "hypothesis", "experiment", "dataset", "run", "report", "artifact", "receipt"] as const;
export type LineageNodeKind = (typeof NODE_KINDS)[number];
export type LineageBasis = "recorded" | "declared" | "conceptual";

/** The closed set of edge kinds: descriptive verbs of a record or registry relation, never a proof relation. */
export const EDGE_KINDS = [
  "tests", "ran", "freezes-dataset", "binds-file", "read-input", "produced", "reported", "published-as", "receipt",
  "derived-from", "retry-of", "has-card", "cites-theorem", "maps-requirement-to", "statement-read-from", "inspired-by",
  "uses-theorem",
] as const;
export type LineageEdgeKind = (typeof EDGE_KINDS)[number];

/** The basis of every edge kind, and the node kinds it joins (from → to). The only place a basis is decided. */
export const EDGE_BASIS: Readonly<Record<LineageEdgeKind, { basis: LineageBasis; from: LineageNodeKind; to: LineageNodeKind; source: string }>> = {
  "tests": { basis: "recorded", from: "experiment", to: "hypothesis", source: "riemann_experiment_revisions.hypothesis_id / riemann_protocol_experiments.hypothesis_id" },
  "ran": { basis: "recorded", from: "experiment", to: "run", source: "riemann_experiment_runs.experiment_revision_id / riemann_research_runs.protocol_experiment_id" },
  "freezes-dataset": { basis: "recorded", from: "experiment", to: "dataset", source: "riemann_experiment_revisions.dataset_revision_id" },
  "binds-file": { basis: "recorded", from: "dataset", to: "artifact", source: "riemann_dataset_revisions.bindings_json" },
  "read-input": { basis: "recorded", from: "run", to: "artifact", source: "the run's frozen spec input.artifactId" },
  "produced": { basis: "recorded", from: "run", to: "artifact", source: "riemann_runs.output_artifact_id" },
  "reported": { basis: "recorded", from: "run", to: "report", source: "riemann_research_reports.run_id / riemann_benchmark_reports.run_id" },
  "published-as": { basis: "recorded", from: "report", to: "artifact", source: "riemann_research_reports.artifact_id / riemann_benchmark_reports.artifact_id" },
  "receipt": { basis: "recorded", from: "run", to: "receipt", source: "riemann_runs.receipt_id" },
  "derived-from": { basis: "recorded", from: "artifact", to: "artifact", source: "riemann_artifacts.parents_json" },
  "retry-of": { basis: "recorded", from: "run", to: "run", source: "riemann_runs.retry_of_run_id" },
  "has-card": { basis: "declared", from: "hypothesis", to: "card", source: "lib/riemann/research/cards.ts hypothesisIds (and hypotheses.ts cardId)" },
  "cites-theorem": { basis: "declared", from: "card", to: "theorem", source: "lib/riemann/research/cards.ts sourceStatements[].theoremName" },
  "uses-theorem": { basis: "declared", from: "hypothesis", to: "theorem", source: "lib/riemann/research/hypotheses.ts usesTheorems (a method that uses a theorem record as stated, without an algorithm card: H-ZK-4 → Theorem T)" },
  "maps-requirement-to": { basis: "declared", from: "card", to: "theorem", source: "lib/riemann/research/cards.ts hypothesisMapping[].providedBy" },
  "statement-read-from": { basis: "declared", from: "theorem", to: "source", source: "lib/riemann/sources/theorems.ts statementLocation[].sourceId" },
  "inspired-by": { basis: "conceptual", from: "hypothesis", to: "theorem", source: "lib/riemann/research/hypotheses.ts derivation = rh_inspired_heuristic (no formal dependency data)" },
};

/** The RH statement record a heuristic hypothesis is conceptually inspired by. */
const RH_THEOREM = "riemannHypothesis";

export interface LineageNode { id: string; kind: LineageNodeKind; label: string; status: string; ref: string }
export interface LineageEdge { from: string; to: string; kind: LineageEdgeKind; basis: LineageBasis }
export interface LineageGraph { subject: { id: string; kind: LineageNodeKind }; nodes: LineageNode[]; edges: LineageEdge[]; truncated: boolean }

/** A node to visit: its id plus how to describe it (built only when it is admitted). */
interface Ref { id: string; kind: LineageNodeKind; key: string }
interface Link { edge: { from: string; to: string; kind: LineageEdgeKind }; node: Ref }

const ref = (kind: LineageNodeKind, key: string): Ref => ({ id: `${kind}:${key}`, kind, key });
const short = (id: string) => id.slice(0, 8);
const NEIGHBOUR_LIMIT = 200;

// ---------------------------------------------------------------------------------------------------------------
// Record lookups (read-only SQL beside the store's getters)

function experimentOfRun(runId: string): string | null {
  const experimentRun = getExperimentRun(runId);
  if (experimentRun) return experimentRun.experimentRevisionId;
  return getResearchRun(runId)?.protocolExperimentId ?? null;
}

function experimentHypothesis(id: string): string | null {
  return getExperimentRevision(id)?.hypothesisId ?? getProtocolExperiment(id)?.hypothesisId ?? null;
}

function runsOfExperiment(id: string): string[] {
  const rows = cockpitDb().prepare(`SELECT run_id FROM (
      SELECT run_id, created_at FROM riemann_experiment_runs WHERE experiment_revision_id = ?
      UNION ALL SELECT run_id, created_at FROM riemann_research_runs WHERE protocol_experiment_id = ?)
    ORDER BY created_at DESC, run_id DESC LIMIT ?`).all(id, id, NEIGHBOUR_LIMIT) as { run_id: string }[];
  return rows.map((r) => r.run_id);
}

function experimentsOfHypothesis(hypothesisId: string): string[] {
  const rows = cockpitDb().prepare(`SELECT id FROM (
      SELECT id, created_at FROM riemann_experiment_revisions WHERE hypothesis_id = ?
      UNION ALL SELECT id, created_at FROM riemann_protocol_experiments WHERE hypothesis_id = ?)
    ORDER BY created_at DESC, id DESC LIMIT ?`).all(hypothesisId, hypothesisId, NEIGHBOUR_LIMIT) as { id: string }[];
  return rows.map((r) => r.id);
}

/**
 * An operator's OWN hypothesis (a U- id, custom research): it has no registry entry, only the frozen record inside the
 * revision configurations that test it (config.userHypothesis). The newest such revision names it. Null when no
 * revision on this installation froze it, so a U- id is never invented.
 */
function userHypothesis(id: string): { title: string; revisionId: string; userHypothesisSha256: string | null } | null {
  if (!isUserHypothesisId(id)) return null;
  for (const revisionId of experimentsOfHypothesis(id)) {
    const config = getExperimentRevision(revisionId)?.config ?? getProtocolExperiment(revisionId)?.config ?? null;
    const h = config?.userHypothesis && typeof config.userHypothesis === "object" ? config.userHypothesis as Record<string, unknown> : null;
    if (h?.id === id) {
      return { title: typeof h.title === "string" ? h.title : "", revisionId, userHypothesisSha256: typeof config!.userHypothesisSha256 === "string" ? config!.userHypothesisSha256 : null };
    }
  }
  return null;
}

/** The report artifact of a run (research or benchmark), or null. */
function reportArtifactOf(runId: string): string | null {
  return getResearchReport(runId)?.artifactId ?? getBenchmarkReport(runId)?.artifactId ?? null;
}

/** The run whose report was published as this artifact, or null. */
function runReportingArtifact(artifactId: string): string | null {
  const row = cockpitDb().prepare(`SELECT run_id FROM riemann_research_reports WHERE artifact_id = ?
    UNION ALL SELECT run_id FROM riemann_benchmark_reports WHERE artifact_id = ? LIMIT 1`).get(artifactId, artifactId) as { run_id: string } | undefined;
  return row?.run_id ?? null;
}

function runsProducing(artifactId: string): string[] {
  return (cockpitDb().prepare("SELECT id FROM riemann_runs WHERE output_artifact_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
    .all(artifactId, NEIGHBOUR_LIMIT) as { id: string }[]).map((r) => r.id);
}

function runsReading(artifactId: string): string[] {
  return (cockpitDb().prepare(`SELECT r.id FROM riemann_runs r JOIN riemann_specs s ON s.id = r.spec_id
    WHERE json_extract(s.canonical_json, '$.input.artifactId') = ? ORDER BY r.created_at DESC, r.id DESC LIMIT ?`)
    .all(artifactId, NEIGHBOUR_LIMIT) as { id: string }[]).map((r) => r.id);
}

function retriesOf(runId: string): string[] {
  return (cockpitDb().prepare("SELECT id FROM riemann_runs WHERE retry_of_run_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
    .all(runId, NEIGHBOUR_LIMIT) as { id: string }[]).map((r) => r.id);
}

function inputArtifactOf(run: RunRecord): string | null {
  const input = getSpec(run.specId)?.spec.input;
  return input && isUuid(input.artifactId) ? input.artifactId : null;
}

/** Hypotheses whose registry entry links this card (card.hypothesisIds, or hypothesis.cardId). */
function hypothesesOfCard(cardId: string): string[] {
  const c = cardRecord(cardId);
  const ids = new Set<string>(c ? c.hypothesisIds : []);
  for (const h of HYPOTHESES) if (h.cardId === cardId) ids.add(h.hypothesisId);
  return [...ids].filter((id) => hypothesisRecord(id) !== null);
}

function cardsOfHypothesis(hypothesisId: string): string[] {
  const ids = new Set<string>(CARDS.filter((c) => c.hypothesisIds.includes(hypothesisId)).map((c) => c.cardId));
  const own = hypothesisRecord(hypothesisId)?.cardId;
  if (own && cardRecord(own)) ids.add(own);
  return [...ids];
}

const theoremExists = (name: string) => THEOREMS.some((t) => t.name === name);

/** A card's theorem links, each pair once: a sourceStatement cites it; a mapping row that offers it maps to it. */
function theoremsOfCard(cardId: string): { name: string; kind: "cites-theorem" | "maps-requirement-to" }[] {
  const c = cardRecord(cardId);
  if (!c) return [];
  const cited = new Set(c.sourceStatements.map((s) => s.theoremName).filter(theoremExists));
  const out: { name: string; kind: "cites-theorem" | "maps-requirement-to" }[] = [...cited].map((name) => ({ name, kind: "cites-theorem" as const }));
  const mapped = new Set<string>();
  for (const row of c.hypothesisMapping) for (const name of row.providedBy) if (theoremExists(name) && !cited.has(name)) mapped.add(name);
  for (const name of mapped) out.push({ name, kind: "maps-requirement-to" });
  return out;
}

function cardsCitingTheorem(name: string): { cardId: string; kind: "cites-theorem" | "maps-requirement-to" }[] {
  const out: { cardId: string; kind: "cites-theorem" | "maps-requirement-to" }[] = [];
  for (const c of CARDS) for (const t of theoremsOfCard(c.cardId)) if (t.name === name) out.push({ cardId: c.cardId, kind: t.kind });
  return out;
}

function sourcesOfTheorem(name: string): string[] {
  const t = THEOREMS.find((x) => x.name === name);
  return t ? [...new Set(t.statementLocation.map((l) => l.sourceId))] : [];
}

const inspiredHypotheses = () => HYPOTHESES.filter((h) => h.derivation === "rh_inspired_heuristic").map((h) => h.hypothesisId);

// ---------------------------------------------------------------------------------------------------------------
// Upstream and downstream links of each node kind (edge direction is fixed by EDGE_BASIS, not by traversal)

function link(kind: LineageEdgeKind, from: Ref, to: Ref, node: Ref): Link {
  return { edge: { from: from.id, to: to.id, kind }, node };
}

function upstream(n: Ref): Link[] {
  const out: Link[] = [];
  switch (n.kind) {
    case "run": {
      const run = getRun(n.key);
      if (!run) break;
      const experiment = experimentOfRun(run.id);
      if (experiment) { const e = ref("experiment", experiment); out.push(link("ran", e, n, e)); }
      const input = inputArtifactOf(run);
      if (input && getArtifact(input)) { const a = ref("artifact", input); out.push(link("read-input", n, a, a)); }
      if (run.retryOfRunId) { const r = ref("run", run.retryOfRunId); out.push(link("retry-of", n, r, r)); }
      break;
    }
    case "experiment": {
      const h = experimentHypothesis(n.key);
      if (h) { const hr = ref("hypothesis", h); out.push(link("tests", n, hr, hr)); }
      const revision = getExperimentRevision(n.key);
      if (revision) { const d = ref("dataset", revision.datasetRevisionId); out.push(link("freezes-dataset", n, d, d)); }
      break;
    }
    case "dataset": {
      for (const b of getDatasetRevision(n.key)?.bindings ?? []) {
        if (!getArtifact(b.artifactId)) continue;
        const a = ref("artifact", b.artifactId);
        out.push(link("binds-file", n, a, a));
      }
      break;
    }
    case "artifact": {
      const artifact = getArtifact(n.key);
      for (const parent of artifact?.parents ?? []) {
        if (!getArtifact(parent)) continue;
        const p = ref("artifact", parent);
        out.push(link("derived-from", n, p, p));
      }
      const reporter = runReportingArtifact(n.key);
      if (reporter) { const rep = ref("report", reporter); out.push(link("published-as", rep, n, rep)); }
      for (const runId of runsProducing(n.key)) {
        if (runId === reporter) continue; // a research run's output IS its report artifact: one path, through the report
        const r = ref("run", runId);
        out.push(link("produced", r, n, r));
      }
      break;
    }
    case "report": { const r = ref("run", n.key); out.push(link("reported", r, n, r)); break; }
    case "receipt": { const runId = getReceipt(n.key)?.runId; if (runId) { const r = ref("run", runId); out.push(link("receipt", r, n, r)); } break; }
    case "hypothesis": {
      for (const c of cardsOfHypothesis(n.key)) { const cr = ref("card", c); out.push(link("has-card", n, cr, cr)); }
      if (hypothesisRecord(n.key)?.derivation === "rh_inspired_heuristic" && theoremExists(RH_THEOREM)) {
        const t = ref("theorem", RH_THEOREM);
        out.push(link("inspired-by", n, t, t));
      }
      for (const name of hypothesisRecord(n.key)?.usesTheorems ?? []) {
        if (!theoremExists(name)) continue;
        const t = ref("theorem", name);
        out.push(link("uses-theorem", n, t, t));
      }
      break;
    }
    case "card": for (const t of theoremsOfCard(n.key)) { const tr = ref("theorem", t.name); out.push(link(t.kind, n, tr, tr)); } break;
    case "theorem": for (const s of sourcesOfTheorem(n.key)) { const sr = ref("source", s); out.push(link("statement-read-from", n, sr, sr)); } break;
    case "source": break;
  }
  return out;
}

function downstream(n: Ref): Link[] {
  const out: Link[] = [];
  switch (n.kind) {
    case "source":
      for (const t of THEOREMS) if (t.statementLocation.some((l) => l.sourceId === n.key)) { const tr = ref("theorem", t.name); out.push(link("statement-read-from", tr, n, tr)); }
      break;
    case "theorem":
      for (const c of cardsCitingTheorem(n.key)) { const cr = ref("card", c.cardId); out.push(link(c.kind, cr, n, cr)); }
      if (n.key === RH_THEOREM) for (const h of inspiredHypotheses()) { const hr = ref("hypothesis", h); out.push(link("inspired-by", hr, n, hr)); }
      for (const h of HYPOTHESES) if (h.usesTheorems?.includes(n.key)) { const hr = ref("hypothesis", h.hypothesisId); out.push(link("uses-theorem", hr, n, hr)); }
      break;
    case "card": for (const h of hypothesesOfCard(n.key)) { const hr = ref("hypothesis", h); out.push(link("has-card", hr, n, hr)); } break;
    case "hypothesis": for (const e of experimentsOfHypothesis(n.key)) { const er = ref("experiment", e); out.push(link("tests", er, n, er)); } break;
    case "experiment": for (const runId of runsOfExperiment(n.key)) { const r = ref("run", runId); out.push(link("ran", n, r, r)); } break;
    case "run": {
      const run = getRun(n.key);
      if (!run) break;
      const reportArtifact = reportArtifactOf(run.id);
      if (reportArtifact) { const rep = ref("report", run.id); out.push(link("reported", n, rep, rep)); }
      if (run.outputArtifactId && run.outputArtifactId !== reportArtifact && getArtifact(run.outputArtifactId)) {
        const a = ref("artifact", run.outputArtifactId);
        out.push(link("produced", n, a, a));
      }
      if (run.receiptId && getReceipt(run.receiptId)) { const rc = ref("receipt", run.receiptId); out.push(link("receipt", n, rc, rc)); }
      for (const retry of retriesOf(run.id)) { const r = ref("run", retry); out.push(link("retry-of", r, n, r)); }
      break;
    }
    case "report": { const a = reportArtifactOf(n.key); if (a && getArtifact(a)) { const ar = ref("artifact", a); out.push(link("published-as", n, ar, ar)); } break; }
    case "artifact":
      for (const runId of runsReading(n.key)) { const r = ref("run", runId); out.push(link("read-input", r, n, r)); }
      for (const row of cockpitDb().prepare("SELECT id FROM riemann_artifacts WHERE EXISTS (SELECT 1 FROM json_each(parents_json) WHERE value = ?) LIMIT ?").all(n.key, NEIGHBOUR_LIMIT) as { id: string }[]) {
        const child = ref("artifact", row.id);
        out.push(link("derived-from", child, n, child));
      }
      break;
    case "dataset":
    case "receipt":
      break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Node descriptions

function describe(n: Ref): LineageNode {
  const base = { id: n.id, kind: n.kind };
  switch (n.kind) {
    case "run": {
      const run = getRun(n.key)!;
      const research = getResearchRun(run.id);
      const experiment = experimentOfRun(run.id);
      const what = research?.kind === "computation" ? research.lane : experiment ? (experimentHypothesis(experiment) ?? run.operation) : run.operation;
      return { ...base, label: `${what} run ${short(run.id)}`, status: run.state, ref: `/api/riemann/runs/${run.id}` };
    }
    case "experiment": {
      const dataset = getExperimentRevision(n.key);
      const protocol = dataset ? null : getProtocolExperiment(n.key);
      const h = dataset?.hypothesisId ?? protocol?.hypothesisId ?? "experiment";
      const purpose = dataset?.purpose ?? protocol?.purpose ?? "";
      return { ...base, label: `${h} ${purpose} revision ${short(n.key)}`.replace(/\s+/g, " "), status: dataset ? "frozen dataset-arms revision" : "frozen protocol revision", ref: `experiments/${n.key}` };
    }
    case "dataset": {
      const revision = getDatasetRevision(n.key);
      const dataset = revision ? getDataset(revision.datasetId) : null;
      return { ...base, label: `${dataset?.label ?? "dataset"} revision ${short(n.key)}`, status: "frozen", ref: revision ? `/api/riemann/datasets/${revision.datasetId}/revisions` : `datasets/${n.key}` };
    }
    case "artifact": {
      const a = getArtifact(n.key)!;
      const label = uploadLabelForArtifact(a.artifactId);
      return { ...base, label: label ? `${label} (${a.kind})` : `${a.kind} ${a.sha256.slice(0, 12)}`, status: "published", ref: `/api/riemann/artifacts/${a.artifactId}` };
    }
    case "report": {
      const research = getResearchReport(n.key);
      return { ...base, label: `${research?.reportSchema ?? "riemann-bench-report"} of run ${short(n.key)}`, status: "recorded", ref: `/api/riemann/runs/${n.key}/report` };
    }
    case "receipt": {
      const r = getReceipt(n.key)!;
      const state = typeof r.receipt.state === "string" ? r.receipt.state : "recorded";
      return { ...base, label: `receipt ${short(r.id)}`, status: state, ref: `/api/riemann/receipts/${r.id}` };
    }
    case "hypothesis": {
      const h = hypothesisRecord(n.key);
      if (!h) {
        // A U- hypothesis: the same node kind, labelled user-defined, from its frozen revision configuration.
        const u = userHypothesis(n.key)!;
        return { ...base, label: `${n.key} · ${u.title || "untitled"} (user-defined)`, status: `user-defined; frozen in revision ${short(u.revisionId)}${u.userHypothesisSha256 ? ` (sha256 ${u.userHypothesisSha256.slice(0, 12)}…)` : ""}; never a qualification`, ref: `experiments/${u.revisionId}` };
      }
      return { ...base, label: `${h.hypothesisId} v${h.version}`, status: `frozen ${h.frozenAt}; ${h.derivation}`, ref: `hypotheses/${h.hypothesisId}` };
    }
    case "card": {
      const c = cardRecord(n.key)!;
      return { ...base, label: c.title, status: `${c.decision} (${c.decisionStatus})`, ref: `cards/${c.cardId}` };
    }
    case "theorem": {
      const t = THEOREMS.find((x) => x.name === n.key)!;
      return { ...base, label: t.name, status: `external ${t.externalVerification}; local ${t.localVerification}; statement ${t.statementStatus}`, ref: `theorems/${t.name}` };
    }
    case "source": {
      const s = sourceRecord(n.key);
      return { ...base, label: s?.title ?? n.key, status: s ? s.sourceStatus : "not in the source registry", ref: `sources/${n.key}` };
    }
  }
}

function exists(n: Ref): boolean {
  switch (n.kind) {
    case "run": return getRun(n.key) !== null;
    case "experiment": return getExperimentRevision(n.key) !== null || getProtocolExperiment(n.key) !== null;
    case "dataset": return getDatasetRevision(n.key) !== null;
    case "artifact": return getArtifact(n.key) !== null;
    case "report": return reportArtifactOf(n.key) !== null;
    case "receipt": return getReceipt(n.key) !== null;
    case "hypothesis": return hypothesisRecord(n.key) !== null || userHypothesis(n.key) !== null;
    case "card": return cardRecord(n.key) !== null;
    case "theorem": return theoremExists(n.key);
    case "source": return true; // a theorem may name a source the registry does not hold; it is shown as such
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The graph

/** Resolve the `subject` query value to a node, or refuse (422 malformed, 404 unknown). */
export function resolveLineageSubject(subject: string | null): Ref {
  if (subject === null || subject.length < 1 || subject.length > 128 || !/^[A-Za-z0-9_.:@-]+$/.test(subject)) {
    throw new RiemannContractError("SPEC_INVALID", "subject must be a run ID, an experiment revision ID, a theorem name or a hypothesis ID.", { reason: "subject" });
  }
  if (isUuid(subject)) {
    if (getRun(subject)) return ref("run", subject);
    if (getExperimentRevision(subject) || getProtocolExperiment(subject)) return ref("experiment", subject);
    throw new RiemannContractError("NOT_FOUND", "No Riemann run or experiment revision has that ID.");
  }
  if (theoremExists(subject)) return ref("theorem", subject);
  if (hypothesisRecord(subject) || userHypothesis(subject)) return ref("hypothesis", subject);
  throw new RiemannContractError("NOT_FOUND", "No theorem record or hypothesis has that name.");
}

export function lineage(subjectParam: string | null): LineageGraph {
  const subject = resolveLineageSubject(subjectParam);
  const nodes = new Map<string, LineageNode>();
  const edges = new Map<string, LineageEdge>();
  let truncated = false;
  const admit = (n: Ref): boolean => {
    if (nodes.has(n.id)) return true;
    if (nodes.size >= LINEAGE_MAX_NODES) { truncated = true; return false; }
    if (!exists(n)) return false;
    nodes.set(n.id, describe(n));
    return true;
  };
  const addEdge = (e: Link["edge"]): void => {
    if (!nodes.has(e.from) || !nodes.has(e.to)) return;
    const key = `${e.from}\u0000${e.to}\u0000${e.kind}`;
    if (!edges.has(key)) edges.set(key, { ...e, basis: EDGE_BASIS[e.kind].basis });
  };
  admit(subject);
  for (const direction of [upstream, downstream]) {
    const queue: Ref[] = [subject];
    const seen = new Set<string>([subject.id]);
    while (queue.length) {
      const n = queue.shift()!;
      for (const l of direction(n)) {
        if (!admit(l.node)) continue;
        addEdge(l.edge);
        if (!seen.has(l.node.id)) { seen.add(l.node.id); queue.push(l.node); }
      }
    }
  }
  return { subject: { id: subject.id, kind: subject.kind }, nodes: [...nodes.values()], edges: [...edges.values()], truncated };
}
