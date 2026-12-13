"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ForensicCase, ForensicReceipt } from "@/lib/forensics/contracts";
import type { ForensicCaseView, ForensicComparison } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { CaseReportCreated, CaseReportSelection } from "@/lib/forensics/case-report-types";
import type { CaseInvestigation, InvestigatorFinding, InvestigatorMutation, InvestigatorRecordView } from "@/lib/forensics/investigator-types";
import type { InvestigatorSourceRef } from "@/lib/forensics/investigator-types";
import { sameAnchorSource, sameInvestigatorSource, sameInvestigatorValue, type MediaAnchorFocus, type MediaAnchorSelection } from "./investigator-media-selection";
import type { CoverageFocus, CoverageTarget } from "@/lib/forensics/investigation-guide";
import { activeStatus, analystTools, recommendedToolId, type WorkspaceTab, type InspectorTab } from "./analyst-tools";
import { createdArtifactIdentity, type ArtifactCreation } from "@/lib/forensics/artifact-identity";
import type { ExecutionScopePresentation } from "@/lib/forensics/execution-scope";
import type { ResearchScenePresence } from "@/lib/forensics/research-scene-types";

/** Case refresh cadence: faster only while one of its attempts is still active. */
export const CASE_POLL_MS = Object.freeze({ active: 1500, idle: 5000 });

async function json<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${response.status}).`);
  return body as T;
}
const jsonHeaders = { "content-type": "application/json" };

/** Selection and pending intent outlive individual instrument surfaces. All
 * writes still cross existing HTTP owners; navigation has no execution path. */
/** `legoScene`: whether the retained LEGO scene is on this host, read by the page on the server (null: not read, so not offered). */
export function useAnalystWorkspace(legoScene: ResearchScenePresence | null = null) {
  const [cases, setCases] = useState<ForensicCase[]>([]), [caseId, setCaseId] = useState("");
  const [detail, setDetail] = useState<ForensicCaseView | null>(null), [analyzers, setAnalyzers] = useState<ForensicAnalyzerStatus[]>([]);
  const [loading, setLoading] = useState(true), [serviceReason, setServiceReason] = useState<string | null>(null);
  const [executionScope, setExecutionScope] = useState<ExecutionScopePresentation | null>(null);
  const [evidenceId, setEvidenceId] = useState("");
  const [toolSelections, setToolSelections] = useState<Record<string, string>>({});
  const [pinnedTool, setPinnedTool] = useState<{ id: string; kind: "compare" | "receipt" } | null>(null);
  const [tab, updateTab] = useState<WorkspaceTab>("overview"), [inspectorTab, setInspectorTab] = useState<InspectorTab>("guide");
  const [inspectorOpen, setInspectorOpen] = useState(true), [railOpen, setRailOpen] = useState(true);
  const [selectedReceipt, updateSelectedReceipt] = useState(""), [parameterDrafts, setParameterDrafts] = useState<Record<string, string>>({});
  const [includeOriginals, setIncludeOriginals] = useState(false), [comparison, setComparison] = useState<ForensicComparison | null>(null);
  const [compareA, setCompareA] = useState(""), [compareB, setCompareB] = useState("");
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  // The identity of the artifact this investigator has just created, from that creation's own sealed response.
  // Every explicit action and every case change clears it, so no earlier archive's SHA-256 can be shown as this one's.
  const [created, setCreated] = useState<ArtifactCreation | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [investigation,setInvestigation]=useState<CaseInvestigation|null>(null),[investigationError,setInvestigationError]=useState("");
  const [findingDraft,setFindingDraft]=useState<{selection:MediaAnchorSelection|null;source?:InvestigatorSourceRef;editing:InvestigatorRecordView<InvestigatorFinding>|null;cite?:{receiptId:string;findingIds:string[]}}|null>(null),[focusAnchor,setFocusAnchor]=useState<MediaAnchorFocus|null>(null);
  const [coverageFocus, setCoverageFocus] = useState<CoverageFocus | null>(null);
  const activeCase = useRef(""), activeEvidence = useRef("");
  const investigationVersion=useRef(0);
  const toolIntent = useRef<{ key: string; id: string } | null>(null), intent = useRef(false), requestVersion = useRef(0);
  const tools = useMemo(() => analystTools(analyzers, executionScope, legoScene), [analyzers, executionScope, legoScene?.available, legoScene?.reason]);
  const evidence = detail?.evidence.find(e => e.id === evidenceId);
  const selectionKey = `${caseId}:${evidenceId}`;
  const toolId = pinnedTool?.id ?? toolSelections[selectionKey] ?? recommendedToolId(evidence, tools, analyzers, detail);
  const tool = tools.find(t => t.id === toolId) ?? tools[0];
  const setSelectedReceipt = useCallback((id: string) => {
    updateSelectedReceipt(id);
    const key = `${activeCase.current}:${activeEvidence.current}`;
    const intended = toolIntent.current?.key === key ? toolIntent.current.id : toolId;
    if (id) setPinnedTool(old => old?.id === intended && old.kind === "receipt" ? old : { id: intended, kind: "receipt" });
  }, [toolId]);
  const parameterKey = `${caseId}:${tool?.id ?? toolId}`;
  const parameters = parameterDrafts[parameterKey] ?? JSON.stringify(analyzers.find(a => a.id === tool?.id)?.defaultParameters ?? {}, null, 2);
  const setParameters = (value: string) => setParameterDrafts(old => ({ ...old, [parameterKey]: value }));
  const evidenceReceipts = useMemo(() => {
    if (!detail) return [];
    return detail.receipts.filter(r => {
      if (r.analyzer.id === "capture-residual") {
        const spec = detail.experiments.find(s => s.id === r.experimentId && s.analyzer.id === "capture-residual");
        return !!evidence && spec?.caseId === detail.case.id && spec.inputs.some(i => i.evidenceId === evidence.id);
      }
      if (r.analyzer.id !== "visual-continuity") return r.inputs.some(i => i.id === evidence?.original.id);
      const spec = detail.experiments.find(s => s.id === r.experimentId && s.analyzer.id === "visual-continuity");
      return !!evidence && spec?.caseId === detail.case.id && !!spec.inputs.length && spec.inputs.every(i => i.evidenceId === evidence.id);
    }).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  }, [detail, evidence]);
  const toolReceipts = evidenceReceipts.filter(r => tool?.analyzerIds.includes(r.analyzer.id));
  const receipt = detail?.receipts.find(r => r.id === selectedReceipt) ?? toolReceipts[0] ?? null;
  // The instrument surface only ever presents a receipt its own analyzers produced;
  // the inspector may still show any explicitly opened receipt under its own label.
  const toolReceipt = receipt && toolReceipts.some(r => r.id === receipt.id) ? receipt : toolReceipts[0] ?? null;
  /** Derived-input receipts (geometry, spatial) consume no original directly; their
   * frozen specification still names the source evidence. */
  const receiptSources = (r: ForensicReceipt | null | undefined) => r ? detail?.experiments.find(s => s.id === r.experimentId && s.caseId === r.caseId)?.inputs.map(i => i.evidenceId) ?? [] : [];
  const receiptSourceId = (r: ForensicReceipt | null | undefined) => receiptSources(r)[0];
  const receiptMatchesEvidence = !receipt || !evidence || receipt.inputs.some(i => i.id === evidence.original.id) || receiptSources(receipt).includes(evidence.id);
  const activeAttempts = detail?.attempts.filter(a => activeStatus(a.status)) ?? [];
  /** Only while an attempt of this case is queued, running or stopping does the case refresh faster, so a seal or
   * a cancellation is shown promptly; an idle case keeps the ordinary cadence. */
  const watchingAttempts = activeAttempts.length > 0;

  const chooseCase = useCallback((id: string) => {
    if (activeCase.current === id) return;
    activeCase.current = id; activeEvidence.current = ""; toolIntent.current = null;
    setCaseId(id); setDetail(null); setEvidenceId(""); setSelectedReceipt(""); setPinnedTool(null);
    setCompareA(""); setCompareB(""); setComparison(null); setError(null); setMessage(null); setCreated(null);
    setInvestigation(null);setInvestigationError("");setFindingDraft(null);setFocusAnchor(null);setCoverageFocus(null);
    setRecent(old => [id, ...old.filter(x => x !== id)].slice(0, 12));
  }, []);
  const loadCases = useCallback(async () => {
    const data = await json<{ cases: ForensicCase[] }>(await fetch("/api/forensics/cases", { cache: "no-store" })); setCases(data.cases);
  }, []);
  const loadAnalyzers = useCallback(async () => {
    const data = await json<{ analyzers: ForensicAnalyzerStatus[]; service: { reason: string | null }; executionScope?: ExecutionScopePresentation }>(await fetch("/api/forensics/analyzers", { cache: "no-store" }));
    setAnalyzers(data.analyzers); setServiceReason(data.service.reason); setExecutionScope(data.executionScope ?? null);
  }, []);
  const loadInvestigation=useCallback(async(id:string,signal?:AbortSignal)=>{
    const version=++investigationVersion.current;
    const data=await json<{investigation:CaseInvestigation}>(await fetch(`/api/forensics/cases/${id}/investigation`,{cache:"no-store",signal})),v=data.investigation;
    if(!v||v.schema!=="forensic-case-investigation-view/v1"||v.caseId!==id||!Array.isArray(v.questions)||!Array.isArray(v.findings)||[...v.questions,...v.findings].some(r=>r.event.caseId!==id||r.record.entityId!==r.payload.record.entityId))throw Error("Investigation records differ from the selected case.");
    if(!signal?.aborted&&activeCase.current===id&&version===investigationVersion.current){setInvestigation(v);setInvestigationError("");}return v;
  },[]);
  const loadCase = useCallback(async (id: string, signal?: AbortSignal) => {
    const version = ++requestVersion.current;
    const data = await json<ForensicCaseView>(await fetch(`/api/forensics/cases/${id}`, { cache: "no-store", signal }));
    if (signal?.aborted || activeCase.current !== id || requestVersion.current !== version) return;
    setDetail(data); setEvidenceId(old => {
      const selected = data.evidence.some(e => e.id === old) ? old : data.evidence[0]?.id ?? "";
      activeEvidence.current = selected; return selected;
    });
    try{await loadInvestigation(id,signal);}catch(e){if(!signal?.aborted&&activeCase.current===id)setInvestigationError(e instanceof Error?e.message:String(e));}
  }, [loadInvestigation]);
  useEffect(() => {
    Promise.all([loadCases(), loadAnalyzers()]).catch(e => setError(String(e.message))).finally(() => setLoading(false));
    if (typeof window !== "undefined") {
      try { const saved: unknown = JSON.parse(window.localStorage.getItem("zb-forensics-recent-v1") ?? "[]"); if (Array.isArray(saved)) setRecent(saved.filter(x => typeof x === "string").slice(0, 12)); } catch { /* Browser preference only. */ }
      // Below 1560px the inspector overlays the evidence as a drawer, so it starts closed; the rail collapses to icons below 1100px.
      if (window.matchMedia?.("(max-width: 1560px)").matches) setInspectorOpen(false);
      if (window.matchMedia?.("(max-width: 1100px)").matches) setRailOpen(false);
    }
  }, [loadCases, loadAnalyzers]);
  useEffect(() => {
    if (typeof window !== "undefined" && recent.length) try { window.localStorage.setItem("zb-forensics-recent-v1", JSON.stringify(recent)); } catch { /* Storage restrictions do not block investigation. */ }
  }, [recent]);
  useEffect(() => {
    if (!caseId && cases.length) chooseCase([...cases].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0].id);
  }, [cases, caseId, chooseCase]);
  useEffect(() => {
    if (!caseId) return;
    const controller = new AbortController();
    const refresh = () => loadCase(caseId, controller.signal).catch(e => { if (!controller.signal.aborted) setError(String(e.message)); });
    void refresh(); const timer = setInterval(refresh, watchingAttempts ? CASE_POLL_MS.active : CASE_POLL_MS.idle);
    return () => { controller.abort(); clearInterval(timer); };
  }, [caseId, loadCase, watchingAttempts]);

  async function perform<T>(label: string, run: () => Promise<T>): Promise<T> {
    if (intent.current) throw new Error("An explicit action is already being submitted.");
    intent.current = true; setBusy(label); setError(null); setMessage(null); setCreated(null);
    try { return await run(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); throw e; }
    finally { intent.current = false; setBusy(null); }
  }
  const refresh = useCallback(() => activeCase.current ? loadCase(activeCase.current) : Promise.resolve(), [loadCase]);
  function setTab(next: WorkspaceTab) {
    const key = `${activeCase.current}:${activeEvidence.current}`;
    const intended = toolIntent.current?.key === key ? toolIntent.current.id : toolId;
    if (next === "compare" && pinnedTool?.kind !== "receipt") setPinnedTool({ id: intended, kind: "compare" });
    else if (tab === "compare" && next !== "compare" && pinnedTool?.kind === "compare") setPinnedTool(null);
    updateTab(next);
  }
  function chooseEvidence(id: string) {
    if (id === evidenceId) return;
    activeEvidence.current = id; toolIntent.current = null;
    setEvidenceId(id); setSelectedReceipt("");
    setFindingDraft(null);setFocusAnchor(null);setCoverageFocus(null);
    setPinnedTool(tab === "compare" ? { id: toolId, kind: "compare" } : null);
  }
  function chooseTool(id: string) {
    const key = `${activeCase.current}:${activeEvidence.current}`;
    toolIntent.current = { key, id };
    setToolSelections(old => ({ ...old, [key]: id }));
    if (id === toolId) return;
    setPinnedTool(null); setSelectedReceipt("");
  }
  /** Opening a receipt selects the instrument that produced it, so no surface can
   * label one analyzer's findings with another's. A derived analysis keeps its own
   * instrument while the inspector shows an exact parent its frozen spec names. */
  function openReceipt(id: string, centerReceiptId?: string) {
    const selected = detail?.receipts.find(r => r.id === id);
    const key = `${activeCase.current}:${activeEvidence.current}`;
    const intended = toolIntent.current?.key === key ? toolIntent.current.id : toolId;
    const owner = selected ? tools.find(t => t.analyzerIds.includes(selected.analyzer.id)) : undefined;
    const centreSpec = toolReceipt && toolReceipt.id !== id ? detail?.experiments.find(s => s.id === toolReceipt.experimentId && s.caseId === toolReceipt.caseId) : undefined;
    const parentOfCentre = !!centreSpec && JSON.stringify(centreSpec.parameters ?? {}).includes(JSON.stringify(id));
    let pinned = parentOfCentre ? intended : owner?.id ?? intended;
    setPinnedTool({ id: pinned, kind: "receipt" });
    // Opening the receipt is the analyst's current instrument intent for its source; a
    // workbench reporting the receipt it loaded must not re-pin an older explicit choice.
    const remember = () => { toolIntent.current = { key: `${activeCase.current}:${activeEvidence.current}`, id: pinned }; };
    if (centerReceiptId && tool?.id === "capture-residual") {
      const center = detail?.receipts.find(r => r.id === centerReceiptId && r.caseId === caseId && r.analyzer.id === "capture-residual");
      const spec = center && detail?.experiments.find(s => s.id === center.experimentId && s.caseId === caseId && s.analyzer.id === "capture-residual");
      const sources = spec?.parameters.sources;
      const parents = Array.isArray(sources) ? sources.flatMap(source => {
        if (!source || typeof source !== "object" || Array.isArray(source)) return [];
        const jpeg = source.jpeg, pixel = source.pixel;
        return [jpeg, pixel].flatMap(parent => parent && typeof parent === "object" && !Array.isArray(parent) && typeof parent.receiptId === "string" ? [parent.receiptId] : []);
      }) : [];
      if (selected?.caseId === caseId && parents.length === 4 && parents.includes(id) && spec?.inputs[0]) {
        pinned = intended; setPinnedTool({ id: pinned, kind: "receipt" });
        activeEvidence.current = spec.inputs[0].evidenceId;
        setEvidenceId(spec.inputs[0].evidenceId); remember(); updateSelectedReceipt(id); setInspectorTab("receipt"); setInspectorOpen(true); return;
      }
    }
    if (selected?.analyzer.id === "capture-residual") {
      const spec = detail?.experiments.find(s => s.id === selected.experimentId && s.caseId === caseId && s.analyzer.id === "capture-residual");
      const source = detail?.evidence.find(e => e.caseId === caseId && e.id === spec?.inputs[0]?.evidenceId);
      if (source) { activeEvidence.current = source.id; setEvidenceId(source.id); }
      remember(); updateSelectedReceipt(id); setInspectorTab("receipt"); setInspectorOpen(true); return;
    }
    const derivedSpec = selected?.analyzer.id === "visual-continuity" ? detail?.experiments.find(s => s.id === selected.experimentId && s.analyzer.id === "visual-continuity") : undefined;
    const source = detail?.evidence.find(e => derivedSpec ? derivedSpec.caseId === e.caseId && derivedSpec.inputs.length > 0 && derivedSpec.inputs.every(i => i.evidenceId === e.id) : selected?.inputs.some(i => i.id === e.original.id))
      ?? detail?.evidence.find(e => e.id === receiptSourceId(selected));
    if (source) { activeEvidence.current = source.id; setEvidenceId(source.id); }
    remember(); updateSelectedReceipt(id); setInspectorTab("receipt"); setInspectorOpen(true);
  }
  async function runInspection(analyzerId: string, values: Record<string, unknown>) {
    const id = caseId, source = evidenceId;
    await perform("Admitting inspection", async () => {
      if (!detail || detail.case.status !== "open" || !source) throw new Error("Choose evidence in an open case first.");
      const matching = new Set(detail.experiments.filter(s => s.analyzer.id === analyzerId && s.inputs.some(i => i.evidenceId === source)).map(s => s.id));
      if (detail.attempts.some(a => matching.has(a.experimentId) && activeStatus(a.status))) throw new Error("This inspection is already queued or running. Its durable attempt remains available in History.");
      await json(await fetch("/api/forensics/experiments", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ caseId: id, evidenceId: source, analyzerId, parameters: values, idempotencyKey: crypto.randomUUID() }) }));
      await loadCase(id); if (activeCase.current === id) setMessage("Inspection admitted. Its durable run is available in History and the run controls.");
    });
  }
  async function runStage(analyzerId: string, values: Record<string, unknown>, sourceReceiptIds: readonly string[]) {
    const id = caseId;
    await perform("Admitting analysis stage", async () => {
      if (!detail || detail.case.status !== "open") throw new Error("Choose an open case first.");
      if (detail.attempts.some(a => activeStatus(a.status) && detail.experiments.some(s => s.id === a.experimentId && s.analyzer.id === analyzerId))) throw new Error("This stage is already queued or running. Use its existing run controls.");
      await json(await fetch("/api/forensics/experiments", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ caseId: id, analyzerId, sourceReceiptIds, parameters: values, idempotencyKey: crypto.randomUUID() }) }));
      await loadCase(id); if (activeCase.current === id) setMessage("Analysis stage admitted. Inspect its sealed receipt in History before proceeding.");
    });
  }
  const createCase = (title: string) => perform("Creating case", async () => { const result = await json<{ case: ForensicCase }>(await fetch("/api/forensics/cases", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ title }) })); await loadCases(); chooseCase(result.case.id); setTab("evidence"); });
  const acquire = (file: File) => perform("Preserving original bytes", async () => {
    const id = caseId;
    // Transfer the original File unchanged. No object URL, decoder or preview.
    const result = await json<{ evidence?: { id: string } }>(await fetch(`/api/forensics/cases/${id}/evidence`, { method: "POST", headers: { "content-type": "application/octet-stream", "x-forensic-filename": encodeURIComponent(file.name), ...(file.type ? { "x-forensic-declared-mime": file.type } : {}) }, body: file }));
    await loadCase(id); if (activeCase.current === id) { if (result.evidence?.id) chooseEvidence(result.evidence.id); setMessage("Original bytes preserved. Select an analyzer when you are ready."); }
  });
  const cancel = (id: string) => perform("Requesting stop", async () => { await json(await fetch(`/api/forensics/attempts/${id}/cancel`, { method: "POST", headers: jsonHeaders, body: "{}" })); await refresh(); setMessage("Stop requested. Terminal status follows confirmed execution settlement."); });
  const exportReceipt = (selected: ForensicReceipt, selection?: { includeOriginals: boolean; knownTransformationIds: readonly string[] }) => perform("Creating verified export", async () => {
    const result = await json<{ exportId: string; record: { id: string; sha256: string; byteLength: number; includeOriginals: boolean; receiptId: string } }>(await fetch("/api/forensics/exports", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ receiptId: selected.id, includeOriginals: selection?.includeOriginals ?? includeOriginals, ...(selection ? { knownTransformationIds: selection.knownTransformationIds } : {}) }) }));
    // Only an archive whose identity is consistent is downloaded; an inconsistent response offers nothing.
    const creation = createdArtifactIdentity("receipt-export", result, { receiptId: selected.id });
    if (creation.status === "available") { const link = document.createElement("a"); link.href = creation.downloadUrl; link.download = `forensics-${creation.exportId}.tar`; link.click(); }
    await refresh(); setCreated(creation);
  });
  const createCaseReport = (selection: CaseReportSelection) => perform("Sealing selected case report", async () => {
    const id = caseId;
    if (!detail || selection.caseId !== id || detail.case.id !== id) throw new Error("Choose explicit records from the current case first.");
    const result = await json<CaseReportCreated>(await fetch(`/api/forensics/cases/${id}/reports`, { method: "POST", headers: jsonHeaders, body: JSON.stringify(selection) }));
    await loadCase(id);
    if (activeCase.current === id) setCreated(createdArtifactIdentity("case-report", result));
    return result;
  });
  // The investigator report is created by its own workbench; it announces the start and the sealed result here.
  // A result is shown only while its own case is still the selected one.
  const beginArtifactCreation = useCallback(() => { setCreated(null); setMessage(null); setError(null); }, []);
  const announceArtifact = useCallback((creation: ArtifactCreation, forCase: string) => {
    if (activeCase.current !== forCase) return;
    setCreated(creation); void loadCase(forCase).catch(() => undefined); // History and retained reports show it at once
  }, [loadCase]);
  const compare = () => perform("Comparing sealed receipts", async () => { setComparison(await json<ForensicComparison>(await fetch(`/api/forensics/compare?a=${compareA}&b=${compareB}`, { cache: "no-store" }))); });
  const appendNote = (note: string, supersedes: string) => perform("Appending analyst note", async () => { await json(await fetch(`/api/forensics/cases/${caseId}/notes`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ note, ...(supersedes ? { supersedes } : {}) }) })); await refresh(); });
  function beginFinding(selection:MediaAnchorSelection){if(!detail||!sameAnchorSource(detail,selection))return;setFindingDraft({selection,editing:null});}
  /** A source-level finding: no media location; its citations name receipts at their recorded scope. */
  function beginSourceFinding(){if(!detail||!evidence||detail.case.status!=="open")return;const source={evidenceId:evidence.id,artifact:evidence.original};if(!sameInvestigatorSource(detail,source))return;setFindingDraft({selection:null,source,editing:null});}
  /** A source-level finding that starts out citing one sealed receipt of the selected source at its recorded scope.
   * The analyst still writes the observation, chooses the relation and can remove the citation. */
  function beginReceiptFinding(receiptId:string,findingIds:readonly string[]){
    if(!detail||!evidence||detail.case.status!=="open")return;const r=detail.receipts.find(x=>x.id===receiptId&&x.caseId===detail.case.id&&x.inputs.some(i=>i.id===evidence.original.id));if(!r)return;
    const source={evidenceId:evidence.id,artifact:evidence.original};if(!sameInvestigatorSource(detail,source))return;
    setFindingDraft({selection:null,source,editing:null,cite:{receiptId:r.id,findingIds:findingIds.filter(id=>r.findings.some(f=>f.id===id))}});
  }
  /** Opens the existing navigation viewer at an exact recorded span. Navigation only: no request, no job. */
  function focusCoverage(target: CoverageTarget) {
    if (!detail || !detail.evidence.some(e => e.id === target.evidenceId) || !detail.receipts.some(r => r.id === target.navigationReceiptId && r.completion === "complete" && r.analyzer.id === `${target.kind}-navigation`)) return;
    const id = `${target.kind}-navigation`;
    if (target.evidenceId !== evidenceId) chooseEvidence(target.evidenceId);
    chooseTool(id); updateSelectedReceipt(target.navigationReceiptId); setPinnedTool({ id, kind: "receipt" });
    setCoverageFocus({ ...target, token: crypto.randomUUID() }); setTab("analyze");
  }
  function editFinding(row:InvestigatorRecordView<InvestigatorFinding>){if(!detail||row.event.caseId!==detail.case.id||!sameInvestigatorSource(detail,row.record.source))return;setFindingDraft({selection:row.record.anchor?{source:row.record.source,anchor:row.record.anchor}:null,editing:row});}
  function reopenFinding(row:InvestigatorRecordView<InvestigatorFinding>){
    if(!detail||row.event.caseId!==detail.case.id)return;const r=row.record;
    if(!sameInvestigatorSource(detail,r.source))return;
    const selectedCase=detail.case.id;void perform("Verifying saved media location",async()=>{
      const response=await json<{record:InvestigatorRecordView<InvestigatorFinding>}>(await fetch(`/api/forensics/cases/${selectedCase}/investigation?eventId=${row.event.id}&eventSha256=${row.eventSha256}`,{cache:"no-store"}));
      if(response.record?.event.caseId!==selectedCase||response.record.eventSha256!==row.eventSha256||!sameInvestigatorValue(response.record.event,row.event)||!sameInvestigatorValue(response.record.record,r))throw Error("Saved location differs from its exact immutable revision.");
      if(activeCase.current!==selectedCase)return;chooseEvidence(r.source.evidenceId);const id=r.anchor?.kind==="video-interval"?"video-navigation":r.anchor?.kind==="audio-interval"?"audio-navigation":"metadata";chooseTool(id);updateSelectedReceipt(r.anchor?.receipt.receiptId??"");setPinnedTool({id,kind:"receipt"});
      if(r.anchor)setFocusAnchor({token:crypto.randomUUID(),source:r.source,anchor:r.anchor});setTab("analyze");setMessage("Reopened the saved human annotation. Playback/display navigation creates no new inspection or measurement.");
    }).catch(()=>undefined);
  }
  const appendInvestigation=(mutation:InvestigatorMutation)=>perform("Saving investigator record",async()=>{
    const id=caseId;if(!detail||detail.case.id!==id)throw Error("Select the bound case first.");
    const result=await json<{record:InvestigatorRecordView;investigation:CaseInvestigation}>(await fetch(`/api/forensics/cases/${id}/investigation`,{method:"POST",headers:jsonHeaders,body:JSON.stringify(mutation)}));
    if(result.record?.event.caseId!==id||result.record.event.id!==mutation.requestId||!sameInvestigatorValue(result.record.record,mutation.record)||result.investigation?.caseId!==id)throw Error("Saved investigator response differs from the exact submitted record.");
    investigationVersion.current++;if(activeCase.current===id){setInvestigation(result.investigation);if(mutation.record.kind==="finding")setFindingDraft(null);setMessage("Investigator record appended. Human observation and interpretation remain separate from native measurements; no analyzer started.");}await loadCase(id);return result.record;
  });
  const recover = () => perform("Reconciling interrupted acquisitions", async () => { const result = await json<{ acquisitions: { id: string; state: string; error?: string }[] }>(await fetch("/api/forensics/recovery", { method: "POST", headers: jsonHeaders, body: "{}" })); await refresh(); setMessage(result.acquisitions.length ? result.acquisitions.map(a => `${a.id}: ${a.state}${a.error ? ` · ${a.error}` : ""}`).join("\n") : "No interrupted acquisitions need recovery."); });
  return { cases, caseId, detail, analyzers, loading, serviceReason, executionScope, tools, tool, toolId, evidenceId, evidence, evidenceReceipts, toolReceipts, receipt, toolReceipt, receiptMatchesEvidence, activeAttempts, tab, setTab, inspectorTab, setInspectorTab, inspectorOpen, setInspectorOpen, railOpen, setRailOpen, selectedReceipt, setSelectedReceipt, parameters, setParameters, includeOriginals, setIncludeOriginals, comparison, compareA, setCompareA, compareB, setCompareB, busy, error, setError, message, setMessage, created, dismissCreated: () => setCreated(null), beginArtifactCreation, announceArtifact, recent, chooseCase, chooseEvidence, chooseTool, openReceipt, refresh, loadAnalyzers, runInspection, runStage, createCase, acquire, cancel, exportReceipt, createCaseReport, compare, appendNote, recover,investigation,investigationError,findingDraft,closeFindingDraft:()=>setFindingDraft(null),focusAnchor,beginFinding,beginSourceFinding,beginReceiptFinding,editFinding,reopenFinding,appendInvestigation,coverageFocus,focusCoverage,clearCoverageFocus:()=>setCoverageFocus(null) };
}
export type AnalystWorkspace = ReturnType<typeof useAnalystWorkspace>;
