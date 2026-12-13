"use client";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import { isSpatialAnalyzer, parseSpatialParameters, spatialDefaultParameters, type SpatialAnalyzer } from "@/lib/forensics/spatial-parameters";
import { parseGeometryArtifact, type GeometryArtifact } from "@/lib/forensics/geometry-types";
import { parseSpatialDataset, spatialRecord, type SpatialDataset } from "@/lib/forensics/spatial-types";
import { SpatialQualificationNotice, SpatialViewer, parseSpatialView, type SpatialView } from "./spatial-viewer";

const button = "focusable rounded border border-line bg-panel-2 px-3 py-2 text-xs disabled:opacity-40";
const field = "w-full rounded border border-line bg-panel px-3 py-2 text-sm text-fg";
const stages: { id: SpatialAnalyzer; label: string; upstream: string }[] = [
  { id: "spatial-dataset", label: "1 · Freeze dataset and split", upstream: "scene-geometry" },
  { id: "gaussian-train", label: "2 · Fit Gaussian appearance", upstream: "spatial-dataset" },
  { id: "spatial-render", label: "3 · Render synthesized views", upstream: "gaussian-train" },
  { id: "spatial-evaluate", label: "4 · Measure observed-view residuals", upstream: "spatial-render" },
  { id: "scene-consistency", label: "5 · Inspect scene consistency", upstream: "spatial-evaluate" },
];
async function result(response: Response) { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`); return body; }
export function SpatialWorkbench({ detail, analyzers, refresh, onRunStage, pending = false }: { detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; refresh: () => Promise<void>; onRunStage?: (analyzerId: string, parameters: Record<string, unknown>, sourceReceiptIds: readonly string[]) => Promise<void>; pending?: boolean }) {
  const [stage, setStage] = useState<SpatialAnalyzer>("spatial-dataset"), [sources, setSources] = useState<string[]>([]), [parameters, setParameters] = useState(() => JSON.stringify(spatialDefaultParameters("spatial-dataset"), null, 2));
  const [sourceGeometry, setSourceGeometry] = useState<GeometryArtifact | null>(null), [sourceDataset, setSourceDataset] = useState<SpatialDataset | null>(null);
  const [receiptId, setReceiptId] = useState(""), [view, setView] = useState<SpatialView | null>(null), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const analyzer = analyzers.find(a => a.id === stage), upstream = stages.find(s => s.id === stage)!.upstream;
  const inFlight = useRef(false);
  const requiresResearchBinding = stage === "gaussian-train" || stage === "spatial-render";
  const stageExperiments = new Set((detail.experiments ?? []).filter(spec => spec.analyzer.id === stage).map(spec => spec.id));
  const active = (detail.attempts ?? []).some(attempt => stageExperiments.has(attempt.experimentId) && ["queued", "running"].includes(attempt.status));
  const disabled = requiresResearchBinding || busy || pending || active || !sources.length || !analyzer?.available || detail.case.status !== "open";
  const candidates = detail.receipts.filter(r => r.completion === "complete" && r.analyzer.id === upstream), views = detail.receipts.filter(r => r.completion === "complete" && isSpatialAnalyzer(r.analyzer.id));
  useEffect(() => { setSources([]); setReceiptId(""); setView(null); setSourceGeometry(null); setSourceDataset(null); setError(""); setMessage(""); }, [detail.case.id]);
  useEffect(() => {
    setView(null); if (!receiptId || !views.some(r => r.id === receiptId)) return;
    const abort = new AbortController();
    fetch(`/api/forensics/spatial/${receiptId}`, { cache: "no-store", signal: abort.signal }).then(result).then(data => { if (!abort.signal.aborted) setView(parseSpatialView(data)); }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); });
    return () => abort.abort();
  }, [receiptId, detail.case.id]);
  useEffect(() => {
    setSourceGeometry(null); setSourceDataset(null); if (sources.length !== 1 || !["spatial-dataset", "spatial-render"].includes(stage) || !candidates.some(r => r.id === sources[0])) return;
    const abort = new AbortController(), endpoint = stage === "spatial-dataset" ? "geometry" : "spatial";
    fetch(`/api/forensics/${endpoint}/${sources[0]}`, { cache: "no-store", signal: abort.signal }).then(result).then(data => {
      if (abort.signal.aborted) return; if (stage === "spatial-dataset") setSourceGeometry(parseGeometryArtifact(data.geometry)); else setSourceDataset(parseSpatialDataset(data.dataset));
    }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); });
    return () => abort.abort();
  }, [sources.join(","), stage, detail.case.id]);
  function chooseStage(value: string) { if (!isSpatialAnalyzer(value)) return; setStage(value); setSources([]); setParameters(JSON.stringify(spatialDefaultParameters(value), null, 2)); setError(""); setMessage(""); }
  function assignFrame(frameId: string, split: string) {
    try { const policy = JSON.parse(parameters); for (const name of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"]) { if (!Array.isArray(policy[name])) throw new Error("Restore the dataset draft before assigning views."); policy[name] = policy[name].filter((id: string) => id !== frameId); } const key = { train: "trainFrameIds", validation: "validationFrameIds", "held-out": "heldOutFrameIds" }[split]; if (key) policy[key].push(frameId); setParameters(JSON.stringify(policy, null, 2)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function chooseRenderFrame(frameId: string, checked: boolean) {
    try { const policy = JSON.parse(parameters); if (!Array.isArray(policy.frameIds)) throw new Error("Restore the render draft before choosing views."); policy.frameIds = checked ? [...policy.frameIds.filter((id: string) => id !== frameId), frameId] : policy.frameIds.filter((id: string) => id !== frameId); setParameters(JSON.stringify(policy, null, 2)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  let draft: Record<string, unknown> = {}; try { draft = spatialRecord(JSON.parse(parameters)); } catch { /* Invalid text stays visible for correction. */ }
  async function run() {
    if (requiresResearchBinding) {
      setError("Training and rendering require separately authorized research with a frozen qualification binding. This workbench does not supply that binding."); setMessage(""); return;
    }
    if (inFlight.current || disabled) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const policy = parseSpatialParameters(stage, JSON.parse(parameters));
      if (onRunStage) await onRunStage(stage, policy, [...sources]);
      else {
        await result(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, analyzerId: stage, sourceReceiptIds: sources, parameters: policy, idempotencyKey: crypto.randomUUID() }) }));
        await refresh();
      }
      setMessage("Spatial experiment admitted. Inspect its sealed receipt before choosing the next stage.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  return <section aria-label="Spatial reconstruction and consistency" className="min-w-0 space-y-4 rounded-lg border border-line bg-panel p-4">
    <SpatialQualificationNotice />
    <div><h2 className="font-medium">Spatial reconstruction / scene consistency</h2><p className="mt-1 text-xs text-amber-200">Appearance holdout with fixed F4 cameras. Those cameras may use every source view; this is not independent geometric validation or an authenticity test.</p></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}{message && <p role="status" className="text-sm text-accent">{message}</p>}
    <div className="grid gap-4 lg:grid-cols-2"><div className="space-y-3">
      <label className="block text-xs">Spatial stage<Select size="md" className="mt-1" value={stage} onChange={e => chooseStage(e.target.value)}>{stages.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></label>
      <p className="text-xs text-muted">{analyzer?.description}</p>
      <fieldset className="space-y-2 rounded border border-line p-3"><legend className="px-1 text-xs">Completed {upstream} receipts</legend>
        {!candidates.length && <p className="text-xs text-muted">Complete {upstream} first.</p>}
        {candidates.map(r => <label key={r.id} className="flex gap-2 text-xs"><input type="checkbox" checked={sources.includes(r.id)} onChange={e => { setSources(previous => e.target.checked ? stage === "scene-consistency" ? [...previous, r.id] : [r.id] : previous.filter(id => id !== r.id)); setError(""); }} /><span>{r.sealedAt} · {r.id}</span></label>)}
      </fieldset>
      {stage === "spatial-dataset" && sourceGeometry && <fieldset className="space-y-2"><legend className="text-xs font-medium">Assign every registered source view</legend>{sourceGeometry.frames.map(f => <label key={f.id} className="block text-xs"><span className="break-all">{f.id} · {f.state}</span>{f.state === "registered" ? <Select aria-label={`Split for ${f.id}`} size="xs" value={["trainFrameIds", "validationFrameIds", "heldOutFrameIds"].find(key => Array.isArray(draft[key]) && (draft[key] as string[]).includes(f.id)) ?? ""} onChange={e => assignFrame(f.id, ({ trainFrameIds: "train", validationFrameIds: "validation", heldOutFrameIds: "held-out" } as Record<string, string>)[e.target.value] ?? "")}><option value="">Unassigned</option><option value="trainFrameIds">Train</option><option value="validationFrameIds">Validation · report only</option><option value="heldOutFrameIds">Held out</option></Select> : <p className="text-amber-200">{f.reasons.join("; ")}</p>}</label>)}</fieldset>}
      {stage === "spatial-render" && sourceDataset && draft.mode !== "counterfactual" && <fieldset className="space-y-2"><legend className="text-xs font-medium">Frozen {String(draft.mode)} cameras · choose up to six</legend>{sourceDataset.frames.filter(f => f.split === draft.mode).map(f => <label key={f.frameId} className="flex gap-2 text-xs"><input type="checkbox" checked={Array.isArray(draft.frameIds) && draft.frameIds.includes(f.frameId)} onChange={e => chooseRenderFrame(f.frameId, e.target.checked)} /><span>{f.frameId}</span></label>)}</fieldset>}
    </div><div>
      <label className="block text-xs">Spatial policy · frozen before execution<textarea className={`${field} mt-1 font-mono text-xs`} rows={15} value={parameters} onChange={e => setParameters(e.target.value)} /></label>
      <p className="mt-2 text-xs text-muted">Train ≥3, held out 1–6, validation ≤6; every registered view is assigned exactly once. Validation is report-only. The final checkpoint is fixed before training. Masks exclude explicit normalized rectangles.</p>
      {stage === "spatial-render" && <p className="mt-2 text-xs text-amber-200">Every render is SYNTHESIZED. Counterfactual mode requires one explicit PINHOLE camera, dimensions and no frame IDs; it has no observed target to score.</p>}
      {requiresResearchBinding && <p className="mt-2 text-xs text-amber-200">Training and rendering require separately authorized research with a frozen qualification binding. This workbench does not supply that binding.</p>}
      <button type="button" className={`${button} mt-3 border-accent text-accent`} disabled={disabled} onClick={run}>{busy ? "Admitting…" : "Run spatial stage"}</button>
      {analyzer?.reason && <p className="mt-2 text-xs text-amber-200">{analyzer.reason}</p>}
    </div></div>
    <label className="block text-xs">Spatial evidence receipt<Select size="md" className="mt-1" value={receiptId} onChange={e => { setReceiptId(e.target.value); setError(""); }}><option value="">Select a sealed spatial result</option>{views.map(r => <option key={r.id} value={r.id}>{r.analyzer.id} · {r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label>
    {receiptId && !view && !error && <p role="status" className="text-xs text-muted">Verifying spatial lineage and artifact bytes…</p>}
    {view && <SpatialViewer key={receiptId} view={view} />}
  </section>;
}
