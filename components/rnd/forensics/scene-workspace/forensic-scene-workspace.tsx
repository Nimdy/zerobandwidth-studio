"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import type { ResearchCamera, ResearchScene, ResearchSplit } from "@/lib/forensics/research-scene-types";
import {
  defaultLayerState, isSceneMode, LEGO_SCENE_ENDPOINT, parseRetainedLegoScene, photoAlignmentRect, SCENE_MODE_COPY, SCENE_MODES, SCENE_SPLITS,
  sceneLayers, stepCamera, type RecoveryState, type SceneLayerId, type SceneLayerState, type SceneMode,
} from "@/lib/forensics/scene-workspace";
import { CAMERA_RECOVERY_ENDPOINT, DRAWN_ARMS, parseCameraRecoveries, SYN1B_EXPERIMENT_ID, type CameraRecoveryResponse } from "@/lib/forensics/camera-recovery-types";
import { researchImageUrl } from "@/lib/forensics/research-image-url";
import { ResearchGaussianViewport, type ResearchGaussianHandle, type ResearchGaussianStatus, type ResearchRecoveryOverlay } from "../research-gaussian-viewport";
import { ResearchDiagnosticImage, ResearchImageComparison } from "../research-image-comparison";
import { GovernedResearchReferenceViewer } from "../research-reference-viewer";
import { SceneGlyph, type SceneGlyphName } from "./scene-glyphs";
import { SceneSidePanel, type SceneBackdrop, type SidePanelTab } from "./scene-side-panel";
import { SceneInspector, type RetainedView } from "./scene-inspector";
import { SceneComparePane, SceneHypothesisPanel } from "./scene-modes";
import { ReconstructionWorkspace } from "./reconstruction-workspace";
import { SourceIdentity } from "./source-identity";
import { researchSceneIdentity } from "@/lib/forensics/scene-source-types";
import styles from "./scene-workspace.module.css";

const REFERENCE_CAMERA = "train:r_2";
const MODE_GLYPH: Record<SceneMode, SceneGlyphName> = { explore: "scene", cameras: "camera", compare: "compare", hypothesis: "hypothesis" };
const INITIAL_STATUS: ResearchGaussianStatus = { phase: "preview", progress: 0, message: "Preparing the verified research scene", fps: null, backend: "Pending", memoryBytes: null, loadMs: null, setupMs: null, interactionMs: null, shDegree: 3, fidelity: "float32-asset/quantized-browser-display", device: "UNKNOWN", quality: "Full SH3 browser display", memorySource: null };
type PhotoMode = "off" | "blend" | "swipe";
/** Floating panel widths per window width; scene-workspace.module.css declares the same breakpoints. */
function panelWidths(width: number) { return width <= 1340 ? { panel: 264, inspector: 330 } : width <= 1500 ? { panel: 280, inspector: 350 } : { panel: 300, inspector: 380 }; }
function useWindowWidth() {
  const [width, setWidth] = useState(1920);
  useEffect(() => { const update = () => setWidth(window.innerWidth); update(); window.addEventListener("resize", update); return () => window.removeEventListener("resize", update); }, []);
  return width;
}

/** What the workspace opens: the retained LEGO 30K research scene (the default), or one case's sealed reconstruction. */
export type SceneWorkspaceSource = { kind: "research-scene" } | { kind: "case-reconstruction"; caseId: string; receiptId: string };
export interface ForensicSceneWorkspaceProps { initialMode?: string | null; initialCamera?: string | null; source?: SceneWorkspaceSource }

/** The immersive scene instrument, on whichever source it is given. Opening it reads only: no GPU job, no receipt, no case write. */
export function ForensicSceneWorkspace(props: ForensicSceneWorkspaceProps) {
  return props.source?.kind === "case-reconstruction"
    ? <ReconstructionWorkspace caseId={props.source.caseId} receiptId={props.source.receiptId} initialCamera={props.initialCamera ?? null} />
    : <ResearchSceneWorkspace initialMode={props.initialMode} initialCamera={props.initialCamera} />;
}

/** The retained research scene. Opening it reads the retained archive only: no GPU job, no receipt, no case write. */
function ResearchSceneWorkspace({ initialMode, initialCamera }: ForensicSceneWorkspaceProps) {
  const [scene, setScene] = useState<ResearchScene | null>(null), [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<SceneMode>(isSceneMode(initialMode) ? initialMode : "explore");
  useEffect(() => {
    const abort = new AbortController();
    fetch(LEGO_SCENE_ENDPOINT, { cache: "no-store", signal: abort.signal })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data?.error ?? `Research archive unavailable (${response.status}).`); if (data?.available === false) throw new Error(String(data.reason)); return parseRetainedLegoScene(data); })
      .then(setScene).catch(error => { if (!abort.signal.aborted) setLoadError(error instanceof Error ? error.message : String(error)); });
    return () => abort.abort();
  }, []);
  if (!scene) return <div className={styles.root} data-loading="true">
    <header className={styles.topBar}><Link href="/rnd/forensics" className={styles.back}><SceneGlyph name="back" />Forensics Lab</Link><div className={styles.identity}><span className={styles.eyebrow}>Retained research reconstruction</span><h1>LEGO 30K</h1></div></header>
    <div className={styles.loadingStage} role={loadError ? "alert" : "status"}>
      <SceneGlyph name="scene" size={34} />
      <strong>{loadError ? "The retained scene could not be opened" : "Verifying the retained scene"}</strong>
      <p>{loadError || "Checking the archive binding, 400 supplied cameras and their photographs before anything is drawn."}</p>
      {!loadError && <progress aria-label="Verifying the retained scene" />}
    </div>
  </div>;
  return <SceneWorkspace scene={scene} mode={mode} onMode={setMode} initialCamera={initialCamera ?? null} />;
}

function SceneWorkspace({ scene, mode, onMode, initialCamera }: { scene: ResearchScene; mode: SceneMode; onMode(mode: SceneMode): void; initialCamera: string | null }) {
  const known = (id: string | null) => !!id && scene.cameras.some(c => c.id === id);
  const [viewCameraId, setViewCameraId] = useState(known(initialCamera) ? initialCamera! : REFERENCE_CAMERA);
  const [selectedId, setSelectedId] = useState<string | null>(known(initialCamera) ? initialCamera : mode === "cameras" ? REFERENCE_CAMERA : null);
  const selected = scene.cameras.find(c => c.id === selectedId) ?? null;
  // The camera-recovery experiments are separate, separately verified records: their absence or refusal leaves the retained
  // scene untouched. One is drawn at a time; their photographs and coverage differ, so they are compared, never merged.
  const [records, setRecords] = useState<{ status: "loading" } | { status: "unavailable"; reason: string } | { status: "loaded"; items: CameraRecoveryResponse[] }>({ status: "loading" });
  const [experimentId, setExperimentId] = useState<string>(SYN1B_EXPERIMENT_ID);
  const [armId, setArmId] = useState<string>(DRAWN_ARMS[0]), [syn1Only, setSyn1Only] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    fetch(CAMERA_RECOVERY_ENDPOINT, { cache: "no-store", signal: abort.signal })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data?.error ?? `The camera-recovery records could not be read (${response.status}).`); return parseCameraRecoveries(data); })
      .then(items => setRecords({ status: "loaded", items }))
      .catch(error => { if (!abort.signal.aborted) setRecords({ status: "unavailable", reason: error instanceof Error ? error.message : String(error) }); });
    return () => abort.abort();
  }, []);
  const experiments = records.status === "loaded" ? records.items : [];
  const verifiedViews = useMemo(() => experiments.flatMap(item => item.available ? [item.view] : []), [experiments]);
  const recovery = useMemo<RecoveryState>(() => {
    if (records.status !== "loaded") return records;
    const item = records.items.find(e => e.experimentId === experimentId) ?? records.items[0];
    if (!item) return { status: "unavailable", reason: "No camera-recovery experiment is recorded." };
    return item.available ? { status: "ready", view: item.view, arm: item.view.arms.find(a => a.id === armId) ?? null } : { status: "unavailable", reason: item.reason };
  }, [records, experimentId, armId]);
  const recoveryOverlay = useMemo<ResearchRecoveryOverlay | null>(() => recovery.status !== "ready" || !recovery.arm?.aligned ? null : {
    cameras: recovery.arm.cameras.map(c => ({ cameraId: c.cameraId, oracle: c.oracleCenter, aligned: c.alignedCenter, corners: c.alignedCorners })),
    points: recovery.arm.points?.positions ?? null }, [recovery]);
  const supplied = recovery.status === "ready" ? recovery.view.selection.supplied : null;
  const layers = useMemo(() => sceneLayers(scene, selected, recovery), [scene, selected, recovery]);
  const [layerState, setLayerState] = useState<SceneLayerState>(() => defaultLayerState(sceneLayers(scene, null)));
  const [splits, setSplits] = useState<ResearchSplit[]>([...SCENE_SPLITS]), [backdrop, setBackdrop] = useState<SceneBackdrop>("graphite");
  const [panelOpen, setPanelOpen] = useState(true), [panelTab, setPanelTab] = useState<SidePanelTab>(mode === "cameras" ? "cameras" : "layers");
  const [inspectorOpen, setInspectorOpen] = useState(mode === "cameras" || !!selectedId), [search, setSearch] = useState("");
  const [status, setStatus] = useState(INITIAL_STATUS), [aligned, setAligned] = useState(false), [diagnostics, setDiagnostics] = useState(false);
  const [photoMode, setPhotoMode] = useState<PhotoMode>("blend"), [photoAmount, setPhotoAmount] = useState(50), [retainedView, setRetainedView] = useState<RetainedView | null>(null);
  const viewport = useRef<ResearchGaussianHandle>(null), root = useRef<HTMLDivElement>(null), widths = panelWidths(useWindowWidth());
  const ready = status.phase === "ready";

  const visibleCameras = useMemo(() => {
    const query = search.trim().toLowerCase().replace(/\s+/g, " ");
    return scene.cameras.filter(c => splits.includes(c.split) && (!syn1Only || !!supplied?.includes(c.id)) && (!query || `${c.id} ${c.label}`.toLowerCase().replace(":", " ").includes(query)));
  }, [scene.cameras, splits, search, syn1Only, supplied]);

  const select = useCallback((id: string) => { setSelectedId(id); setViewCameraId(id); setInspectorOpen(true); setRetainedView(null); }, []);
  /** Draw SYN-1 over the scene: F4's cameras, their residuals to the oracle, and F4's sparse points. */
  const showRecovery = useCallback(() => setLayerState(state => ({ ...state, recovered: true, residuals: true, sparse: true })), []);
  const changeMode = useCallback((next: SceneMode) => {
    onMode(next); setRetainedView(null);
    if (next === "cameras") { setPanelTab("cameras"); setPanelOpen(true); setInspectorOpen(true); setSelectedId(id => id ?? viewCameraId); }
    if (next === "explore") setPanelTab("layers");
  }, [onMode, viewCameraId]);

  // Shareable, reload-safe address of what is on screen. No history entry per click.
  useEffect(() => {
    const query = new URLSearchParams({ mode }); if (selectedId) query.set("camera", selectedId);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${query}`);
  }, [mode, selectedId]);

  // Shortcuts listen on the window: the workspace is the whole page, and a control that unmounts (Return to 3D, a closed
  // panel) drops focus to <body>, where a listener on the workspace element would no longer hear them.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || !target || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
      if (/^[1-4]$/.test(event.key)) { event.preventDefault(); changeMode(SCENE_MODES[Number(event.key) - 1]); }
      else if (event.key === "[" || event.key === "]") { const next = stepCamera(visibleCameras.map(c => c.id), selectedId, event.key === "]" ? 1 : -1); if (next) { event.preventDefault(); select(next); } }
      else if (event.key.toLowerCase() === "i") { event.preventDefault(); setInspectorOpen(open => !open); }
      else if (event.key === "Escape" && retainedView) { event.preventDefault(); setRetainedView(null); }
      else if (!retainedView && (event.key.toLowerCase() === "r" || event.key === "Home")) { event.preventDefault(); viewport.current?.reset(); }
      else if (!retainedView && event.key.toLowerCase() === "f") { event.preventDefault(); viewport.current?.fit(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeMode, select, visibleCameras, selectedId, retainedView]);
  async function fullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else await root.current?.requestFullscreen(); } catch { /* The workspace already fills the window. */ } }

  const showSide = panelOpen && (mode === "explore" || mode === "cameras"), showInspector = inspectorOpen && (mode === "explore" || mode === "cameras"), showHypothesis = mode === "hypothesis";
  const insetLeft = showSide ? widths.panel + 32 : 0, insetRight = showInspector || showHypothesis ? widths.inspector + 32 : 0;
  const drawable = (id: SceneLayerId) => layerState[id] && !!layers.find(layer => layer.id === id)?.available && (mode === "explore" || mode === "cameras");
  const viewportLayers = { reconstruction: layerState.reconstruction, positions: layerState.positions || mode === "cameras", frustums: layerState.frustums, path: layerState.path,
    photo: layerState.photo && !!selected && mode !== "hypothesis", selectedFrustum: !!selected && mode !== "hypothesis",
    recovered: drawable("recovered"), residuals: drawable("residuals"), sparse: drawable("sparse") };
  const photoShown = mode === "cameras" && !!selected && photoMode !== "off" && aligned && ready && !retainedView;
  // Source photographs are composited on white, so camera comparison always uses the training white backdrop.
  const effectiveBackdrop: SceneBackdrop = mode === "cameras" ? "white" : backdrop;
  const stageStyle = { "--inset-left": `${insetLeft}px`, "--inset-right": `${insetRight}px` } as CSSProperties;

  return <div ref={root} className={styles.root} data-mode={mode}>
    <header className={styles.topBar}>
      <Link href="/rnd/forensics" className={styles.back}><SceneGlyph name="back" />Forensics Lab</Link>
      <div className={styles.identity}><span className={styles.eyebrow}>Retained research reconstruction</span><h1>LEGO 30K</h1></div>
      <ul className={styles.standing} aria-label="Scientific standing"><li data-tone="research">Experimental / unqualified</li><li data-tone="unknown">Uncertainty {scene.uncertainty}</li><li data-tone="neutral">Synthetic source</li></ul>
      <SourceIdentity identity={researchSceneIdentity(scene)} />
      <nav className={styles.modes} role="tablist" aria-label="Workspace mode">
        {SCENE_MODES.map((item, index) => <button key={item} type="button" role="tab" aria-selected={mode === item} data-mode={item} onClick={() => changeMode(item)} title={`${SCENE_MODE_COPY[item].summary} (${index + 1})`}>
          <SceneGlyph name={MODE_GLYPH[item]} size={15} /><span>{SCENE_MODE_COPY[item].label}</span></button>)}
      </nav>
      <div className={styles.actions}>
        {(mode === "explore" || mode === "cameras") && <button type="button" className={styles.iconButton} aria-pressed={panelOpen} onClick={() => setPanelOpen(open => !open)} title="Layers and cameras panel"><SceneGlyph name="layers" /><span className={styles.srOnly}>Layers and cameras panel</span></button>}
        {(mode === "explore" || mode === "cameras") && <button type="button" className={styles.iconButton} aria-pressed={inspectorOpen} onClick={() => setInspectorOpen(open => !open)} title="Inspector (I)"><SceneGlyph name="inspector" /><span className={styles.srOnly}>Inspector</span></button>}
        <button type="button" className={styles.iconButton} onClick={() => void fullscreen()} title="Fullscreen"><SceneGlyph name="fullscreen" /><span className={styles.srOnly}>Fullscreen</span></button>
      </div>
    </header>

    <div className={styles.body}>
      <main className={styles.stage} style={stageStyle} aria-label="Reconstructed scene" data-backdrop={effectiveBackdrop} data-hypothesis={showHypothesis || undefined}>
        <ResearchGaussianViewport ref={viewport} scene={scene} cameraId={viewCameraId} cameraSplits={splits} diagnostics={diagnostics} layers={viewportLayers} backdrop={effectiveBackdrop} recovery={recoveryOverlay} chromeless
          overlayInsets={{ left: insetLeft, right: insetRight, bottom: 0 }} paused={!!retainedView} onCameraSelect={select} onStatus={setStatus} onPose={() => undefined} onAlignment={setAligned} className={styles.viewport} />
        {selected && <PhotoAlignment camera={selected} shown={photoShown} mode={photoMode} amount={photoAmount} />}
        <div className={styles.stageBadge}><span className={styles.liveDot} data-phase={status.phase} aria-hidden="true" /><span>{ready ? "Interactive browser display" : status.phase === "fallback" ? "Retained imagery · graphics unavailable" : "Preparing scene"}</span><em>Not an evidence receipt</em></div>
        {showHypothesis && <div className={styles.hypothesisBanner} role="note">Hypothesis lab · speculative workspace · the scene shown is the recorded reconstruction; no hypothesis is drawn</div>}
        {mode === "compare" && <div className={styles.paneTagA}><span className={styles.paneTag} data-tone="recorded">State A</span><strong>LEGO 30K</strong><em>the only recorded state</em></div>}
        {mode === "cameras" && selected && ready && !retainedView && <div className={styles.alignBar} role="group" aria-label="Photograph alignment">
          <span className={styles.alignState} data-aligned={aligned}>{aligned ? <>Aligned with <strong>{selected.label}</strong></> : "Free view · photograph not aligned"}</span>
          {aligned ? <>
            <div className={styles.segmented} role="group" aria-label="Photograph overlay">{(["off", "blend", "swipe"] as const).map(value => <button key={value} type="button" aria-pressed={photoMode === value} onClick={() => setPhotoMode(value)}>{value === "off" ? "Off" : value === "blend" ? "Blend" : "Swipe"}</button>)}</div>
            {photoMode !== "off" && <label className={styles.alignSlider}><span className={styles.srOnly}>{photoMode === "blend" ? "Photograph opacity" : "Swipe position"}</span><input type="range" min="0" max="100" value={photoAmount} onChange={event => setPhotoAmount(Number(event.target.value))} aria-valuetext={`${photoAmount}% photograph`} /></label>}
          </> : <button type="button" className={styles.secondaryButton} onClick={() => viewport.current?.reset()}>Return to the camera</button>}
        </div>}
        {ready && !retainedView && <div className={styles.navBar} role="toolbar" aria-label="Camera controls">
          {mode === "cameras" && <button type="button" onClick={() => { const next = stepCamera(visibleCameras.map(c => c.id), selectedId, -1); if (next) select(next); }} title="Previous camera ([)"><SceneGlyph name="prev" /><span className={styles.srOnly}>Previous camera</span></button>}
          <button type="button" onClick={() => viewport.current?.reset()} title="Return to the camera (R)"><SceneGlyph name="reset" /><span>{selected ? "Camera" : "Reset"}</span></button>
          <button type="button" onClick={() => viewport.current?.fit()} title="Fit the scene (F)"><SceneGlyph name="fit" /><span>Fit</span></button>
          <button type="button" onClick={() => viewport.current?.zoom(.8)} title="Dolly in"><SceneGlyph name="plus" /><span className={styles.srOnly}>Dolly in</span></button>
          <button type="button" onClick={() => viewport.current?.zoom(1.25)} title="Dolly out"><SceneGlyph name="minus" /><span className={styles.srOnly}>Dolly out</span></button>
          {mode === "cameras" && <button type="button" onClick={() => { const next = stepCamera(visibleCameras.map(c => c.id), selectedId, 1); if (next) select(next); }} title="Next camera (])"><SceneGlyph name="next" /><span className={styles.srOnly}>Next camera</span></button>}
        </div>}
        {ready && !retainedView && <p className={styles.hint}>Drag to orbit · Shift-drag to pan · Scroll to dolly · R camera · F fit{mode === "cameras" ? " · [ ] step" : ""}</p>}
        {retainedView && <div className={styles.retainedStage} role="region" aria-label="Retained historical imagery">
          <div className={styles.retainedHead}><span className={styles.eyebrow}>{retainedView === "reference" ? "Separately governed operation" : "Retained historical output · no new render"}</span>
            <button type="button" className={styles.secondaryButton} onClick={() => setRetainedView(null)}><SceneGlyph name="scene" size={14} />Return to 3D</button></div>
          <div className={styles.retainedBody}>
            {retainedView === "reference" ? <GovernedResearchReferenceViewer scene={scene} />
              : !selected ? <p className={styles.note}>Select a camera first.</p>
              : retainedView === "compare" ? <ResearchImageComparison camera={selected} /> : <ResearchDiagnosticImage camera={selected} kind={retainedView} />}
          </div>
        </div>}
      </main>
      {showSide && <SceneSidePanel scene={scene} tab={panelTab} onTab={setPanelTab} layers={layers} layerState={layerState}
        onLayer={(id: SceneLayerId, visible) => setLayerState(state => ({ ...state, [id]: visible }))} splits={splits} onSplits={setSplits} backdrop={effectiveBackdrop} backdropLocked={mode === "cameras"} onBackdrop={setBackdrop}
        cameras={visibleCameras} search={search} onSearch={setSearch} selectedId={selectedId} onSelect={select} onCollapse={() => setPanelOpen(false)}
        recovery={recovery} armId={armId} onArm={setArmId} syn1Only={syn1Only} onSyn1Only={setSyn1Only} onShowRecovery={showRecovery}
        experiments={experiments} experimentId={recovery.status === "ready" ? recovery.view.experimentId : experimentId} onExperiment={setExperimentId} />}
      {showInspector && <SceneInspector scene={scene} camera={selected} assetSha256={status.assetIdentity?.sha256 ?? null} onRetained={setRetainedView} recovery={recovery} onShowRecovery={showRecovery}
        verifiedViews={verifiedViews} armId={armId}
        onClose={() => setInspectorOpen(false)} onClearSelection={() => { setSelectedId(null); setRetainedView(null); }} />}
      {mode === "compare" && <SceneComparePane scene={scene} />}
      {showHypothesis && <SceneHypothesisPanel scene={scene} />}
    </div>

    <footer className={styles.statusBar}>
      <span className={styles.statusStanding}><span aria-hidden="true">◆</span> Experimental / unqualified · synthetic source · uncertainty {scene.uncertainty}</span>
      <span>Browser display, approximate · not an evidence receipt · opening submits no GPU job</span>
      <span className={styles.statusRight}>
        <button type="button" className={styles.textButton} aria-pressed={diagnostics} onClick={() => setDiagnostics(on => !on)}><SceneGlyph name="pulse" size={12} />Diagnostics</button>
        <span role="status" aria-live="polite">{ready ? `${status.backend} · ${scene.checkpoint.count.toLocaleString("en-US")} Gaussians${diagnostics && status.fps !== null ? ` · ${status.fps.toFixed(1)} FPS` : ""}` : status.message}</span>
      </span>
    </footer>
  </div>;
}

/** The selected photograph, placed exactly where the calibrated camera projects it. Shown only while the view sits on that camera. */
function PhotoAlignment({ camera, shown, mode, amount }: { camera: ResearchCamera; shown: boolean; mode: PhotoMode; amount: number }) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = box.current; if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(node); return () => observer.disconnect();
  }, []);
  const rect = photoAlignmentRect(camera, size.width, size.height), url = researchImageUrl(camera.source);
  return <div ref={box} className={styles.photoLayer} aria-hidden={!shown}>
    {shown && rect && url && <>
      <img src={url} alt="" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, opacity: mode === "blend" ? amount / 100 : 1, clipPath: mode === "swipe" ? `inset(0 ${100 - amount}% 0 0)` : undefined }} />
      {mode === "swipe" && <div className={styles.swipeLine} style={{ left: rect.left + rect.width * amount / 100, top: rect.top, height: rect.height }}><span>Photograph</span><span>Reconstruction</span></div>}
    </>}
  </div>;
}
