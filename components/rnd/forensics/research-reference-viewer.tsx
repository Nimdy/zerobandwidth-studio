"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ResearchCamera, ResearchCameraPose, ResearchImage, ResearchNavigation, ResearchRenderRequest, ResearchRenderState, ResearchScene } from "@/lib/forensics/research-scene-types";
import { boundedResearchNavigation, DEFAULT_RESEARCH_NAVIGATION, projectResearchPoint, researchCameraCenter, researchCameraFrustum, researchNavigationCamera, ResearchRenderCoordinator, type ResearchVec3 } from "@/lib/forensics/research-scene-navigation";
import { SpatialQualificationNotice } from "./spatial-viewer";

const endpoint = "/api/forensics/research-scenes/lego-30k";
const button = "focusable rounded border border-line bg-panel-2 px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40";
const splitColor = { train: "#34d399", validation: "#fbbf24", test: "#e879f9" };
async function json<T>(response: Response): Promise<T> {
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : `Research request failed (${response.status}).`);
  return value as T;
}
function imageUrl(image: ResearchImage | undefined): string | null {
  return image && /^[a-f0-9]{64}$/.test(image.sha256) && image.url.startsWith(`${endpoint}/`) && !/[\\\u0000-\u0020]/.test(image.url) ? image.url : null;
}
function Details({ title, value }: { title: string; value: unknown }) {
  return <details><summary className="focusable cursor-pointer text-xs text-accent">{title}</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-bg p-3 text-meta">{JSON.stringify(value, null, 2)}</pre></details>;
}
function EvidenceImage({ title, image, note }: { title: string; image?: ResearchImage; note: string }) {
  const url = imageUrl(image);
  return <figure className="min-w-0 rounded border border-line p-3"><figcaption className="mb-2 text-xs font-medium">{title}</figcaption>
    {url ? <><a className="focusable block" href={url} target="_blank" rel="noreferrer"><img src={url} alt={title} className="max-h-80 w-full object-contain" style={{ background: "#fff" }} loading="lazy" /></a><p className="mt-2 break-all font-mono text-meta text-muted">SHA-256 {image!.sha256}</p></> : <p className="py-6 text-xs text-muted">No retained artifact for this source camera. UNKNOWN; no replacement was synthesized.</p>}
    <p className="mt-2 text-xs text-muted">{note}</p>
  </figure>;
}

function CameraFrustums({ cameras, selectedId, displayCamera, onSelect }: { cameras: ResearchCamera[]; selectedId: string; displayCamera: ResearchCameraPose; onSelect: (id: string) => void }) {
  const line = (a: ResearchVec3, b: ResearchVec3) => {
    const p = projectResearchPoint(a, displayCamera), q = projectResearchPoint(b, displayCamera);
    return p && q ? { x1: p[0], y1: p[1], x2: q[0], y2: q[1] } : null;
  };
  return <svg aria-label="Source-camera positions and frustums" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${displayCamera.width} ${displayCamera.height}`}>
    <title>Supplied source-camera frustums; overlay geometry, not Gaussian radiance markers.</title>
    {cameras.map(camera => {
      const center = researchCameraCenter(camera), position = projectResearchPoint(center, displayCamera), corners = researchCameraFrustum(camera), color = camera.id === selectedId ? "#fff" : splitColor[camera.split];
      const segments = corners.flatMap((corner, i) => [[center, corner], [corner, corners[(i + 1) % 4]]] as [ResearchVec3, ResearchVec3][]);
      return <g key={camera.id} stroke={color} strokeWidth={camera.id === selectedId ? 1.2 : 0.6} opacity={camera.id === selectedId ? 1 : 0.5}>
        {segments.map(([a, b], i) => { const coordinates = line(a, b); return coordinates && <line key={i} {...coordinates} />; })}
        {position && <circle className="pointer-events-auto cursor-pointer" role="button" tabIndex={0} aria-label={`Select ${camera.split} source camera ${camera.label}`} cx={position[0]} cy={position[1]} r={camera.id === selectedId ? 3 : 2} fill={color} onPointerDown={event => event.stopPropagation()} onClick={() => onSelect(camera.id)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(camera.id); } }}><title>{camera.split} · {camera.id}</title></circle>}
      </g>;
    })}
  </svg>;
}

export function GovernedResearchReferenceViewer({ scene }: { scene: ResearchScene }) {
  const initial = scene.cameras.find(camera => camera.id === "train:r_0") ?? scene.cameras[0];
  const [cameraId, setCameraId] = useState(initial.id), [navigation, setNavigation] = useState<ResearchNavigation>({ ...DEFAULT_RESEARCH_NAVIGATION });
  const [active, setActive] = useState(false), [rendering, setRendering] = useState(false), [frustums, setFrustums] = useState(true);
  const [image, setImage] = useState<ResearchRenderState | null>(null), [imageRequest, setImageRequest] = useState<ResearchRenderRequest | null>(null), [error, setError] = useState(""), [status, setStatus] = useState("");
  const [sessionId] = useState(() => crypto.randomUUID());
  const mounted = useRef(true), dragging = useRef<{ x: number; y: number } | null>(null), currentJob = useRef<string | null>(null), activeRequestId = useRef<string | null>(null), stopRequested = useRef(false);
  const coordinator = useRef<ResearchRenderCoordinator<ResearchRenderRequest, ResearchRenderState> | null>(null);
  const camera = scene.cameras.find(candidate => candidate.id === cameraId) ?? initial;
  const { limits, center } = scene.navigation;
  const requestedCamera = researchNavigationCamera(camera, navigation, center, limits.width, limits.height);
  const displayedCamera = image?.camera ?? requestedCamera;
  const showingCurrent = imageRequest?.sourceCameraId === cameraId && JSON.stringify(imageRequest.navigation) === JSON.stringify(navigation);
  const jobUrl = (id: string) => `${endpoint}/render/${encodeURIComponent(id)}?sessionId=${encodeURIComponent(sessionId)}`;

  async function cancelJob(id = currentJob.current) {
    if (!id) return;
    try { await json<ResearchRenderState>(await fetch(jobUrl(id), { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId }) })); }
    catch (failure) { if (mounted.current) setError(`Cancellation was not confirmed: ${failure instanceof Error ? failure.message : String(failure)}. The server retains responsibility for settlement.`); }
  }
  async function checkSettlement() {
    const id = currentJob.current;
    if (!id) return;
    try {
      const job = await json<ResearchRenderState>(await fetch(jobUrl(id), { cache: "no-store" }));
      if (job.status === "pending") setStatus("The previous render is still settling; navigation remains paused.");
      else if (currentJob.current === id) { currentJob.current = null; setRendering(false); setStatus(`Previous render ${job.status}; no new job was submitted.`); }
    } catch (failure) { setError(`Render settlement remains UNKNOWN: ${failure instanceof Error ? failure.message : String(failure)}`); }
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stopRequested.current = true; coordinator.current?.dispose(); void cancelJob(); };
  }, []);
  useEffect(() => {
    if (!active || !scene.navigation.enabled) return;
    const queue = new ResearchRenderCoordinator<ResearchRenderRequest, ResearchRenderState>(async request => {
      activeRequestId.current = request.requestId;
      if (mounted.current) { setRendering(true); setStatus("Requesting one governed Gaussian render…"); }
      let job: ResearchRenderState | null = null;
      let admittedJobId: string | null = null;
      let settled = false;
      try {
        job = await json<ResearchRenderState>(await fetch(`${endpoint}/render`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }));
        if (job.jobId !== request.requestId || job.requestId !== request.requestId) throw new Error("Navigation response is not bound to this request.");
        admittedJobId = job.jobId; currentJob.current = admittedJobId;
        // Stop can occur while the POST is in flight, before a job ID exists.
        if (stopRequested.current || !mounted.current) await cancelJob(admittedJobId);
        // Polling only observes this one admitted job. It cannot enqueue work.
        for (let poll = 0; job.status === "pending" && poll < 660; poll++) {
          await new Promise(resolve => setTimeout(resolve, 500));
          job = await json<ResearchRenderState>(await fetch(jobUrl(request.requestId), { cache: "no-store" }));
          if (job.jobId !== admittedJobId || job.requestId !== request.requestId) throw new Error("Polled render identity differs from the submitted request.");
        }
        if (job.status === "pending") { await cancelJob(admittedJobId); throw new Error("Navigation observation deadline exceeded. Cancellation requested; wait for server settlement before another session."); }
        settled = true;
        if (job.status !== "complete") throw new Error(job.error ?? `Navigation render ${job.status}.`);
        if (job.role !== "SYNTHESIZED_VIEW" || !imageUrl(job.image) || !job.camera || job.renderer?.sourceSha256 !== scene.renderer.sourceSha256 || job.renderer.shDegree !== 3) throw new Error("Rendered image lacks the bound SH3 renderer, camera or synthesized-view role.");
        return job;
      } catch (failure) { if (admittedJobId && !settled) await cancelJob(admittedJobId); throw failure; }
      finally {
        // A manual settlement read can permit a new job before this old polling
        // promise returns. An old closure may settle only its own UI ownership.
        if (settled && currentJob.current === admittedJobId) currentJob.current = null;
        if (activeRequestId.current === request.requestId && !currentJob.current) { activeRequestId.current = null; if (mounted.current) setRendering(false); }
      }
    }, (result, request) => { setImage(result); setImageRequest(request); setError(""); setStatus("NEW SYNTHESIZED VIEW · full-SH3 Gaussian radiance render complete."); }, failure => {
      setActive(false); setStatus("Navigation stopped after a render/admission failure."); setError(failure instanceof Error ? failure.message : String(failure));
    }, limits.debounceMs);
    coordinator.current = queue;
    return () => { queue.dispose(); if (coordinator.current === queue) coordinator.current = null; };
  }, [active, scene, sessionId]);
  useEffect(() => {
    if (active && scene.navigation.enabled) coordinator.current?.request({ sessionId, requestId: crypto.randomUUID(), sourceCameraId: camera.id, navigation: { ...navigation }, width: limits.width, height: limits.height });
  }, [active, camera.id, navigation, limits.width, limits.height, scene.navigation.enabled, sessionId]);

  function change(partial: Partial<ResearchNavigation>) { setNavigation(old => boundedResearchNavigation({ ...old, ...partial }, limits)); }
  function move(yaw: number, pitch: number) { setNavigation(old => boundedResearchNavigation({ ...old, yaw: old.yaw + yaw, pitch: old.pitch + pitch }, limits)); }
  function select(id: string) { setCameraId(id); setNavigation({ ...DEFAULT_RESEARCH_NAVIGATION }); setError(""); }
  function stop() { stopRequested.current = true; setActive(false); coordinator.current?.dispose(); setStatus("Stopping navigation; no further camera requests will be submitted."); void cancelJob(); }
  const controlsDisabled = !scene.navigation.enabled;

  return <section aria-label="LEGO 30K research scene viewer" className="space-y-4">
    <SpatialQualificationNotice />
    <p className="text-xs">{scene.label} · {scene.checkpoint.count.toLocaleString()} Gaussians · full SH{scene.checkpoint.shDegree} · step {scene.checkpoint.step.toLocaleString()} · uncertainty UNKNOWN</p>
    {!scene.navigation.enabled && <p role="status" className="rounded border border-amber-500/40 p-3 text-xs text-amber-200">Gaussian navigation requires controlled activation. {scene.navigation.reason ?? "Research rendering is disabled by default."} Retained images below are historical comparisons.</p>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(280px,1fr)]">
      <div className="min-w-0 space-y-3">
        <h3 className="text-sm font-medium">RESEARCH_RECONSTRUCTION · Gaussian radiance navigation</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${button} border-accent text-accent`} disabled={controlsDisabled || (!active && rendering)} onClick={() => { if (active) stop(); else { stopRequested.current = false; setError(""); setActive(true); } }}>{active ? "Stop navigation" : rendering ? "Waiting for render settlement…" : "Render navigation view"}</button>
          {!active && rendering && <button type="button" className={button} onClick={() => void checkSettlement()}>Check render settlement</button>}
          <button type="button" className={button} disabled={controlsDisabled} onClick={() => move(-0.15, 0)}>Orbit left</button><button type="button" className={button} disabled={controlsDisabled} onClick={() => move(0.15, 0)}>Orbit right</button>
          <button type="button" className={button} disabled={controlsDisabled} onClick={() => change({ zoom: navigation.zoom * 1.15 })}>Zoom in</button><button type="button" className={button} disabled={controlsDisabled} onClick={() => change({ zoom: navigation.zoom / 1.15 })}>Zoom out</button>
          <button type="button" className={button} disabled={controlsDisabled} onClick={() => setNavigation({ ...DEFAULT_RESEARCH_NAVIGATION })}>Reset camera</button>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={frustums} onChange={event => setFrustums(event.target.checked)} /> Source-camera frustums</label>
        </div>
        <div role="application" aria-label="Interactive Gaussian radiance viewport" tabIndex={0} className="relative aspect-square w-full touch-none overflow-hidden rounded border border-line bg-bg"
          onPointerDown={event => { if (controlsDisabled) return; dragging.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={event => { if (!dragging.current || controlsDisabled) return; const dx = event.clientX - dragging.current.x, dy = event.clientY - dragging.current.y; dragging.current = { x: event.clientX, y: event.clientY }; if (event.shiftKey) setNavigation(old => boundedResearchNavigation({ ...old, panX: old.panX - dx * 0.006, panY: old.panY + dy * 0.006 }, limits)); else move(-dx * 0.006, -dy * 0.006); }}
          onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}
          onWheel={event => { if (controlsDisabled) return; event.preventDefault(); setNavigation(old => boundedResearchNavigation({ ...old, zoom: old.zoom * Math.exp(-event.deltaY * 0.001) }, limits)); }}
          onKeyDown={event => { if (controlsDisabled) return; const movement: Record<string, [number, number]> = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }; if (movement[event.key]) { event.preventDefault(); move(...movement[event.key]); } }}>
          {imageUrl(image?.image) ? <img src={imageUrl(image?.image)!} alt="NEW SYNTHESIZED VIEW · full-SH3 Gaussian radiance" className="absolute inset-0 h-full w-full object-contain" draggable={false} /> : <div className="absolute inset-0 flex items-center justify-center p-12 text-center text-sm text-muted">No new Gaussian navigation view has been rendered. Historical source photographs and retained predictions appear separately below.</div>}
          {frustums && <CameraFrustums cameras={scene.cameras} selectedId={camera.id} displayCamera={displayedCamera} onSelect={select} />}
          {image && !showingCurrent && <p className="absolute bottom-0 left-0 right-0 bg-bg/90 p-2 text-xs text-amber-200">Last completed synthesized view; the requested camera has changed.</p>}
        </div>
        <p role="status" aria-live="polite" className="text-xs text-muted">{status || "Opening the archive does not submit a GPU job."}</p>
        <p className="text-meta text-muted">Drag to orbit · Shift-drag to pan · scroll to dolly · arrow keys to orbit. Requests debounce {limits.debounceMs} ms; one render settles before another starts. Green TRAIN · amber VALIDATION · purple TEST.</p>
        <div className="grid gap-2 sm:grid-cols-3">{(["yaw", "pitch", "roll"] as const).map(axis => <label key={axis} className="block text-xs">{axis} · {(navigation[axis] * 180 / Math.PI).toFixed(1)}°<input aria-label={`Navigation ${axis}`} className="mt-2 block w-full" type="range" min={-limits[axis]} max={limits[axis]} step="0.01" disabled={controlsDisabled} value={navigation[axis]} onChange={event => change({ [axis]: Number(event.target.value) })} /></label>)}</div>
        <Details title="Declared camera limits and requested pose" value={{ limits, navigation, requestedCamera }} />
        {image && <Details title="NEW SYNTHESIZED VIEW · output, camera and renderer identity" value={image} />}
      </div>
      <div className="min-w-0 space-y-3">
        <label className="block text-xs">Source camera<Select aria-label="LEGO source camera" size="md" className="mt-1" value={camera.id} onChange={event => select(event.target.value)}>{scene.cameras.map(item => <option key={item.id} value={item.id}>{item.split.toUpperCase()} · {item.label}</option>)}</Select></label>
        <div className="flex gap-2"><button type="button" className={button} onClick={() => select("train:r_0")}>TRAIN r_0</button><button type="button" className={button} onClick={() => select("test:r_0")}>TEST r_0</button></div>
        <p className="text-xs">{camera.split.toUpperCase()} · {camera.id} · SYNTHETIC_SOURCE<br />Original camera calibration {camera.width} × {camera.height}. Coordinates are synthetic scene units.</p>
        <Details title="Supplied source-camera metadata and calibration" value={{ id: camera.id, split: camera.split, metadataSha256: camera.metadataSha256, width: camera.width, height: camera.height, K: camera.K, w2c: camera.w2c, convention: scene.provenance.cameraConvention }} />
        <EvidenceImage title="SYNTHETIC_SOURCE · original observation" image={camera.source} note="Original RGBA bytes displayed over white, matching the historical renderer's white compositing. This is a synthetic render, not a photograph of a measured physical LEGO assembly." />
        <EvidenceImage title="SYNTHESIZED_VIEW · retained historical prediction" image={camera.retained?.prediction} note="Recorded research prediction for this supplied camera. This artifact is separate from new navigation renders." />
      </div>
    </div>
    <div className="grid gap-3 md:grid-cols-3"><EvidenceImage title="Retained residual · display visualization" image={camera.retained?.residual} note="Per-image normalized residual PNG. Display intensity is not a calibrated cross-view error threshold." /><EvidenceImage title="Retained depth · display visualization" image={camera.retained?.depth} note="Percentile-scaled display PNG. Model depth is alpha-composited expected depth, not measured physical first-hit depth." /><EvidenceImage title="Retained alpha · display visualization" image={camera.retained?.alpha} note="Clipped alpha visualization; opacity is not measurement confidence. Uncertainty: UNKNOWN." /></div>
    <div className="space-y-3 rounded border border-line p-3">
      <h3 className="text-sm font-medium">Verified local research provenance · UNQUALIFIED</h3>
      <p className="break-all font-mono text-meta">Checkpoint SHA-256 {scene.checkpoint.sha256}</p>
      <p className="text-xs">TRAIN {scene.cameras.filter(item => item.split === "train").length} · VALIDATION {scene.cameras.filter(item => item.split === "validation").length} · TEST {scene.cameras.filter(item => item.split === "test").length}. Withheld images excluded from training: {scene.provenance.heldOutExcludedFromTraining ? "yes" : "UNKNOWN"}. {scene.provenance.heldOutPolicy}</p>
      <p className="text-xs text-muted">Synthetic supplied cameras; conditional appearance reconstruction. Visual coherence does not establish physical surfaces, dimensions, defect detection or authenticity. Historical application receipt: none recorded.</p>
      <Details title="Checkpoint, configuration and renderer bindings" value={{ checkpoint: scene.checkpoint, configuration: scene.configuration, renderer: scene.renderer }} />
      <Details title="Archive, producer-file identities and dataset provenance" value={scene.provenance} />
      <Details title="Retained evaluation measurement provenance" value={scene.evaluation} />
      {scene.limitations.map((limitation, index) => <p key={index} className="text-xs text-amber-200">{limitation}</p>)}
    </div>
  </section>;
}
