"use client";
import { useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { cameraFrustum, DEFAULT_GEOMETRY_ORBIT, geometryBounds, parseGeometryArtifact, parsePathAnalysisArtifact, parseCameraTrajectoryArtifact, projectGeometryPoint, type GeometryOrbit, type Vec3 } from "@/lib/forensics/geometry-types";
import { parseGaussianState, parseSpatialDataset, parseSpatialTraining, parseSpatialHistory, parseSpatialRender, parseSpatialEvaluation, parseSceneConsistency, spatialRecord, spatialArray, spatialNumber, spatialSha, spatialText, type SpatialDataset, type SpatialTraining, type GaussianState, type SpatialHistory, type SpatialRender, type SpatialEvaluation, type SceneConsistency } from "@/lib/forensics/spatial-types";
import { GeometryViewer, geometryArtifactUrl, type GeometryViewerProps } from "./geometry-viewer";

export interface GaussianPreview { readonly indices: readonly number[]; readonly positions: readonly Vec3[]; readonly scales: readonly Vec3[]; readonly rotations: readonly (readonly [number, number, number, number])[]; readonly colors: readonly Vec3[]; readonly opacities: readonly number[]; readonly totalCount: number; readonly stride: number; readonly label: string }
export interface SpatialView {
  readonly receiptId: string; readonly geometryView: GeometryViewerProps; readonly dataset: SpatialDataset; readonly training: SpatialTraining;
  readonly state: GaussianState | null; readonly history: SpatialHistory | null; readonly preview: GaussianPreview | null;
  readonly render: SpatialRender | null; readonly evaluation: SpatialEvaluation | null; readonly consistency: SceneConsistency | null;
  readonly sourceArtifactUrls: Readonly<Record<string, string>>; readonly synthesizedArtifactUrls: Readonly<Record<string, string>>;
}
function parsePreview(value: unknown, state: GaussianState | null): GaussianPreview | null {
  if (value === null) return null;
  const r = spatialRecord(value, ["schema", "label", "totalCount", "stride", "indices", "positions", "scales", "rotations", "opacities", "colors"]);
  if (!state || r.schema !== "forensic-gaussian-preview/v1" || r.totalCount !== state.count || r.stride !== Math.max(1, Math.ceil(state.count / 4096))) throw new Error("Gaussian preview is not bound to the selected state.");
  spatialText(r.label); const indices = spatialArray(r.indices, 4096); if (indices.length !== Math.ceil(state.count / (r.stride as number)) || indices.some((n, i) => n !== i * (r.stride as number))) throw new Error("Gaussian display sample differs from its declared stride.");
  for (const [key, width] of [["positions", 3], ["scales", 3], ["rotations", 4], ["colors", 3], ["opacities", 1]] as const) {
    const values = spatialArray(r[key], 4096); if (values.length !== indices.length) throw new Error("Gaussian preview columns have different lengths.");
    for (const row of values) { const entries = width === 1 ? [row] : spatialArray(row, width); if (entries.length !== width) throw new Error("Gaussian preview has invalid dimensions."); entries.forEach(v => spatialNumber(v, key === "colors" || key === "opacities" ? 0 : key === "scales" ? Number.MIN_VALUE : -1e15, key === "colors" || key === "opacities" ? 1 : 1e15)); }
  }
  return value as GaussianPreview;
}
export function parseSpatialView(value: unknown): SpatialView {
  const r = spatialRecord(value), g = spatialRecord(r.geometryView), dataset = parseSpatialDataset(r.dataset), state = r.state ? parseGaussianState(r.state) : null;
  spatialSha(g.geometrySha256); if (g.geometrySha256 !== dataset.sourceGeometrySha256) throw new Error("Displayed F4 geometry differs from frozen dataset.");
  const links = (value: unknown) => { const record = spatialRecord(value), out: Record<string, string> = {}; for (const [sha, url] of Object.entries(record)) { spatialSha(sha); if (typeof url !== "string" || !geometryArtifactUrl({ [sha]: url }, sha)) throw new Error("Artifact link is outside the case-scoped reader."); out[sha] = url; } return out; };
  return { receiptId: String(r.receiptId), geometryView: { geometry: parseGeometryArtifact(g.geometry), geometrySha256: g.geometrySha256, pathAnalysis: g.pathAnalysis ? parsePathAnalysisArtifact(g.pathAnalysis) : null, trajectory: g.trajectory ? parseCameraTrajectoryArtifact(g.trajectory) : null, artifactUrls: links(g.artifactUrls) }, dataset, training: parseSpatialTraining(r.training), state,
    history: r.history ? parseSpatialHistory(r.history) : null, preview: parsePreview(r.preview, state), render: r.render ? parseSpatialRender(r.render) : null, evaluation: r.evaluation ? parseSpatialEvaluation(r.evaluation) : null, consistency: r.consistency ? parseSceneConsistency(r.consistency) : null, sourceArtifactUrls: links(r.sourceArtifactUrls), synthesizedArtifactUrls: links(r.synthesizedArtifactUrls) };
}
const button = "focusable rounded border border-line bg-panel-2 px-2 py-1 text-xs";
const splitColor = { train: "#34d399", validation: "#fbbf24", "held-out": "#e879f9" };
const format = (n: number | null) => n === null ? "unavailable" : Number(n.toPrecision(6)).toString();
function Details({ title, value }: { title: string; value: unknown }) { return <details className="mt-2"><summary className="focusable cursor-pointer text-xs text-accent">{title}</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all bg-bg p-3 text-meta">{JSON.stringify(value, null, 2)}</pre></details>; }
function ImagePane({ title, hash, urls, missing }: { title: string; hash?: string; urls: Readonly<Record<string, string>>; missing: string }) {
  const url = hash ? geometryArtifactUrl(urls, hash) : null;
  return <figure className="min-w-0 rounded border border-line p-2"><figcaption className="mb-2 text-xs font-medium">{title}</figcaption>{url ? <><img alt={title} src={url} className="max-h-96 w-full object-contain" /><p className="mt-2 break-all text-meta text-muted">SHA-256 {hash}</p></> : <p className="p-4 text-xs text-muted">{missing}</p>}</figure>;
}
export function SpatialQualificationNotice() {
  return <aside aria-label="F5 research qualification status" className="rounded border border-amber-500/40 p-3 text-xs text-amber-200">
    <p className="font-medium">F5 EXPERIMENTAL / UNQUALIFIED</p>
    <p className="mt-1">GPU availability and completed execution do not establish scientific qualification. Reconstructed geometry, composited depth and residual anomalies are not validated physical truth or evidence of authenticity.</p>
  </aside>;
}
/** Pure read-only diagnostics. Orbit is an orthographic plot of candidate
 * parameters; only sealed gsplat rasterization is shown as a prediction. */
export function SpatialViewer({ view }: { view: SpatialView }) {
  const [frameId, setFrameId] = useState(view.render?.views[0]?.frameId ?? (view.render?.views[0]?.split === "counterfactual" ? "counterfactual" : view.dataset.frames[0]?.frameId ?? ""));
  const [orbit, setOrbit] = useState<GeometryOrbit>(DEFAULT_GEOMETRY_ORBIT), [ellipsoids, setEllipsoids] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null), preview = view.preview;
  const frames = view.dataset.frames, frame = frames.find(f => f.frameId === frameId), prediction = view.render?.views.find(v => v.frameId === frameId || frameId === "counterfactual" && v.frameId === null), evaluated = view.evaluation?.views.find(v => v.frameId === frameId);
  const bounds = geometryBounds([...(preview?.positions ?? []), ...frames.flatMap(f => f.camera.center ? [f.camera.center] : [])]), project = (point: Vec3) => projectGeometryPoint(point, bounds.center, bounds.radius, orbit);
  const line = (a: Vec3, b: Vec3) => { const x = project(a), y = project(b); return { x1: x[0], y1: x[1], x2: y[0], y2: y[1] }; };
  const turn = (x: number, y: number) => setOrbit(old => ({ ...old, yaw: old.yaw + x, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, old.pitch + y)) }));
  const gaussianAxes = (i: number) => {
    const [w, x, y, z] = preview!.rotations[i], m = [[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]];
    return [0,1,2].map(axis => { const delta = m.map(row => row[axis] * preview!.scales[i][axis]); return [preview!.positions[i].map((v,k) => v-delta[k]),preview!.positions[i].map((v,k) => v+delta[k])] as unknown as [Vec3, Vec3]; });
  };
  return <section aria-label="Spatial evidence diagnostics" className="space-y-4 rounded border border-line p-4">
    <SpatialQualificationNotice />
    <header><h3 className="font-medium">Frozen spatial evidence</h3><p className="mt-1 text-xs text-amber-200">Conditional appearance fit using fixed F4 cameras. Good fit does not establish correct depth, authentic origin, or absence of synthesis.</p></header>
    <p className="text-xs">Train {view.dataset.policy.trainFrameIds.length} · validation {view.dataset.policy.validationFrameIds.length} (report only) · held out {view.dataset.policy.heldOutFrameIds.length} · rejected {view.dataset.excluded.length}. Final checkpoint chosen before held-out evaluation.</p>
    <div className="grid gap-4 xl:grid-cols-2"><div className="min-w-0 space-y-2">
      <h4 className="text-sm">{view.state ? `Gaussian state · iteration ${view.state.iteration} · ${view.state.count} Gaussians` : "Frozen camera split · no Gaussian state yet"}</h4>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => turn(-0.2, 0)}>Orbit Gaussian left</button><button type="button" className={button} onClick={() => turn(0.2, 0)}>Orbit Gaussian right</button><button type="button" className={button} onClick={() => setOrbit(o => ({ ...o, zoom: Math.min(30, o.zoom * 1.25) }))}>Zoom Gaussian in</button><button type="button" className={button} onClick={() => setOrbit(o => ({ ...o, zoom: Math.max(0.05, o.zoom / 1.25) }))}>Zoom Gaussian out</button><button type="button" className={button} onClick={() => setOrbit(DEFAULT_GEOMETRY_ORBIT)}>Reset Gaussian view</button><label className="text-xs"><input type="checkbox" checked={ellipsoids} onChange={e => setEllipsoids(e.target.checked)} /> Gaussian scale axes</label></div>
      <svg aria-label="Gaussian parameters and frozen split cameras" viewBox="0 0 720 420" role="img" tabIndex={0} className="w-full touch-none rounded border border-line bg-bg"
        onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { if (!drag.current) return; const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y; drag.current = { x: e.clientX, y: e.clientY }; if (e.shiftKey) setOrbit(o => ({ ...o, pan: [o.pan[0] + dx, o.pan[1] + dy] })); else turn(dx * 0.008, dy * 0.008); }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onKeyDown={e => { const movement: Record<string, [number, number]> = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, 0.2], ArrowDown: [0, -0.2] }; if (movement[e.key]) { e.preventDefault(); turn(...movement[e.key]); } }}>
        <title>Orthographic parameter diagnostics, not a Gaussian rasterized image. Drag to orbit; shift-drag to pan.</title>
        {preview?.positions.map((position, i) => { const p = project(position), color = `rgb(${preview.colors[i].map(v => Math.round(v * 255)).join(",")})`; return <g key={preview.indices[i]} data-gaussian-index={preview.indices[i]}>{ellipsoids && gaussianAxes(i).map(([a,b], axis) => <line key={axis} {...line(a,b)} stroke={color} opacity="0.5" />)}<circle cx={p[0]} cy={p[1]} r="1.8" fill={color} opacity={Math.max(0.15, preview.opacities[i])}><title>Gaussian {preview.indices[i]} · opacity {format(preview.opacities[i])} · scale {preview.scales[i].map(format).join(", ")}</title></circle></g>; })}
        {frames.map((f, i) => { const c = f.camera, color = f.frameId === frameId ? "#fff" : splitColor[f.split]; if (!c.center || !c.worldToCameraT) return null; const p = project(c.center), corners = cameraFrustum(c.worldToCameraR, c.worldToCameraT, [c.params[0], c.params[1]], [c.params[2], c.params[3]], Number(f.sourceIdentity.width), Number(f.sourceIdentity.height), bounds.radius * 0.07); return <g key={f.frameId} role="button" tabIndex={0} aria-label={`Inspect ${f.split} camera ${i+1}`} onClick={() => setFrameId(f.frameId)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFrameId(f.frameId); } }} stroke={color} fill="none">{corners.map((corner,k) => <line key={k} {...line(c.center!,corner)} />)}<polygon points={corners.map(p => project(p).slice(0,2).join(",")).join(" ")} /><circle cx={p[0]} cy={p[1]} r="4" fill={color} /><text x={p[0]+5} y={p[1]-5} stroke="none" fill={color} fontSize="11">{i+1}</text></g>; })}
      </svg>
      <p className="text-meta text-muted">{preview ? `${preview.indices.length} / ${preview.totalCount} Gaussian parameters; deterministic stride ${preview.stride}. Full tensors remain in the sealed artifact.` : "No fitted scene is selected. Only the recorded cameras are shown."} Plot opacity and axes are diagnostic markers, not reference rasterization.</p>
      <p className="text-meta text-muted">Green train · yellow validation · purple held out. Relative coordinates; drag to orbit, shift-drag to pan, arrow keys to rotate.</p>
      {view.history && <><p className="text-xs">Recorded {view.history.iterations.length} optimizer steps · final loss {format(view.history.iterations.at(-1)?.loss ?? null)} (training appearance, not held-out quality)</p><Details title="Training loss, initialization, density and checkpoint history" value={view.history} /></>}
    </div><div className="min-w-0 space-y-2">
      <label className="block text-xs">Spatial source / rendered view<Select size="md" aria-label="Selected spatial view" value={frameId} onChange={e => setFrameId(e.target.value)}>{frames.map((f,i) => <option key={f.frameId} value={f.frameId}>{i+1} · {f.split} · {f.frameId}</option>)}{view.render?.views.some(v => v.frameId === null) && <option value="counterfactual">Counterfactual · SYNTHESIZED · no observed target</option>}</Select></label>
      {frame && <p className="break-all text-xs" data-spatial-frame={frame.frameId}>{frame.frameId} · {frame.split} · native SHA-256 {String(frame.sourceIdentity.nativeSha256)}<br />{view.geometryView.geometry.chronology === "timed" ? `PTS ${frame.sourceIdentity.pts} × ${frame.sourceIdentity.timeBaseNumerator}/${frame.sourceIdentity.timeBaseDenominator} s` : "Capture time not established for these photographs."}</p>}
      <div className="grid gap-2 sm:grid-cols-2"><ImagePane title="Observed source · exact display proxy" hash={frame?.sourceIdentity.displaySha256 as string | undefined} urls={view.sourceArtifactUrls} missing="No observed source exists for a counterfactual viewpoint." /><ImagePane title="SYNTHESIZED · sealed gsplat prediction" hash={prediction?.rgb.sha256} urls={view.synthesizedArtifactUrls} missing="This camera has no selected sealed prediction. Inspect a completed render receipt." /><ImagePane title="Residual · fixed red intensity 0–1" hash={evaluated?.residual.sha256} urls={view.synthesizedArtifactUrls} missing="No paired evaluation is selected; no residual is invented." /><ImagePane title="Evaluation mask · white included / black excluded" hash={evaluated?.mask.sha256} urls={view.synthesizedArtifactUrls} missing="No evaluated mask artifact is selected." /></div>
      {evaluated && <><p className="text-xs">Included pixels {evaluated.metrics.included.pixelCount} / {evaluated.width * evaluated.height} · PSNR {format(evaluated.metrics.included.psnrDb)}{evaluated.metrics.included.perfect ? " (exact match; +∞ represented without a JSON infinity)" : ""} dB · SSIM {format(evaluated.metrics.included.ssim)} · MAE {format(evaluated.metrics.included.mae)}</p><Details title="Per-view and every-region measurements" value={evaluated} /></>}
      <Details title="Selected fixed source camera or explicit counterfactual camera" value={prediction?.camera ?? frame?.camera ?? null} />
    </div></div>
    {view.consistency && <section aria-label="Separate scene support axes" className="rounded border border-line p-3">{(["appearance", "geometry", "cameras", "staticScene"] as const).map(key => <div key={key} className="mb-3 text-xs"><p className="font-medium">{key}: {view.consistency![key].status}</p>{view.consistency![key].reasons.map((reason,i) => <p key={i} className="mt-1 text-muted">{reason}</p>)}</div>)}<Details title="Persistent residual hypotheses, coverage and sensitivity" value={view.consistency.observations} /></section>}
    <Details title="Frozen split, excluded views, masks and F4 conditioning" value={view.dataset} />
    {view.state && <Details title="Normalized Gaussian tensor convention and artifact hashes" value={view.state} />}
    {[...view.dataset.limitations, ...(view.render?.limitations ?? []), ...(view.evaluation?.limitations ?? []), ...(view.consistency?.limitations ?? [])].map((limit,i) => <p key={i} className="text-xs text-amber-200">{limit}</p>)}
    <GeometryViewer {...view.geometryView} />
  </section>;
}
