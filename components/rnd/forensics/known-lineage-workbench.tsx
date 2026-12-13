"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ArtifactRef, EvidenceItem, ForensicReceipt } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { KnownLineageEndpoint, KnownLineageInput, KnownLineageView } from "@/lib/forensics/known-lineage-types";
import styles from "./known-lineage-workbench.module.css";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const sameArtifact = (a: ArtifactRef | undefined, b: ArtifactRef | undefined): boolean => !!a && !!b && ["id", "sha256", "byteLength", "role", "storage", "objectKey"].every(k => a[k as keyof ArtifactRef] === b[k as keyof ArtifactRef]);
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const keys = Object.keys(a).sort(); return same(keys, Object.keys(b).sort()) && keys.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const acquired = (detail: ForensicCaseView) => detail.evidence.filter(e => e.caseId === detail.case.id && e.original.role === "encoded-original" && e.original.storage === "originals");
const endpoint = (e: EvidenceItem): KnownLineageEndpoint => ({ evidenceId: e.id, artifact: e.original });
/** These are custody joins, never a browser verification of source bytes. The
 * selected GET's existing storage owner performs the actual SHA/length check. */
export function validateKnownLineageView(view: KnownLineageView, detail: ForensicCaseView, requireVerified = false): KnownLineageView {
  const d = view?.declaration;
  if (!d || !view.event || view.event.caseId !== detail.case.id || d.caseId !== detail.case.id || !UUID.test(view.event.id) || !SHA.test(view.eventSha256)
      || d.schema !== "forensic-known-transformation/v1" || d.source.evidenceId === d.target.evidenceId
      || !["CURRENT", "SUPERSEDED"].includes(view.status) || !["METADATA_ONLY", "SELECTED_ARTIFACTS_REVERIFIED"].includes(view.verification)
      || requireVerified && view.verification !== "SELECTED_ARTIFACTS_REVERIFIED") throw new Error("The lineage record is unavailable in this case or lacks selected byte verification.");
  for (const ref of [d.source, d.target, ...(d.manifest ? [d.manifest.endpoint] : [])]) {
    const e = acquired(detail).find(e => e.id === ref.evidenceId);
    if (!e || !sameArtifact(ref.artifact, e.original)) throw new Error("A lineage endpoint or supplied manifest differs from the preserved acquisition.");
  }
  const relation = d.source.artifact.sha256 === d.target.artifact.sha256 && d.source.artifact.byteLength === d.target.artifact.byteLength ? "SAME_SHA256_AND_LENGTH" : "DIFFERENT_SHA256_OR_LENGTH";
  const support = d.manifest ? "DOCUMENTED_DECLARATION" : d.operation ? "ANALYST_DECLARATION" : "UNKNOWN";
  if (d.byteIdentity !== relation || d.support !== support || !same(d.inferences, { sharedOrigin: "UNKNOWN", transformationExecuted: "UNKNOWN", authenticity: "UNKNOWN" }))
    throw new Error("Recorded byte identity, declaration support or UNKNOWN inferences are inconsistent.");
  return view;
}
export function knownLineageReceipts(detail: ForensicCaseView, ref: KnownLineageEndpoint): ForensicReceipt[] {
  return detail.receipts.filter(r => r.caseId === detail.case.id && (r.inputs.some(a => sameArtifact(a, ref.artifact)) || detail.experiments.some(s => s.caseId === detail.case.id && s.id === r.experimentId && s.inputs.some(i => i.evidenceId === ref.evidenceId)))).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
}
async function json<T>(response: Response): Promise<T> { const value = await response.json(); if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${response.status}).`); return value as T; }
function Exact({ label, value }: { label: string; value: unknown }) { return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>; }
function EndpointIdentity({ label, identity, detail, onSelectEvidence }: { label: string; identity: KnownLineageEndpoint; detail: ForensicCaseView; onSelectEvidence: (id: string) => void }) {
  const evidence = detail.evidence.find(e => e.id === identity.evidenceId);
  return <section className={styles.endpoint} aria-label={`${label} acquired identity`}><strong>{label} · {evidence?.originalFilename ?? identity.evidenceId}</strong><code>Evidence {identity.evidenceId}<br />Artifact {identity.artifact.id}<br />SHA-256 {identity.artifact.sha256}<br />{identity.artifact.byteLength} B · preserved acquired original</code><div className={styles.actions}><button type="button" onClick={() => onSelectEvidence(identity.evidenceId)}>Focus {label.toLowerCase()} acquisition</button></div></section>;
}
export interface KnownLineageWorkbenchProps {
  detail: ForensicCaseView; evidenceId: string; pending?: boolean; refresh: () => Promise<void>;
  onSelectEvidence: (id: string) => void; onViewReceipt: (id: string) => void; onAcquireManifest: () => void;
  onAnalyzeEvidence: (evidenceId: string, analyzerId: string, receiptId: string) => void;
  onCompareReceipts: (sourceEvidenceId: string, sourceReceiptId: string, targetReceiptId: string, analyzerId: string) => void;
  onExport: (receipt: ForensicReceipt, selection: { includeOriginals: boolean; knownTransformationIds: readonly string[] }) => Promise<unknown>;
}
export function KnownLineageWorkbench({ detail, evidenceId, pending = false, refresh, onSelectEvidence, onViewReceipt, onAcquireManifest, onAnalyzeEvidence, onCompareReceipts, onExport }: KnownLineageWorkbenchProps) {
  const [sourceId, setSourceId] = useState(evidenceId), [targetId, setTargetId] = useState("");
  const [declared, setDeclared] = useState(false), [name, setName] = useState(""), [tool, setTool] = useState(""), [version, setVersion] = useState(""), [description, setDescription] = useState(""), [manifestId, setManifestId] = useState(""), [note, setNote] = useState(""), [supersedes, setSupersedes] = useState<string | null>(null);
  const [records, setRecords] = useState<KnownLineageView[]>([]), [selectedId, setSelectedId] = useState(""), [selected, setSelected] = useState<KnownLineageView | null>(null), [shown, setShown] = useState(12);
  const [listError, setListError] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState(""), [loading, setLoading] = useState(false), [verifying, setVerifying] = useState(false), [busy, setBusy] = useState(false);
  const [anchorId, setAnchorId] = useState(""), [includeOriginals, setIncludeOriginals] = useState(false);
  const inFlight = useRef(false), activeCase = useRef(detail.case.id), listAbort = useRef<AbortController | null>(null);
  activeCase.current = detail.case.id;
  const available = acquired(detail), source = available.find(e => e.id === sourceId), target = available.find(e => e.id === targetId), manifest = available.find(e => e.id === manifestId);
  const manifests = available.filter(e => e.original.byteLength <= 16384 && (/\.json$/i.test(e.originalFilename) || e.declaredMime === "application/json"));
  const current = selected?.event.caseId === detail.case.id && selected.event.id === selectedId ? selected : null;
  const sourceRef = source ? endpoint(source) : null, targetRef = target ? endpoint(target) : null;
  const observationSource = current?.declaration.source ?? sourceRef, observationTarget = current?.declaration.target ?? targetRef;
  const sourceReceipts = observationSource ? knownLineageReceipts(detail, observationSource) : [], targetReceipts = observationTarget ? knownLineageReceipts(detail, observationTarget) : [];
  const anchorIds = new Set(current ? [...knownLineageReceipts(detail, current.declaration.source), ...knownLineageReceipts(detail, current.declaration.target)].map(r => r.id) : []);
  const anchors = detail.receipts.filter(r => anchorIds.has(r.id));
  const anchor = anchors.find(r => r.id === anchorId) ?? anchors[0];
  let invalid = "";
  if (!source || !target || source.id === target.id) invalid = "Choose two distinct preserved acquisitions in this case.";
  else if (declared && (!name.trim() || name.length > 120 || tool.length > 200 || version.length > 100 || description.length > 1000)) invalid = "Supply a bounded operation name; keep tool, version and description within the displayed limits.";
  else if (note.length > 1500) invalid = "The analyst note exceeds 1500 characters.";
  else if (manifestId && (!declared || !manifest || !manifests.some(e => e.id === manifestId))) invalid = "A supplied JSON manifest requires a declared operation and an available acquired artifact no larger than 16 KiB.";
  const disabled = !!invalid || detail.case.status !== "open" || busy || pending;

  async function loadList() {
    listAbort.current?.abort(); const abort = new AbortController(); listAbort.current = abort;
    const caseId = detail.case.id; setLoading(true); setListError("");
    try { const data = await json<{ lineages: KnownLineageView[] }>(await fetch(`/api/forensics/cases/${caseId}/lineage`, { cache: "no-store", signal: abort.signal }));
      if (abort.signal.aborted || activeCase.current !== caseId) return;
      if (!Array.isArray(data.lineages) || data.lineages.length > 128 || new Set(data.lineages.map(v => v.event.id)).size !== data.lineages.length) throw new Error("The bounded declaration list is inconsistent.");
      setRecords(data.lineages.map(v => validateKnownLineageView(v, detail)));
    } catch (e) { if (!abort.signal.aborted && activeCase.current === caseId) setListError(e instanceof Error ? e.message : String(e)); }
    finally { if (!abort.signal.aborted && activeCase.current === caseId) setLoading(false); }
  }
  useEffect(() => {
    const initial = acquired(detail), first = initial.find(e => e.id === evidenceId) ?? initial[0];
    setSourceId(first?.id ?? ""); setTargetId(initial.find(e => e.id !== first?.id)?.id ?? ""); setManifestId(""); setDeclared(false); setName(""); setTool(""); setVersion(""); setDescription(""); setNote(""); setSupersedes(null);
    setRecords([]); setSelectedId(""); setSelected(null); setShown(12); setAnchorId(""); setIncludeOriginals(false); setError(""); setMessage("");
    void loadList(); return () => listAbort.current?.abort();
  }, [detail.case.id]);
  useEffect(() => {
    setSelected(null); setError(""); setVerifying(false); if (!selectedId) return; const abort = new AbortController(), caseId = detail.case.id;
    const metadata = records.find(r => r.event.id === selectedId); if (!metadata) return;
    setVerifying(true);
    fetch(`/api/forensics/cases/${caseId}/lineage?declarationId=${selectedId}`, { cache: "no-store", signal: abort.signal }).then(r => json<{ lineage: KnownLineageView }>(r)).then(data => {
      if (abort.signal.aborted || activeCase.current !== caseId) return;
      const view = validateKnownLineageView(data.lineage, detail, true);
      if (view.event.id !== selectedId || view.eventSha256 !== metadata.eventSha256 || !same(view.declaration, metadata.declaration)) throw new Error("The selected verified record differs from its retained declaration identity.");
      setSelected(view);
    }).catch(e => { if (!abort.signal.aborted && activeCase.current === caseId) setError(e instanceof Error ? e.message : String(e)); }).finally(() => { if (!abort.signal.aborted && activeCase.current === caseId) setVerifying(false); });
    return () => abort.abort();
  }, [detail.case.id, selectedId, records]);

  function clearCorrection() { setSupersedes(null); setNote(""); setMessage(""); }
  function correct() {
    if (!current || current.status !== "CURRENT" || detail.case.status !== "open" || verifying || busy || pending) return;
    const d = current.declaration; setSourceId(d.source.evidenceId); setTargetId(d.target.evidenceId); setDeclared(d.operation !== null); setName(d.operation?.name ?? ""); setTool(d.operation?.tool ?? ""); setVersion(d.operation?.toolVersion ?? ""); setDescription(d.operation?.description ?? ""); setManifestId(d.manifest?.endpoint.evidenceId ?? ""); setNote(d.note); setSupersedes(current.event.id); setMessage("Correction draft uses the same ordered acquisitions. Saving appends a new record; the previous declaration remains visible.");
  }
  async function saveDeclaration() {
    if (disabled || inFlight.current || !sourceRef || !targetRef) return;
    const caseId = detail.case.id;
    if (supersedes && (!current || current.event.id !== supersedes || !same(sourceRef, current.declaration.source) || !same(targetRef, current.declaration.target))) { setError("A correction must retain its selected declaration and exact ordered endpoints."); return; }
    const input: KnownLineageInput = { source: sourceRef, target: targetRef, operation: declared ? { name, tool: tool.trim() ? tool : null, toolVersion: version.trim() ? version : null, description } : null, manifest: manifest ? endpoint(manifest) : null, note, supersedes };
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try { const data = await json<{ lineage: KnownLineageView }>(await fetch(`/api/forensics/cases/${caseId}/lineage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
      if (activeCase.current !== caseId) return;
      validateKnownLineageView(data.lineage, detail); await refresh(); await loadList(); setSelectedId(data.lineage.event.id); setSupersedes(null); setMessage("Declaration appended. Its stated relationship remains separate from reverified stored-byte identity and UNKNOWN origin/execution claims.");
    } catch (e) { if (activeCase.current === caseId) setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; if (activeCase.current === caseId) setBusy(false); }
  }
  async function exportSelected() {
    if (!current || current.verification !== "SELECTED_ARTIFACTS_REVERIFIED" || !anchor || inFlight.current || busy || pending || verifying) return;
    inFlight.current = true; setBusy(true); setError("");
    try { await onExport(anchor, { includeOriginals, knownTransformationIds: [current.event.id] }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const selectedName = (ref: KnownLineageEndpoint) => detail.evidence.find(e => e.id === ref.evidenceId)?.originalFilename ?? ref.evidenceId;
  return <section className={styles.workbench} aria-label="Supplied transformation lineage workbench">
    <header className={styles.heading}><div><span>F13.1 · case-bound documentation</span><h2>Source / derivative declarations</h2><p>Record a supplied source → target relationship alongside preserved custody identities and existing observations.</p></div><button type="button" onClick={onAcquireManifest}>Acquire a supplied manifest in Evidence</button></header>
    <div className={styles.notice}><strong>Stored-byte identity and declared transformation are separate observations</strong><p>A supplied derivative remains an immutable acquired original in custody. Matching bytes or compatible measurements do not establish copying, shared origin, actual external execution or authenticity. A declaration grants no analyzer input or execution permission.</p></div>
    <section className={styles.form} aria-label="New or correcting lineage declaration"><h3>{supersedes ? "Append a corrected declaration" : "Declare two acquired endpoints"}</h3>
      <div className={styles.endpoints}>{[["Source", sourceId, setSourceId], ["Target", targetId, setTargetId]].map(([label, value, change], i) => <Fragment key={String(label)}>{i === 1 && <span className={styles.arrow} aria-hidden="true">→</span>}<label className={styles.endpoint}>{String(label)} acquisition<Select aria-label={`Lineage ${String(label).toLowerCase()} acquisition`} size="md" disabled={!!supersedes || busy || pending} value={String(value)} onChange={e => (change as (id: string) => void)(e.target.value)}><option value="">Choose preserved acquisition</option>{available.map(e => <option key={e.id} value={e.id}>{e.originalFilename} · {e.original.sha256.slice(0, 10)}</option>)}</Select><code>{detail.evidence.find(e => e.id === value)?.original.sha256 ?? "No acquired endpoint selected"}</code></label></Fragment>)}</div>
      <div className={styles.operation}><label className={styles.field}>Transformation information<Select aria-label="Lineage operation knowledge" value={declared ? "DECLARED" : "UNKNOWN"} onChange={e => { const known = e.target.value === "DECLARED"; setDeclared(known); if (!known) setManifestId(""); }}><option value="UNKNOWN">UNKNOWN · no transformation operation declared</option><option value="DECLARED">Declared operation · analyst or supplied documentation</option></Select></label><label className={`${styles.field} ${styles.wide}`}>Supplied acquired JSON manifest · optional<Select aria-label="Lineage acquired JSON manifest" disabled={!declared || busy || pending} value={manifestId} onChange={e => setManifestId(e.target.value)}><option value="">No supplied manifest</option>{manifests.map(e => <option key={e.id} value={e.id}>{e.originalFilename} · {e.original.byteLength} B · {e.original.sha256.slice(0, 10)}</option>)}</Select></label>
      {declared && <><label className={styles.field}>Declared operation name · 120 characters<input aria-label="Lineage declared operation name" value={name} maxLength={120} onChange={e => setName(e.target.value)} /></label><label className={styles.field}>Declared tool · optional<input aria-label="Lineage declared tool" value={tool} maxLength={200} onChange={e => setTool(e.target.value)} /></label><label className={styles.field}>Declared tool version · optional<input aria-label="Lineage declared tool version" value={version} maxLength={100} onChange={e => setVersion(e.target.value)} /></label><label className={`${styles.field} ${styles.wide}`}>Declared operation description · 1000 characters<textarea aria-label="Lineage declared description" value={description} maxLength={1000} onChange={e => setDescription(e.target.value)} /></label></>}
      <label className={`${styles.field} ${styles.wide}`}>Analyst note · 1500 characters<textarea aria-label="Lineage analyst note" value={note} maxLength={1500} onChange={e => setNote(e.target.value)} /></label></div>
      <p className={styles.note}>JSON is interpreted by the bounded server reader as inert documentation. Its schema, ordered SHA-256/length pins and operation must agree exactly. URLs, paths, recipes and tool names are not executed; manifest authorship remains unverified.</p>
      {supersedes && <p role="status" className={styles.note}>Supersedes declaration {supersedes}. Ordered endpoints are locked; the prior record will remain available.</p>}{invalid && <p className={styles.note}>{invalid}</p>}{detail.case.status !== "open" && <p className={styles.error}>This case is {detail.case.status}. Preserved declarations remain readable; appending is unavailable.</p>}
      <div className={styles.actions}><button type="button" className={styles.primary} disabled={disabled} onClick={saveDeclaration}>{busy ? "Saving explicit action…" : supersedes ? "Append corrected declaration" : "Append lineage declaration"}</button>{supersedes && <button type="button" disabled={busy || pending} onClick={clearCorrection}>Leave correction draft</button>}</div>
    </section>
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.status}>{message}</p>}
    <section className={styles.history} aria-label="Recorded lineage declarations"><div className={styles.heading}><div><h3>Recorded declarations · {records.length}</h3><p>Metadata list only. Selecting one record rechecks only its two endpoint artifacts and optional supplied manifest.</p></div><button type="button" disabled={loading || busy || pending} onClick={() => void loadList()}>Refresh lineage metadata</button></div>{listError && <p role="alert" className={styles.error}>{listError}</p>}{loading && <p role="status">Loading bounded declaration metadata…</p>}{!loading && !records.length && <p className={styles.note}>No supplied relationship recorded. The source acquisitions and existing receipts remain available.</p>}<div className={styles.records}>{records.slice(0, shown).map(r => <button type="button" className={styles.record} key={r.event.id} aria-label={`Select lineage declaration ${r.event.id}`} aria-pressed={r.event.id === selectedId} onClick={() => { setSelectedId(r.event.id); setAnchorId(""); }}><span>{selectedName(r.declaration.source)} → {selectedName(r.declaration.target)}</span><span className={styles.tags}><span className={styles.tag}>{r.status}</span><span className={styles.tag}>{r.declaration.support}</span><span className={styles.tag}>{r.declaration.byteIdentity}</span></span><small>{r.event.at} · declaration {r.event.id} · recorded metadata; select to reverify bytes</small></button>)}</div>{shown < records.length && <button type="button" onClick={() => setShown(v => Math.min(128, v + 24))}>Show more recorded declarations</button>}</section>
    {verifying && <p role="status">Reverifying only the selected declaration's retained acquisition bytes and supplied manifest…</p>}
    {current && <section className={styles.selected} aria-label="Selected verified lineage declaration"><h3>Selected declaration · {current.status}</h3><div className={styles.tags}><span className={styles.tag}>{current.verification}</span><span className={styles.tag}>{current.declaration.support}</span><span className={styles.tag}>{current.declaration.byteIdentity}</span></div><div className={styles.endpoints}><EndpointIdentity label="Source" identity={current.declaration.source} detail={detail} onSelectEvidence={onSelectEvidence} /><span className={styles.arrow} aria-hidden="true">→</span><EndpointIdentity label="Target" identity={current.declaration.target} detail={detail} onSelectEvidence={onSelectEvidence} /></div>
      <dl className={styles.facts}>{[["Declaration / event", current.event.id], ["Event SHA-256", current.eventSha256], ["Documentation support", current.declaration.support], ["Stored-byte relation", current.declaration.byteIdentity], ["Declared operation", current.declaration.operation?.name ?? "UNKNOWN"], ["Declared tool / version", current.declaration.operation ? `${current.declaration.operation.tool ?? "UNKNOWN"} / ${current.declaration.operation.toolVersion ?? "UNKNOWN"}` : "UNKNOWN"], ["Declared description", current.declaration.operation?.description ?? "UNKNOWN"], ["Analyst note", current.declaration.note], ["Shared origin", "UNKNOWN"], ["Actual external execution", "UNKNOWN"], ["Authenticity", "UNKNOWN"], ["Supersedes", current.declaration.supersedes ?? "None"], ["Superseded by", current.supersededBy.join(", ") || "None"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>
      {current.declaration.manifest && <Exact label="Supplied manifest identities and inert documentation" value={current.declaration.manifest} />}<Exact label="Exact retained declaration and append-only audit event" value={current} /><div className={styles.actions}><button type="button" disabled={current.status !== "CURRENT" || detail.case.status !== "open" || verifying || busy || pending} onClick={correct}>Correct selected declaration</button></div>
      <section className={styles.export} aria-label="Explicit lineage export selection"><h3>Export this declaration with an existing endpoint receipt</h3><p className={styles.note}>The selected declaration is additional case documentation. Receipt inputs, recorded outcomes and analyzer derivation ancestry remain unchanged. Omitted original bytes are explicitly unavailable to offline byte verification.</p><div className={styles.choices}><label className={styles.field}>Real endpoint receipt anchor<Select aria-label="Lineage export receipt anchor" value={anchor?.id ?? ""} onChange={e => setAnchorId(e.target.value)}><option value="">Choose existing endpoint receipt</option>{anchors.map(r => <option key={r.id} value={r.id}>{r.analyzer.id} · {r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label><label className={styles.check}><input aria-label="Include lineage original bytes in export" type="checkbox" checked={includeOriginals} onChange={e => setIncludeOriginals(e.target.checked)} /><span>Include preserved original bytes for endpoint and supplied-manifest verification</span></label></div>{!anchor && <p className={styles.note}>No existing endpoint receipt is available as an export anchor. Open an existing inspection workflow; this task will not admit one automatically.</p>}<button type="button" className={styles.primary} disabled={!anchor || verifying || busy || pending} onClick={exportSelected}>Export selected declaration and receipt</button></section>
    </section>}
    <section className={styles.observations} aria-label="Existing endpoint observations" data-context={current ? "selected-declaration" : "unsaved-draft"} data-source-evidence-id={observationSource?.evidenceId ?? ""} data-target-evidence-id={observationTarget?.evidenceId ?? ""}><h3>Existing image, video and audio observations</h3><p className={styles.note}>{current ? "Observation context: selected declared pair. The unsaved form draft remains separate." : "Observation context: unsaved draft pair."} These are independently recorded inspections of those exact acquisitions. The instrument readback owns native-domain compatibility and coverage. No observation here establishes the declared relationship or a common source.</p><div className={styles.pair}>{[["Source", observationSource, sourceReceipts], ["Target", observationTarget, targetReceipts]].map(([label, ref, receipts]) => <section key={String(label)} className={styles.receipt}><h4>{String(label)} recorded inspections · {ref ? selectedName(ref as KnownLineageEndpoint) : "No acquisition selected"}</h4>{(receipts as ForensicReceipt[]).length ? (receipts as ForensicReceipt[]).slice(0, 6).map(r => <article key={r.id} className={styles.observation}><strong>{r.analyzer.id} · {r.completion}</strong><small>Receipt {r.id}<br />SHA-256 {r.receiptSha256}</small><div className={styles.actions}><button type="button" onClick={() => onViewReceipt(r.id)}>Open {String(label).toLowerCase()} receipt {r.id.slice(0, 8)}</button><button type="button" onClick={() => onAnalyzeEvidence((ref as KnownLineageEndpoint).evidenceId, r.analyzer.id, r.id)}>Inspect recorded {String(label).toLowerCase()} {r.analyzer.id}</button></div>{r.findings.slice(0, 3).map((f, i) => <div key={`${f.id}:${i}`}><p>{f.kind} · {f.name}</p><pre>{typeof f.value === "string" ? f.value : JSON.stringify(f.value, null, 2)}</pre><Exact label={`Recorded scope and limitations · ${f.id}`} value={{ scope: f.scope, limitations: f.limitations }} /></div>)}<small>{r.findings.length} recorded findings · inspected coverage and UNKNOWN claims are retained in its exact receipt.</small></article>) : <p className={styles.note}>No inspection receipt is available for this acquisition. No measurement is invented.</p>}</section>)}</div>
      {observationSource && sourceReceipts.filter(r => r.completion === "complete").flatMap(a => { const b = targetReceipts.find(b => b.id !== a.id && b.completion === "complete" && same(b.analyzer, a.analyzer)); return b ? [<div className={styles.actions} key={`${a.id}:${b.id}`}><button type="button" onClick={() => onCompareReceipts(observationSource.evidenceId, a.id, b.id, a.analyzer.id)}>Open recorded {a.analyzer.id} comparison</button><span className={styles.note}>Same recorded analyzer revision; each instrument checks its measurement domain. No alignment or causal inference.</span></div>] : []; }).slice(0, 6)}
    </section>
  </section>;
}
