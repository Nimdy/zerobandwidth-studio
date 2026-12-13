"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import { isGeometryAnalyzer, parseGeometryParameters, type GeometryAnalyzer } from "@/lib/forensics/geometry-parameters";
import { geometryRejectionNotice, parseGeometryArtifact, parsePathAnalysisArtifact, parseCameraTrajectoryArtifact } from "@/lib/forensics/geometry-types";
import type { IncrementalGeometryDigest } from "@/lib/forensics/incremental-geometry-types";
import { isReconstructionMethod, reconstructionWorkspaceRoute } from "@/lib/forensics/scene-source-types";
import Link from "next/link";
import { GeometryViewer, type GeometryViewerProps } from "./geometry-viewer";

const field = "w-full rounded border border-line bg-panel px-3 py-2 text-sm text-fg";
const button = "focusable rounded border border-line bg-panel-2 px-3 py-2 text-xs text-fg disabled:opacity-40";
const upstream: Record<GeometryAnalyzer, readonly string[]> = { "frame-selection": ["image-measurements", "photo-normalization"], "scene-geometry": ["frame-selection"], "arc-analysis": ["scene-geometry"], "scene-geometry-incremental": ["photo-normalization", "frame-selection"] };
const multiple = (stage: GeometryAnalyzer) => stage === "frame-selection" || stage === "scene-geometry-incremental";
async function response(response: Response) {
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `Request failed (${response.status}).`);
  return value;
}

export function GeometryWorkbench({ detail, analyzers, refresh, onRunStage, pending = false }: { detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; refresh: () => Promise<void>; onRunStage?: (analyzerId: string, parameters: Record<string, unknown>, sourceReceiptIds: readonly string[]) => Promise<void>; pending?: boolean }) {
  const [stage, setStage] = useState<GeometryAnalyzer>("frame-selection");
  const [sources, setSources] = useState<string[]>([]);
  const [parameters, setParameters] = useState(() => JSON.stringify(parseGeometryParameters("frame-selection", undefined), null, 2));
  const [receiptId, setReceiptId] = useState("");
  const [view, setView] = useState<GeometryViewerProps | null>(null);
  const [viewMeta, setViewMeta] = useState<{ method: string; notice: string | null; incremental: IncrementalGeometryDigest | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const analyzer = analyzers.find(a => a.id === stage);
  const stageExperiments = new Set((detail.experiments ?? []).filter(spec => spec.analyzer.id === stage).map(spec => spec.id));
  const active = (detail.attempts ?? []).some(attempt => stageExperiments.has(attempt.experimentId) && ["queued", "running"].includes(attempt.status));
  const disabled = busy || pending || active || !sources.length || !analyzer?.available || detail.case.status !== "open";
  const candidates = detail.receipts.filter(r => r.completion === "complete" && upstream[stage].includes(r.analyzer.id));
  const views = detail.receipts.filter(r => r.completion === "complete" && ["scene-geometry", "arc-analysis", "scene-geometry-incremental"].includes(r.analyzer.id));
  useEffect(() => { setSources([]); setReceiptId(""); setView(null); setViewMeta(null); setError(""); setMessage(""); }, [detail.case.id]);
  useEffect(() => {
    setView(null); setViewMeta(null); if (!receiptId || !views.some(r => r.id === receiptId)) return;
    const abort = new AbortController();
    // Fetch once; aborting a case switch must not display another case's data.
    fetch(`/api/forensics/geometry/${receiptId}`, { cache: "no-store", signal: abort.signal }).then(response).then(data => {
      if (abort.signal.aborted) return;
      const geometry = parseGeometryArtifact(data.geometry);
      // The notice is recomputed from the parsed view, so a missing server field cannot hide an all-rejected run.
      setViewMeta({ method: typeof data.method === "string" ? data.method : "scene-geometry", notice: geometryRejectionNotice(geometry), incremental: data.incremental ?? null });
      setView({ geometry, geometrySha256: data.geometrySha256,
        ...(data.pathAnalysis ? { pathAnalysis: parsePathAnalysisArtifact(data.pathAnalysis) } : {}),
        ...(data.trajectory ? { trajectory: parseCameraTrajectoryArtifact(data.trajectory) } : {}), artifactUrls: data.artifactUrls });
    }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); });
    return () => abort.abort();
  }, [receiptId, detail.case.id]);
  function chooseStage(value: string) {
    if (!isGeometryAnalyzer(value)) return;
    setStage(value); setSources([]); setParameters(JSON.stringify(parseGeometryParameters(value, undefined), null, 2)); setError(""); setMessage("");
  }
  async function run() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const policy = parseGeometryParameters(stage, JSON.parse(parameters));
      if (onRunStage) await onRunStage(stage, policy, [...sources]);
      else {
        await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, analyzerId: stage, sourceReceiptIds: sources, parameters: policy, idempotencyKey: crypto.randomUUID() }) }));
        await refresh();
      }
      setMessage("Experiment admitted. Its status and sealed receipt appear in run history.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section aria-label="Static camera and scene geometry" className="min-w-0 space-y-4 rounded-lg border border-line bg-panel p-4">
    <div><h2 className="font-medium">Static camera / scene geometry</h2><p className="mt-1 text-xs text-muted">Select native measurement receipts, reconstruct a static scene, then compare line and arc hypotheses. Coordinates have relative scale; unknown and unstable results remain visible.</p></div>
    <p className="text-xs text-amber-200">V1 inspects up to 16 supplied frames at 32–1024 pixels per axis. Source frames are never resized or silently replaced. Reconstruction is a model-dependent hypothesis, not proof of a real camera move.</p>
    <p className="text-xs text-muted">Photographs: run Normalize photograph on each acquired JPEG first (EXIF orientation applied, long side bounded, original kept). The incremental method then takes up to 64 normalized photographs or selected frames, keeps every reconstructed model apart and logs every registration attempt; it is a development method, separate from F4, and grants no F5 camera authority.</p>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}{message && <p role="status" className="text-sm text-accent">{message}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3"><label className="block text-xs text-muted">Stage<Select className="mt-1" size="md" value={stage} onChange={e => chooseStage(e.target.value)}>
        <option value="frame-selection">1 · Select frames</option><option value="scene-geometry">2 · Reconstruct geometry</option><option value="arc-analysis">3 · Analyze camera path</option><option value="scene-geometry-incremental">Incremental reconstruction · up to 64 photographs</option>
      </Select></label><p className="text-xs text-muted">{analyzer?.description}</p>
        <fieldset className="space-y-2 rounded border border-line p-3"><legend className="px-1 text-xs">Sealed {upstream[stage].join(" or ")} receipts</legend>
          {!candidates.length && <p className="text-xs text-muted">Run {upstream[stage].join(" or ")} first. For video, inspect explicit native frame ordinals. For photos, acquire and measure each source, then select receipts in the intended order.</p>}
          {candidates.map(r => <label key={r.id} className="flex items-start gap-2 text-xs"><input type="checkbox" checked={sources.includes(r.id)} onChange={e => setSources(previous => e.target.checked ? multiple(stage) ? [...previous, r.id] : [r.id] : previous.filter(id => id !== r.id))} />
            <span>{sources.includes(r.id) ? `${sources.indexOf(r.id) + 1}. ` : ""}{r.sealedAt} · {r.id}<span className="block text-muted">{detail.evidence.filter(e => r.inputs.some(i => i.id === e.original.id)).map(e => e.originalFilename).join(", ")}</span></span>
          </label>)}
        </fieldset>
        <p className="text-xs text-muted">Photo ordering follows selection order. Use sourceMode “ordered-images” or “unordered-images”; neither invents capture times. Masks name an exact receipt:frame ordinal, use normalized rectangles, and require a reason.</p>
      </div>
      <div><label className="block text-xs text-muted">Policy · frozen when admitted<textarea className={`${field} mt-1 font-mono text-xs`} rows={13} value={parameters} onChange={e => setParameters(e.target.value)} /></label>
        <p className="mt-2 text-xs text-muted">Assumed intrinsics are labeled. Provided calibration must be acquired evidence with schema camera-calibration/v1, PINHOLE parameters [fx, fy, cx, cy], dimensions, source and uncertaintyPixels.</p>
        <button type="button" className={`${button} mt-3 border-accent text-accent`} disabled={disabled} onClick={run}>{busy ? "Admitting…" : "Run geometry stage"}</button>
        {analyzer?.reason && <p className="mt-2 text-xs text-amber-200">{analyzer.reason}</p>}
      </div>
    </div>
    <label className="block text-xs text-muted">Diagnostic reconstruction<Select className="mt-1" size="md" value={receiptId} onChange={e => { setError(""); setReceiptId(e.target.value); }}><option value="">Select a sealed geometry or path receipt</option>{views.map(r => <option key={r.id} value={r.id}>{r.analyzer.id} · {r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label>
    {receiptId && !view && !error && <p role="status" className="text-xs text-muted">Verifying geometry and frame lineage…</p>}
    {view && viewMeta && <div className="space-y-2" data-geometry-method={viewMeta.method}>
      <p className="text-xs text-muted">Method · {viewMeta.method === "scene-geometry-incremental" ? "scene-geometry-incremental/v1 (COLMAP incremental mapping; primary model shown)" : viewMeta.method === "arc-analysis" ? "F4 arc analysis over reference geometry" : "F4 reference geometry"}</p>
      {isReconstructionMethod(viewMeta.method) && <Link href={reconstructionWorkspaceRoute(detail.case.id, receiptId)} className="inline-flex items-center gap-1 rounded border border-accent px-3 py-1.5 text-xs text-accent" data-open-workspace="true">Open in the 3D scene workspace: photographs on their cameras, look through, save views</Link>}
      {viewMeta.notice && <p role="alert" data-geometry-notice="no-registration" className="text-sm text-red-300">{viewMeta.notice}</p>}
      {viewMeta.incremental && <div className="space-y-1 rounded border border-line p-3 text-xs">
        <p>{viewMeta.incremental.line}</p>
        <ul className="space-y-0.5 text-muted">{viewMeta.incremental.models.map(m => <li key={m.index}>Model {m.index}{m.primary ? " · primary" : ""} · {m.status} · {m.registeredCount} frames · {m.pointCount} points{m.reprojectionRmsPx === null ? "" : ` · ${m.reprojectionRmsPx.toFixed(2)} px RMS`}{m.guardFlaggedFrameIds.length ? ` · guard flags ${m.guardFlaggedFrameIds.join(", ")}` : ""} · started at ≥{m.initialization.initMinNumInliers} inliers and ≥{m.initialization.initMinTriAngleDegrees}°{m.initialization.relaxed ? " (COLMAP's relaxed initialization)" : ""}</li>)}</ul>
        <p className="text-muted">Intrinsics: {viewMeta.incremental.intrinsicsMode} (a labelled claim, not a calibration). {viewMeta.incremental.mergeReason} {viewMeta.incremental.attemptCount} registration attempts are logged in the sealed record.</p>
        <ul className="space-y-0.5 text-muted">{viewMeta.incremental.frames.filter(f => f.outcome !== "registered-primary").map(f => <li key={f.id}>{f.id} · {f.outcome} · {f.reason}</li>)}</ul>
      </div>}
    </div>}
    {view && <GeometryViewer {...view} />}
  </section>;
}
