"use client";

import { useMemo, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { cameraFrustum, DEFAULT_GEOMETRY_ORBIT, geometryBounds, geometryCameraProjection, parseGeometryArtifact, parsePathAnalysisArtifact, parseCameraTrajectoryArtifact, projectGeometryPoint, type CameraTrajectoryArtifact, type GeometryArtifact, type GeometryFrame, type GeometryOrbit, type PathAnalysisArtifact, type Vec3 } from "@/lib/forensics/geometry-types";

const button = "focusable rounded border border-line bg-panel-2 px-2 py-1 text-xs disabled:opacity-40";
const select = "rounded border border-line bg-panel px-2 py-1 text-xs text-fg";
const format = (value: unknown) => typeof value === "number" ? Number(value.toPrecision(6)).toString() : value === null ? "unmeasured" : typeof value === "string" ? value : JSON.stringify(value);
const color = (error: number | null) => error === null ? "#8995ad" : error < 0.5 ? "#45d6aa" : error < 2 ? "#f4ce66" : "#fb7185";
const matchColor = { candidate: "#9aa8bb", accepted: "#60a5fa", inlier: "#34d399", rejected: "#fb7185" };

/** URLs come from the Cockpit receipt/lineage resolver, never the geometry JSON. */
export function geometryArtifactUrl(urls: Readonly<Record<string, string>>, sha256: string): string | null {
  const value = urls[sha256];
  if (!value || !value.startsWith("/api/forensics/artifacts/")) return null;
  const url = new URL(value, "http://forensic.invalid");
  if (!/^\/api\/forensics\/artifacts\/[a-f0-9-]{36}$/.test(url.pathname) || !/^[a-f0-9-]{36}$/.test(url.searchParams.get("caseId") ?? "")) return null;
  return value;
}
function sample<T>(values: readonly T[], limit: number): readonly T[] {
  if (values.length <= limit) return values;
  return Array.from({ length: limit }, (_, index) => values[Math.floor(index * values.length / limit)]);
}
function Detail({ title, value }: { title: string; value: unknown }) {
  return <details className="mt-2"><summary className="focusable cursor-pointer text-xs text-accent">{title}</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-bg p-2 text-meta">{JSON.stringify(value, null, 2)}</pre></details>;
}
function exactTime(frame: GeometryFrame, chronology: GeometryArtifact["chronology"]) {
  return chronology === "timed" ? `PTS ${frame.pts} × ${frame.timeBaseNumerator}/${frame.timeBaseDenominator} s` : `${chronology} image ${frame.ordering + 1}; capture time not established`;
}

export interface GeometryViewerProps {
  readonly geometry: GeometryArtifact;
  readonly geometrySha256: string;
  readonly pathAnalysis?: PathAnalysisArtifact | null;
  readonly trajectory?: CameraTrajectoryArtifact | null;
  readonly artifactUrls: Readonly<Record<string, string>>;
}

/** Read-only analysis view: no job admission, camera solving or invented poses. */
export function GeometryViewer({ geometry, geometrySha256, pathAnalysis, trajectory, artifactUrls }: GeometryViewerProps) {
  const parsed = useMemo(() => {
    try {
      const value = parseGeometryArtifact(geometry), path = pathAnalysis ? parsePathAnalysisArtifact(pathAnalysis) : null;
      if (!/^[a-f0-9]{64}$/.test(geometrySha256)) throw new Error("Geometry artifact SHA-256 is required.");
      if (path && path.sourceGeometrySha256 !== geometrySha256) throw new Error("Path analysis belongs to different geometry bytes.");
      const frameIds = new Set(value.frames.map(frame => frame.id));
      if (path && (path.chronology !== value.chronology || path.frameIds.some(id => !frameIds.has(id)))) throw new Error("Path analysis uses different source frames or chronology.");
      if (path && (path.frameIds.length !== value.frames.length || path.frameIds.some((id, index) => id !== value.frames[index].id))) throw new Error("Path analysis omits or reorders source frames.");
      if (path) for (const row of path.observed) {
        const frame = value.frames.find(frame => frame.id === row.frameId)!;
        if (JSON.stringify(row.center) !== JSON.stringify(frame.camera?.center ?? null) || JSON.stringify(row.worldToCameraR) !== JSON.stringify(frame.camera?.worldToCameraR ?? null) || row.pts !== frame.pts || row.timeBaseNumerator !== frame.timeBaseNumerator || row.timeBaseDenominator !== frame.timeBaseDenominator) throw new Error("Path observation differs from the bound source pose or timestamp.");
      }
      const cameraTrajectory = trajectory ? parseCameraTrajectoryArtifact(trajectory) : null;
      if (cameraTrajectory && (cameraTrajectory.sourceGeometrySha256 !== geometrySha256 || cameraTrajectory.chronology !== value.chronology || JSON.stringify(cameraTrajectory.frameIds) !== JSON.stringify(value.frames.map(frame => frame.id)))) throw new Error("Camera trajectory belongs to different geometry or frames.");
      return { value, path, cameraTrajectory, error: null };
    } catch (error) { return { value: null, path: null, cameraTrajectory: null, error: error instanceof Error ? error.message : String(error) }; }
  }, [geometry, geometrySha256, pathAnalysis, trajectory]);
  const [selectedIndex, setSelectedIndex] = useState(0), [pairIndex, setPairIndex] = useState(0);
  const [orbit, setOrbit] = useState<GeometryOrbit>(DEFAULT_GEOMETRY_ORBIT);
  const [pointsVisible, setPointsVisible] = useState(true), [camerasVisible, setCamerasVisible] = useState(true), [pathVisible, setPathVisible] = useState(true), [fitsVisible, setFitsVisible] = useState(true), [featuresVisible, setFeaturesVisible] = useState(false);
  const [errorColors, setErrorColors] = useState(true), [pointLimit, setPointLimit] = useState(2000), [featureId, setFeatureId] = useState("");
  const [matchState, setMatchState] = useState("all"), [fitCameras, setFitCameras] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null);
  if (!parsed.value) return <section aria-label="Geometry diagnostics" className="rounded border border-red-500/50 p-4"><p role="alert">Geometry cannot be displayed: {parsed.error}</p></section>;
  const data = parsed.value, path = parsed.path, frames = data.frames;
  const selected = frames[Math.min(selectedIndex, Math.max(0, frames.length - 1))];
  const centers = frames.flatMap(frame => frame.camera?.center ? [frame.camera.center] : []);
  const bounds = geometryBounds(fitCameras && centers.length ? centers : [...data.points.map(point => point.xyz), ...centers]);
  const project = (point: Vec3) => projectGeometryPoint(point, bounds.center, bounds.radius, orbit);
  const polyline = (points: readonly Vec3[]) => points.map(point => project(point).slice(0, 2).join(",")).join(" ");
  const changeOrbit = (yaw: number, pitch: number) => setOrbit(old => ({ ...old, yaw: old.yaw + yaw, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, old.pitch + pitch)) }));
  const pan = (x: number, y: number) => setOrbit(old => ({ ...old, pan: [old.pan[0] + x, old.pan[1] + y] }));
  const selectedFeature = selected?.features.find(feature => feature.id === featureId);
  const drawnPoints = sample(data.points, pointLimit).map(point => ({ point, screen: project(point.xyz) })).sort((a, b) => a.screen[2] - b.screen[2]);
  const pair = data.pairs[Math.min(pairIndex, Math.max(0, data.pairs.length - 1))];
  const pairA = pair ? frames.find(frame => frame.id === pair.frameA) : undefined, pairB = pair ? frames.find(frame => frame.id === pair.frameB) : undefined;
  const matched = pair?.matches.filter(match => matchState === "all" || match.state === matchState) ?? [];
  const drawnMatches = sample(matched, 400);
  const pairLayout = (frame: GeometryFrame, offset: number) => { const scale = Math.min(480 / frame.width, 400 / frame.height); return { x: offset + (480 - frame.width * scale) / 2, y: (400 - frame.height * scale) / 2, width: frame.width * scale, height: frame.height * scale, scale }; };
  const layoutA = pairA ? pairLayout(pairA, 0) : null, layoutB = pairB ? pairLayout(pairB, 520) : null;
  const pairFeaturesA = new Map(pairA?.features.map(feature => [feature.id, feature]) ?? []), pairFeaturesB = new Map(pairB?.features.map(feature => [feature.id, feature]) ?? []);
  const frameUrl = selected ? geometryArtifactUrl(artifactUrls, selected.displayProxySha256) : null;
  const svgLine = (a: Vec3, b: Vec3) => { const x = project(a), y = project(b); return { x1: x[0], y1: x[1], x2: y[0], y2: y[1] }; };
  return <section aria-label="Geometry diagnostics" className="space-y-4 rounded-lg border border-line bg-panel p-4">
    <header><h3 className="font-medium">Scene geometry and camera diagnostics</h3><p className="mt-1 text-xs text-muted">Relative coordinates · no metric scale. Camera axes: right, down, forward; poses map world to camera. Frustums show undistorted pinhole directions.</p></header>
    {!frames.length && <p role="status">No source frames are recorded in this geometry artifact.</p>}
    <div className="flex flex-wrap gap-2" aria-label="Geometry view controls">
      <button type="button" className={button} onClick={() => changeOrbit(-0.2, 0)}>Orbit left</button><button type="button" className={button} onClick={() => changeOrbit(0.2, 0)}>Orbit right</button>
      <button type="button" className={button} onClick={() => changeOrbit(0, 0.2)}>Orbit up</button><button type="button" className={button} onClick={() => changeOrbit(0, -0.2)}>Orbit down</button>
      <button type="button" className={button} onClick={() => pan(-24, 0)}>Pan left</button><button type="button" className={button} onClick={() => pan(24, 0)}>Pan right</button><button type="button" className={button} onClick={() => pan(0, -24)}>Pan up</button><button type="button" className={button} onClick={() => pan(0, 24)}>Pan down</button>
      <button type="button" className={button} onClick={() => setOrbit(old => ({ ...old, zoom: Math.min(30, old.zoom * 1.25) }))}>Zoom in</button><button type="button" className={button} onClick={() => setOrbit(old => ({ ...old, zoom: Math.max(0.05, old.zoom / 1.25) }))}>Zoom out</button>
      <button type="button" className={button} onClick={() => setOrbit(DEFAULT_GEOMETRY_ORBIT)}>Reset view</button>
      <label className="text-xs"><input type="checkbox" checked={fitCameras} onChange={event => setFitCameras(event.target.checked)} /> Fit cameras</label>
    </div>
    <div className="flex flex-wrap items-center gap-4 text-xs">
      {[["Sparse points", pointsVisible, setPointsVisible], ["Cameras", camerasVisible, setCamerasVisible], ["Observed path", pathVisible, setPathVisible], ["Line / arc fits", fitsVisible, setFitsVisible], ["Source features", featuresVisible, setFeaturesVisible], ["Reprojection colors", errorColors, setErrorColors]].map(([label, checked, setter]) => <label key={label as string}><input type="checkbox" checked={checked as boolean} onChange={event => (setter as (value: boolean) => void)(event.target.checked)} /> {label as string}</label>)}
      <label>Point display limit <Select size="xs" inline aria-label="Point display limit" className="max-w-full" value={pointLimit} onChange={event => setPointLimit(Number(event.target.value))}>{[500, 2000, 5000].map(n => <option key={n} value={n}>{n}</option>)}</Select></label>
    </div>
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="min-w-0">
        <svg aria-label="Sparse scene with recovered cameras" role="img" tabIndex={0} viewBox="0 0 720 420" className="w-full touch-none rounded border border-line bg-bg"
          onKeyDown={event => { const controls: Record<string, readonly [number, number]> = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }; const delta = controls[event.key]; if (delta) { event.preventDefault(); changeOrbit(...delta); } }}
          onPointerDown={event => { drag.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={event => { if (!drag.current) return; const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y; drag.current = { x: event.clientX, y: event.clientY }; if (event.shiftKey) pan(dx, dy); else changeOrbit(dx * 0.008, dy * 0.008); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
          <title>Orthographic three-dimensional diagnostic view. Drag to orbit; shift-drag to pan. Coordinates are relative.</title>
          <defs><marker id={`geometry-time-arrow-${geometrySha256.slice(0, 12)}`} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 Z" fill="#38bdf8" /></marker></defs>
          {[0, 1, 2].map(axis => { const endpoint = [...bounds.center] as number[]; endpoint[axis] += bounds.radius * 0.35; const location = project(endpoint as unknown as Vec3); return <g key={axis}><line {...svgLine(bounds.center, endpoint as unknown as Vec3)} stroke={["#fb7185", "#4ade80", "#60a5fa"][axis]} opacity={0.6} /><text x={location[0]} y={location[1]} fill={["#fb7185", "#4ade80", "#60a5fa"][axis]} fontSize="11">{["X", "Y", "Z"][axis]}</text></g>; })}
          {pointsVisible && drawnPoints.map(({ point, screen }) => <circle key={point.id} data-point-id={point.id} cx={screen[0]} cy={screen[1]} r={point.id === selectedFeature?.pointId ? 5 : 1.7} fill={point.id === selectedFeature?.pointId ? "#fff" : errorColors ? color(point.reprojectionErrorPx) : point.rgb ? `rgb(${point.rgb.join(",")})` : "#9aa8bb"}><title>{point.id} · residual {format(point.reprojectionErrorPx)} px · track {point.trackLength}{point.flags.length ? ` · ${point.flags.join(", ")}` : ""}</title></circle>)}
          {pathVisible && data.chronology !== "unordered" && frames.slice(1).map((frame, i) => { const a = frames[i].camera?.center, b = frame.camera?.center; return a && b ? <line key={`path-${frame.id}`} {...svgLine(a, b)} stroke="#38bdf8" strokeWidth="2" markerEnd={`url(#geometry-time-arrow-${geometrySha256.slice(0, 12)})`} /> : null; })}
          {fitsVisible && path?.models.line && <polyline data-fit="line" points={polyline(path.models.line.points)} fill="none" stroke="#fbbf24" strokeWidth="2" strokeDasharray="7 4" />}
          {fitsVisible && path?.models.arc && <polyline data-fit="arc" points={polyline(path.models.arc.points)} fill="none" stroke="#e879f9" strokeWidth="2" strokeDasharray="3 3" />}
          {camerasVisible && frames.map((frame, index) => {
            const camera = frame.camera; if (!camera?.center || !camera.worldToCameraT) return null;
            const position = project(camera.center), projection = geometryCameraProjection(camera);
            const corners = cameraFrustum(camera.worldToCameraR, camera.worldToCameraT, projection.focal, projection.principal, frame.width, frame.height, bounds.radius * 0.075);
            return <g key={frame.id} role="button" tabIndex={0} aria-label={`Select camera ${index + 1}: ${frame.id}`} onClick={() => setSelectedIndex(index)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedIndex(index); } }} stroke={frame.id === selected?.id ? "#fff" : "#22d3ee"} fill="none" strokeWidth={frame.id === selected?.id ? 2 : 1}>
              {corners.map((corner, cornerIndex) => <line key={cornerIndex} {...svgLine(camera.center!, corner)} />)}<polygon points={polyline(corners)} /><circle cx={position[0]} cy={position[1]} r="4" fill={frame.id === selected?.id ? "#fff" : "#22d3ee"} /><text x={position[0] + 6} y={position[1] - 5} fill="currentColor" stroke="none" fontSize="11">{index + 1}</text>
            </g>;
          })}
        </svg>
        <p className="mt-1 text-meta text-muted">Showing {pointsVisible ? drawnPoints.length : 0} / {data.points.length} retained points{data.points.length > pointLimit ? " · deterministic display sample; artifact retains every point" : ""}. {centers.length} retained candidate camera centers. {data.chronology === "unordered" ? "Unordered views: no time arrows or observed trajectory." : "Blue arrows follow recorded order; missing poses break the path."}</p>
        <p className="mt-1 text-meta text-muted">Reprojection colors: green &lt; 0.5 px, yellow &lt; 2 px, red ≥ 2 px, gray unmeasured. These are display bands, not acceptance thresholds. Fits: dashed yellow line, dotted purple arc.</p>
        {data.support.rotationOnly && <p className="mt-2 text-xs text-amber-200">Rotation-only support: camera centers are unobservable. No translational trajectory is invented.</p>}
        {(path || data.support.degeneracies.length > 0) && <div aria-label="Reconstruction support" className="mt-2 space-y-1 text-xs">
          {path && <p>Path inference: {path.classification.label} · {path.classification.status}</p>}
          {data.support.degeneracies.length > 0 && <>
            <p className="text-amber-200">Poses, points and fits are candidate model outputs under the recorded intrinsics.</p>
            <ul className="list-inside list-disc text-amber-200">{data.support.degeneracies.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
          </>}
        </div>}
        <Detail title="Coordinate and support record" value={{ coordinateSystem: data.coordinateSystem, support: data.support }} />
      </div>
      <div className="min-w-0 space-y-2">
        <label className="block text-xs">{data.chronology === "timed" ? "Frame timeline" : "Source view index"}<input aria-label="Geometry frame timeline" className="mt-2 w-full" type="range" min="0" max={Math.max(0, frames.length - 1)} step="1" value={Math.min(selectedIndex, Math.max(0, frames.length - 1))} disabled={!frames.length} onChange={event => { setSelectedIndex(Number(event.target.value)); setFeatureId(""); }} /></label>
        <label className="block text-xs">Source frame <Select size="xs" inline aria-label="Selected geometry frame" className="ml-2 max-w-full" value={selected?.id ?? ""} onChange={event => { setSelectedIndex(frames.findIndex(frame => frame.id === event.target.value)); setFeatureId(""); }}>{frames.map((frame, index) => <option value={frame.id} key={frame.id}>{index + 1} · {frame.state} · {frame.id}</option>)}</Select></label>
        {selected && <>
          <p className="text-xs" data-selected-frame={selected.id}>{selected.id} · {selected.state}<br />{exactTime(selected, data.chronology)} · stream {selected.streamIndex} · decoded ordinal {selected.decodedOrdinal}</p>
          {selected.reasons.map((reason, index) => <p key={index} className="text-xs text-amber-200">{reason}</p>)}
          {frameUrl ? <svg aria-label="Exact source frame display proxy" viewBox={`0 0 ${selected.width} ${selected.height}`} className="max-h-96 w-full rounded border border-line bg-bg">
            <image href={frameUrl} width={selected.width} height={selected.height}><title>Display proxy bound by SHA-256 {selected.displayProxySha256}</title></image>
            {featuresVisible && sample(selected.features, 1000).map(feature => <circle key={feature.id} cx={feature.xy[0]} cy={feature.xy[1]} r={Math.max(selected.width, selected.height) / 250} fill="none" stroke={feature.id === selectedFeature?.id ? "white" : color(feature.reprojectionErrorPx)} strokeWidth={Math.max(selected.width, selected.height) / 800}><title>{feature.id} · residual {format(feature.reprojectionErrorPx)} px · point {feature.pointId ?? "untriangulated"}</title></circle>)}
          </svg> : <p className="rounded border border-amber-500/40 p-3 text-xs">The exact display proxy is not in the supplied verified artifact links. No substitute image is shown.</p>}
          <p className="break-all text-meta text-muted">Display proxy SHA-256 {selected.displayProxySha256}<br />Native decode SHA-256 {selected.nativeSha256}</p>
          <p className="text-xs text-muted">{featuresVisible ? Math.min(1000, selected.features.length) : 0} / {selected.features.length} feature observations displayed{selected.features.length > 1000 ? " · deterministic display sample" : ""}. Native measurements remain bound to native bytes.</p>
          <label className="block text-xs">Inspect feature ID <input aria-label="Inspect feature ID" className={`${select} ml-2`} value={featureId} onChange={event => setFeatureId(event.target.value)} /></label>
          {featureId && <p className="text-xs">{selectedFeature ? `Feature ${selectedFeature.id} → point ${selectedFeature.pointId ?? "untriangulated"}; reprojection ${format(selectedFeature.reprojectionErrorPx)} px` : "No feature with this ID in this frame."}</p>}
          <Detail title="Exact source identity and conversion lineage" value={selected.sourceIdentity} /><Detail title="Selected pose and intrinsics" value={selected.camera} />
        </>}
      </div>
    </div>
    <div className="overflow-auto"><table className="w-full text-left text-xs"><caption className="pb-2 text-left font-medium">Every selected / rejected source view</caption><thead><tr><th>View</th><th>State</th><th>Time / order</th><th>Tracks</th><th>RMS px</th><th>Reasons</th></tr></thead><tbody>{frames.map((frame, index) => <tr key={frame.id} className="border-t border-line"><td><button type="button" className={button} onClick={() => setSelectedIndex(index)}>View {index + 1}</button></td><td>{frame.state}{frame.camera && !frame.camera.center ? " · rotation only" : ""}</td><td>{exactTime(frame, data.chronology)}</td><td>{format(frame.camera?.trackCount ?? null)}</td><td>{format(frame.camera?.reprojectionRmsPx ?? null)}</td><td>{frame.reasons.join("; ") || "—"}</td></tr>)}</tbody></table></div>
    <section aria-label="Feature correspondence inspection" className="rounded border border-line p-3">
      <h4 className="text-sm font-medium">Feature correspondences and competing pair models</h4>
      {!pair || !pairA || !pairB ? <p className="mt-2 text-xs text-muted">No pair correspondences were recorded.</p> : <>
        <div className="my-2 flex flex-wrap gap-3"><label className="text-xs">Frame pair <Select size="xs" inline aria-label="Geometry match pair" className="ml-2 max-w-full" value={pairIndex} onChange={event => setPairIndex(Number(event.target.value))}>{data.pairs.map((pair, index) => <option key={index} value={index}>{pair.frameA} → {pair.frameB}</option>)}</Select></label><label className="text-xs">Match state <Select size="xs" inline aria-label="Match state filter" className="ml-2" value={matchState} onChange={event => setMatchState(event.target.value)}>{["all", "candidate", "accepted", "inlier", "rejected"].map(state => <option key={state} value={state}>{state}</option>)}</Select></label></div>
        <p className="text-xs">Candidate {pair.counts.candidate} · accepted {pair.counts.accepted} · geometric inliers {pair.counts.inliers} · rejected {pair.counts.rejected}. Showing {drawnMatches.length} / {matched.length} retained matches in this filter{matched.length > 400 ? " (deterministic display sample)" : ""}.</p>
        <p className="my-1 text-meta text-muted">Gray candidate · blue accepted · green inlier · red rejected. Source pixels are uniformly scaled and letterboxed for this side-by-side display.</p>
        {geometryArtifactUrl(artifactUrls, pairA.displayProxySha256) && geometryArtifactUrl(artifactUrls, pairB.displayProxySha256) ? <svg aria-label="Matched source frame pixels" viewBox="0 0 1000 400" className="w-full rounded border border-line bg-bg">
          <image href={geometryArtifactUrl(artifactUrls, pairA.displayProxySha256)!} x={layoutA!.x} y={layoutA!.y} width={layoutA!.width} height={layoutA!.height} /><image href={geometryArtifactUrl(artifactUrls, pairB.displayProxySha256)!} x={layoutB!.x} y={layoutB!.y} width={layoutB!.width} height={layoutB!.height} />
          {drawnMatches.map((match, index) => { const a = pairFeaturesA.get(match.featureA)!, b = pairFeaturesB.get(match.featureB)!; return <line key={index} data-match-state={match.state} x1={layoutA!.x + a.xy[0] * layoutA!.scale} y1={layoutA!.y + a.xy[1] * layoutA!.scale} x2={layoutB!.x + b.xy[0] * layoutB!.scale} y2={layoutB!.y + b.xy[1] * layoutB!.scale} stroke={matchColor[match.state]} strokeWidth="0.8" opacity={0.6}><title>{match.featureA} → {match.featureB} · {match.state} · {format(match.residualPx)} px{match.reason ? ` · ${match.reason}` : ""}</title></line>; })}
        </svg> : <p className="mt-2 text-xs text-amber-200">One or both exact pair display proxies are unavailable.</p>}
        <Detail title="Pair model matrices, residual distributions and limits" value={pair.models} /><Detail title="Recorded matches and rejection reasons" value={pair.matches} />
      </>}
    </section>
    <section aria-label="Camera path analysis" className="rounded border border-line p-3"><h4 className="text-sm font-medium">Does the recovered translation support an arc?</h4>
      {path ? <><p className="mt-2 text-sm">{path.classification.label} · {path.classification.status}</p>{path.classification.reasons.map((reason, index) => <p className="mt-1 text-xs" key={index}>{reason}</p>)}<dl className="my-2 grid gap-2 text-xs sm:grid-cols-2">{Object.entries(path.metrics).map(([name, value]) => <div key={name} className="rounded bg-bg p-2"><dt className="text-muted">{name}</dt><dd className="break-all">{format(value)}</dd></div>)}</dl><Detail title="Line, plane and circular-arc model comparison" value={path.models} /><Detail title="Orientation change over time" value={path.rotations} /><Detail title="Declared thresholds, scale and sensitivity tests" value={{ thresholds: path.thresholds, scale: path.scale, sensitivity: path.sensitivity }} />{[...path.degeneracies, ...path.limitations].map((reason, index) => <p className="mt-1 text-xs text-amber-200" key={index}>{reason}</p>)}</> : <p className="mt-2 text-xs text-muted">No path-analysis artifact is selected. The displayed camera centers alone do not establish an arc.</p>}
    </section>
    {parsed.cameraTrajectory && <Detail title="First-class camera trajectory: exact poses, timestamps and gaps" value={parsed.cameraTrajectory} />}
    {[...data.diagnostics, ...data.limitations].map((reason, index) => <p className="text-xs text-amber-200" key={index}>{reason}</p>)}
    <p className="text-meta text-muted">Geometry SHA-256 {geometrySha256}. Coherent reconstruction is not evidence of authentic origin.</p>
  </section>;
}
