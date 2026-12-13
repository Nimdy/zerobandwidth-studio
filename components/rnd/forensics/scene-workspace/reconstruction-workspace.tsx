"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import {
  RECONSTRUCTION_EVIDENCE_TIERS, RECONSTRUCTION_METHOD_TITLE, SPLAT_STANDING, guardRuleInWords, modelDisplayOffsets, openingView, parseReconstructionSource, parseSceneViewRecord, reconstructionEndpoint, reconstructionLayers, reconstructionTierInventory,
  sceneViewsEndpoint, viewpointFromBrowser, type ReconstructionCamera, type ReconstructionLayerId, type ReconstructionPhoto, type ReconstructionSource,
  type SavedSceneView,
} from "@/lib/forensics/scene-source-types";
import { ReconstructionViewport, type ReconstructionSplatStatus, type ReconstructionViewportHandle, type ReconstructionViewportStatus } from "./reconstruction-viewport";
import { SceneGlyph } from "./scene-glyphs";
import { SourceIdentity } from "./source-identity";
import styles from "./scene-workspace.module.css";

type PanelTab = "layers" | "photos" | "views";
const PANEL_TABS: readonly { id: PanelTab; label: string; glyph: "layers" | "photo" | "camera" }[] = [{ id: "layers", label: "Layers", glyph: "layers" }, { id: "photos", label: "Photos", glyph: "photo" }, { id: "views", label: "Views", glyph: "camera" }];
const OUTCOME_COPY: Record<ReconstructionPhoto["outcome"], string> = { registered: "In the reconstruction", "registered-other-model": "In a separate model", "not-registered": "Not registered", rejected: "Rejected before matching" };
const short = (id: string) => id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
const fixed = (n: number | null | undefined, digits = 2, unit = "") => n === null || n === undefined ? "—" : `${n.toFixed(digits)}${unit}`;
async function json(response: Response) { const value = await response.json(); if (!response.ok) throw new Error(value?.error ?? `Request failed (${response.status}).`); return value; }

export interface ReconstructionWorkspaceProps { caseId: string; receiptId: string; initialCamera?: string | null }

/** The scene workspace opened on one case's sealed reconstruction: its photographs on their recovered cameras, its
 * triangulated points, every model apart. Opening it reads; the only write is saving a named view. */
export function ReconstructionWorkspace({ caseId, receiptId, initialCamera }: ReconstructionWorkspaceProps) {
  const [source, setSource] = useState<ReconstructionSource | null>(null), [loadError, setLoadError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    fetch(reconstructionEndpoint(caseId, receiptId), { cache: "no-store", signal: abort.signal }).then(json).then(parseReconstructionSource).then(setSource)
      .catch(error => { if (!abort.signal.aborted) setLoadError(error instanceof Error ? error.message : String(error)); });
    return () => abort.abort();
  }, [caseId, receiptId]);
  if (!source) return <div className={styles.root} data-loading="true">
    <header className={styles.topBar}><Link href="/rnd/forensics" className={styles.back}><SceneGlyph name="back" />Forensics Lab</Link><div className={styles.identity}><span className={styles.eyebrow}>Case reconstruction</span><h1>Receipt {short(receiptId)}</h1></div></header>
    <div className={styles.loadingStage} role={loadError ? "alert" : "status"}>
      <SceneGlyph name="scene" size={34} />
      <strong>{loadError ? "The reconstruction could not be opened" : "Verifying the reconstruction"}</strong>
      <p>{loadError || "Re-checking the sealed receipt, its outputs and every photograph's lineage before anything is drawn."}</p>
      {!loadError && <progress aria-label="Verifying the reconstruction" />}
    </div>
  </div>;
  return <ReconstructionStage source={source} initialCamera={initialCamera ?? null} />;
}

function ReconstructionStage({ source, initialCamera }: { source: ReconstructionSource; initialCamera: string | null }) {
  const layers = useMemo(() => reconstructionLayers(source), [source]), inventory = useMemo(() => reconstructionTierInventory(source), [source]);
  const offsets = useMemo(() => modelDisplayOffsets(source.models), [source]);
  const cameras = useMemo(() => source.models.flatMap(m => m.cameras), [source]);
  // With a splat bound, the view opens inside the scene on one registered camera (no photograph over it); otherwise on Fit.
  const opening = useMemo(() => openingView(source), [source]);
  const openingPhoto = opening ? source.photos.find(p => p.frameId === opening.camera.frameId) ?? null : null;
  const [layerState, setLayerState] = useState<Record<ReconstructionLayerId, boolean>>(() => Object.fromEntries(layers.map(l => [l.id, l.available && l.defaultVisible])) as Record<ReconstructionLayerId, boolean>);
  const [models, setModels] = useState<boolean[]>(() => source.models.map(m => m.status === "kept"));
  const [tab, setTab] = useState<PanelTab>("photos"), [panelOpen, setPanelOpen] = useState(true), [inspectorOpen, setInspectorOpen] = useState(true);
  const [selected, setSelected] = useState<string | null>(cameras.some(c => c.frameId === initialCamera) ? initialCamera : null);
  const [looking, setLooking] = useState<ReconstructionCamera | null>(null), [aligned, setAligned] = useState(false), [opacity, setOpacity] = useState(60);
  const [status, setStatus] = useState<ReconstructionViewportStatus>({ phase: "loading", message: "Preparing the reconstruction display", backend: "Pending" });
  const [views, setViews] = useState<SavedSceneView[]>([]), [viewsError, setViewsError] = useState(""), [name, setName] = useState(""), [saving, setSaving] = useState(false), [saveMessage, setSaveMessage] = useState("");
  const viewport = useRef<ReconstructionViewportHandle>(null);
  const photo = source.photos.find(p => p.frameId === selected) ?? null, camera = cameras.find(c => c.frameId === selected) ?? null;
  const registered = source.photos.filter(p => p.outcome === "registered" || p.outcome === "registered-other-model"), outside = source.photos.filter(p => !registered.includes(p));
  const activeModel = looking?.modelIndex ?? camera?.modelIndex ?? source.models.findIndex(m => m.primary);
  const [splatStatus, setSplatStatus] = useState<ReconstructionSplatStatus>({ phase: "idle", progress: 0, message: "" });
  const splatShown = source.splat.available && splatStatus.phase === "ready" && !!layerState.splat;

  useEffect(() => {
    const abort = new AbortController();
    fetch(sceneViewsEndpoint(source.caseId, source.receiptId), { cache: "no-store", signal: abort.signal }).then(json)
      .then(data => setViews((data.views as SavedSceneView[]).map(v => ({ ...v, record: parseSceneViewRecord(v.record) }))))
      .catch(error => { if (!abort.signal.aborted) setViewsError(error instanceof Error ? error.message : String(error)); });
    return () => abort.abort();
  }, [source]);
  useEffect(() => {
    const query = new URLSearchParams(); if (selected) query.set("camera", selected);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${selected ? `?${query}` : ""}`);
  }, [selected]);

  const lookThrough = useCallback((target: ReconstructionCamera) => {
    setSelected(target.frameId); setLooking(target); setInspectorOpen(true); setModels(m => m.map((on, i) => on || i === target.modelIndex)); viewport.current?.lookThrough(target);
  }, []);
  const select = useCallback((frameId: string) => { setSelected(frameId); setInspectorOpen(true); }, []);
  const step = (delta: 1 | -1) => {
    if (!cameras.length) return;
    const at = cameras.findIndex(c => c.frameId === (looking?.frameId ?? selected)), next = cameras[(at + delta + cameras.length) % cameras.length];
    lookThrough(at === -1 && delta === -1 ? cameras[cameras.length - 1] : next);
  };
  function leave() { setLooking(null); viewport.current?.fit(); }
  function applyView(view: SavedSceneView) {
    const r = view.record, model = source.models[r.source.modelIndex]; if (!model) return;
    const recovered = r.frameId ? model.cameras.find(c => c.frameId === r.frameId) : null;
    lookThrough(recovered ?? { frameId: `view:${view.id}`, modelIndex: model.index, cameraModel: "PINHOLE", params: [r.intrinsics.fx, r.intrinsics.fy, r.intrinsics.cx, r.intrinsics.cy],
      fx: r.intrinsics.fx, fy: r.intrinsics.fy, cx: r.intrinsics.cx, cy: r.intrinsics.cy, width: r.intrinsics.width, height: r.intrinsics.height,
      intrinsicsLabel: r.intrinsics.claim, intrinsicsStatus: "virtual", worldToCameraR: r.pose.worldToCameraR, worldToCameraT: r.pose.worldToCameraT, center: r.pose.center, reprojectionRmsPx: null, observations: null, guard: null });
    if (!recovered) setSelected(null);
  }
  async function save(origin: "recovered-camera" | "free-viewpoint") {
    if (saving) return;
    const modelIndex = origin === "recovered-camera" ? camera?.modelIndex : activeModel;
    if (modelIndex === undefined || modelIndex < 0) return;
    let body: Record<string, unknown> = { name: name.trim() || (origin === "recovered-camera" ? `Camera ${short(selected ?? "")}` : `View ${views.length + 1}`), origin, modelIndex };
    if (origin === "recovered-camera") body = { ...body, frameId: camera!.frameId };
    else {
      const current = viewport.current?.viewpoint(); if (!current) { setSaveMessage("The 3D view is not ready; nothing was saved."); return; }
      const v = viewpointFromBrowser(current.cameraToWorld, current.projection, offsets[modelIndex] ?? [0, 0, 0], current.width, current.height);
      body = { ...body, worldToCameraR: v.worldToCameraR, worldToCameraT: v.worldToCameraT, intrinsics: v.intrinsics };
    }
    setSaving(true); setSaveMessage("");
    try {
      const data = await json(await fetch(sceneViewsEndpoint(source.caseId, source.receiptId), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      const view = data.view as SavedSceneView; setViews(list => [...list, { ...view, record: parseSceneViewRecord(view.record) }]); setName(""); setTab("views");
      setSaveMessage(`Saved “${view.record.name}” in the case.`);
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : String(error)); }
    finally { setSaving(false); }
  }

  const insetLeft = panelOpen ? 332 : 0, insetRight = inspectorOpen ? 412 : 0, ready = status.phase === "ready";
  const stageStyle = { "--inset-left": `${insetLeft}px`, "--inset-right": `${insetRight}px` } as CSSProperties;
  const overlayPhoto = looking ? source.photos.find(p => p.frameId === looking.frameId) ?? null : null;
  const totalPoints = source.models.reduce((n, m) => n + m.points.recorded, 0);

  return <div className={styles.root} data-mode="reconstruction" data-source-kind="case-reconstruction">
    <header className={styles.topBar}>
      <Link href="/rnd/forensics" className={styles.back}><SceneGlyph name="back" />Forensics Lab</Link>
      <div className={styles.identity}><span className={styles.eyebrow}>Case reconstruction · {source.caseTitle}</span><h1>{RECONSTRUCTION_METHOD_TITLE[source.method]}</h1></div>
      <ul className={styles.standing} aria-label="Scientific standing"><li data-tone="recorded">Photographs observed</li><li data-tone="research">Geometry estimated · relative scale</li><li data-tone="unknown">Unsupported areas unknown</li>{source.splat.available && <li data-tone="appearance" title="Gaussian splat: appearance at estimated poses, not a measurement">Splat · appearance</li>}</ul>
      <SourceIdentity identity={source.identity} />
      <div className={styles.actions}>
        <button type="button" className={styles.iconButton} aria-pressed={panelOpen} onClick={() => setPanelOpen(open => !open)} title="Layers, photos and views"><SceneGlyph name="layers" /><span className={styles.srOnly}>Layers, photos and views</span></button>
        <button type="button" className={styles.iconButton} aria-pressed={inspectorOpen} onClick={() => setInspectorOpen(open => !open)} title="Inspector"><SceneGlyph name="inspector" /><span className={styles.srOnly}>Inspector</span></button>
      </div>
    </header>

    <div className={styles.body}>
      <main className={styles.stage} style={stageStyle} aria-label="Reconstructed scene" data-backdrop="graphite">
        <ReconstructionViewport ref={viewport} source={source} offsets={offsets} layers={layerState} models={models} selectedFrameId={selected} opening={opening} className={styles.viewport} layoutKey={`${panelOpen}:${inspectorOpen}:${ready}:${looking?.frameId ?? ""}:${splatStatus.phase}`}
          overlay={looking && overlayPhoto ? { url: overlayPhoto.url, opacity: opacity / 100 } : null} onSelect={select} onAligned={setAligned} onStatus={setStatus} onSplatStatus={setSplatStatus} />
        <div className={styles.stageBadge} data-stage-obstruction="top"><span className={styles.liveDot} data-phase={status.phase} aria-hidden="true" /><span>{ready ? (splatShown ? "Splat over estimated geometry · relative scale" : "Estimated geometry · relative scale") : status.phase === "fallback" ? "3D display unavailable" : "Preparing scene"}</span><em>Not a measurement</em></div>
        {source.splat.available && layerState.splat && splatStatus.phase !== "idle" && splatStatus.phase !== "ready" && <div className={styles.splatProgress} data-stage-obstruction="top" data-splat-phase={splatStatus.phase} role={splatStatus.phase === "refused" ? "alert" : "status"}>{splatStatus.phase === "loading" && <progress value={splatStatus.progress} max={1} aria-label="Loading the splat" />}<span>{splatStatus.message}</span></div>}
        {source.notice && <div className={styles.hypothesisBanner} role="alert">{source.notice}</div>}
        {looking && <div className={styles.alignBar} data-stage-obstruction="top" role="group" aria-label="Look through a camera">
          <span className={styles.alignState} data-aligned={aligned}>{aligned ? <>Looking through <strong>{looking.frameId.startsWith("view:") ? "a saved view" : overlayPhoto ? `photograph ${overlayPhoto.inputOrder + 1}` : short(looking.frameId)}</strong></> : "Free view · photograph not aligned"}</span>
          {aligned && overlayPhoto ? <label className={styles.alignSlider}><span className={styles.srOnly}>Photograph opacity</span><input type="range" min="0" max="100" value={opacity} onChange={event => setOpacity(Number(event.target.value))} aria-valuetext={`${opacity}% photograph`} /></label>
            : !aligned ? <button type="button" className={styles.secondaryButton} onClick={() => viewport.current?.lookThrough(looking)}>Return to the camera</button> : null}
          <button type="button" className={styles.secondaryButton} onClick={leave}>Leave</button>
        </div>}
        {ready && <div className={styles.navBar} data-stage-obstruction="bottom" role="toolbar" aria-label="View controls">
          <button type="button" onClick={() => step(-1)} title="Look through the previous camera"><SceneGlyph name="prev" /><span className={styles.srOnly}>Previous camera</span></button>
          {opening && <button type="button" data-opening-view={opening.camera.frameId} onClick={() => { setLooking(null); viewport.current?.start(); }}
            title={`Back to the starting viewpoint: ${openingPhoto ? `photograph ${openingPhoto.inputOrder + 1}` : "a registered photograph"}'s camera, without the photograph over it`}><SceneGlyph name="reset" /><span>Start view</span></button>}
          <button type="button" onClick={() => { setLooking(null); viewport.current?.fit(); }} title="Fit the reconstruction"><SceneGlyph name="fit" /><span>Fit</span></button>
          <button type="button" onClick={() => viewport.current?.zoom(.8)} title="Dolly in"><SceneGlyph name="plus" /><span className={styles.srOnly}>Dolly in</span></button>
          <button type="button" onClick={() => viewport.current?.zoom(1.25)} title="Dolly out"><SceneGlyph name="minus" /><span className={styles.srOnly}>Dolly out</span></button>
          <button type="button" onClick={() => step(1)} title="Look through the next camera"><SceneGlyph name="next" /><span className={styles.srOnly}>Next camera</span></button>
        </div>}
        {ready && <p className={styles.hint}>Drag to orbit · Shift-drag to pan · Scroll to dolly · Click a photograph to inspect it</p>}
        {registered.length > 0 && <ol className={styles.filmstrip} data-stage-obstruction="bottom" aria-label="Registered photographs" style={{ left: insetLeft + 16, right: insetRight + 16 }}>
          {registered.map(p => { const c = cameras.find(x => x.frameId === p.frameId); return <li key={p.frameId}>
            <button type="button" aria-current={selected === p.frameId} data-guard={p.guardFlagged || undefined} disabled={!c} onClick={() => c && lookThrough(c)} title={`Look through ${p.frameId}`}>
              <img src={p.url} alt={`Photograph ${p.inputOrder + 1}`} loading="lazy" /><span>{p.inputOrder + 1}</span></button></li>; })}
        </ol>}
      </main>

      {panelOpen && <aside className={styles.sidePanel} data-stage-obstruction="left" aria-label="Reconstruction layers, photographs and views">
        <div className={styles.panelTabs} role="tablist" aria-label="Reconstruction panel">
          {PANEL_TABS.map(t => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}><SceneGlyph name={t.glyph} size={14} />{t.label}</button>)}
        </div>
        <div className={styles.panelBody} role="tabpanel">
          {tab === "layers" && <>
            <p className={styles.panelLead}>{source.summary}</p>
            <ul className={styles.layerList}>{layers.map(layer => <li key={layer.id} data-available={layer.available} data-tier={layer.tier} data-layer={layer.id}>
              <label className={styles.layerRow}><input type="checkbox" role="switch" checked={layer.available && layerState[layer.id]} disabled={!layer.available} onChange={event => setLayerState(s => ({ ...s, [layer.id]: event.target.checked }))} />
                <span className={styles.switch} aria-hidden="true" /><span className={styles.layerName}>{layer.label}</span><span className={styles.tierDot} data-tier={layer.tier} title={`Evidence standing: ${layer.tier}`} aria-hidden="true" /></label>
              <p className={styles.layerNote}>{layer.available ? layer.description : <><strong>Unavailable.</strong> {layer.reason}</>}</p>
              {layer.id === "splat" && layer.available && splatStatus.phase !== "idle" && <p className={styles.layerNote} data-splat-phase={splatStatus.phase}>{splatStatus.message}</p>}</li>)}</ul>
            <section className={styles.panelSection} aria-label="Models">
              <h3>Models · each in its own gauge</h3>
              <ul className={styles.layerList}>{source.models.map((m, i) => <li key={m.index} data-tier="reconstructed" data-model={m.index}>
                <label className={styles.layerRow}><input type="checkbox" role="switch" checked={!!models[i]} onChange={event => setModels(list => list.map((on, j) => j === i ? event.target.checked : on))} />
                  <span className={styles.switch} aria-hidden="true" /><span className={styles.layerName}>{m.label}</span><span className={styles.tierDot} data-tier="reconstructed" aria-hidden="true" /></label>
                <p className={styles.layerNote}>{m.cameras.length} camera{m.cameras.length === 1 ? "" : "s"} · {m.points.recorded.toLocaleString("en-US")} points{m.reprojectionRmsPx !== null ? ` · ${m.reprojectionRmsPx.toFixed(2)} px RMS` : ""}{m.status !== "kept" ? ` · ${m.status}` : ""}. {m.gauge}.{m.orientationOnly.length ? ` ${m.orientationOnly.length} registered with an orientation but no position; not drawn.` : ""}</p>
                {m.initialization && <p className={`${styles.layerNote} ${styles.initNote}`} data-init-step={m.initialization.relaxationStep}>
                  {m.initialization.relaxed ? `Started after COLMAP's relaxation, step ${m.initialization.relaxationStep} of 4` : "Started at the declared thresholds"}: at least {m.initialization.initMinNumInliers} inliers, {m.initialization.initMinTriAngleDegrees}° triangulation angle.</p>}</li>)}</ul>
              <p className={styles.layerNote}>{source.models.length > 1 ? "Models are never merged or aligned. They are drawn side by side; that placement is for display only and means nothing about where they are." : source.models.length ? "One model." : "No model was reconstructed."}{source.mergeReason ? ` ${source.mergeReason}` : ""}</p>
            </section>
            <section className={styles.panelSection} aria-label="Evidence standing">
              <h3>Evidence standing</h3>
              <ol className={styles.ladder} aria-label="Evidence standing, strongest first">{RECONSTRUCTION_EVIDENCE_TIERS.map(tier => <li key={tier.id} data-tier={tier.id}>
                <div className={styles.ladderHead}><span className={styles.tierSwatch} data-tier={tier.id} aria-hidden="true" /><strong>{tier.label}</strong><span className={styles.ladderCount}>{inventory[tier.id].length || "none"}</span></div>
                {inventory[tier.id].length ? <ul>{inventory[tier.id].map(entry => <li key={entry.label}><strong>{entry.label}</strong><span>{entry.detail}</span></li>)}</ul>
                  : <p className={styles.emptyTier}>{tier.id === "appearance" && !source.splat.available ? `None. ${source.splat.reason}` : "None. Nothing speculative is drawn or stored for this reconstruction."}</p>}
              </li>)}</ol>
            </section>
          </>}
          {tab === "photos" && <>
            <p className={styles.panelLead}><strong>{registered.length}</strong> of <strong>{source.photos.length}</strong> photographs have a recovered camera{outside.length ? <> · <strong>{outside.length}</strong> outside every model</> : null}.</p>
            <ol className={styles.thumbGrid} aria-label="Photographs with a recovered camera">{registered.map(p => <li key={p.frameId}>
              <button type="button" aria-current={selected === p.frameId} data-guard={p.guardFlagged || undefined} onClick={() => select(p.frameId)}>
                <img src={p.url} alt={`Photograph ${p.inputOrder + 1}`} loading="lazy" />
                <span>{p.inputOrder + 1}{p.outcome === "registered-other-model" ? ` · model ${p.models.join(", ")}` : ""}{p.guardFlagged ? " · guard flag" : ""}</span>
              </button></li>)}</ol>
            <section className={styles.panelSection} aria-label="Photographs outside every model">
              <h3>Outside every model</h3>
              {outside.length ? <ul className={styles.unregisteredList}>{outside.map(p => <li key={p.frameId} data-outcome={p.outcome}>
                <img src={p.url} alt={`Photograph ${p.inputOrder + 1}`} loading="lazy" />
                <div><strong>{p.inputOrder + 1} · {OUTCOME_COPY[p.outcome]}</strong>{p.reasons.map(reason => <p key={reason} className={styles.layerNote}>{reason}</p>)}</div>
              </li>)}</ul> : <p className={styles.layerNote}>Every photograph has a recovered camera.</p>}
            </section>
          </>}
          {tab === "views" && <>
            <p className={styles.panelLead}>Named viewpoints saved in this case. A view is where you chose to look from, not evidence about the scene.</p>
            {viewsError && <p className={styles.layerNote} role="alert">{viewsError}</p>}
            <ul className={styles.viewList}>{views.map(view => <li key={view.id}><button type="button" onClick={() => applyView(view)}>
              <strong>{view.record.name}</strong><span>{view.record.origin === "recovered-camera" ? `Recovered camera · photograph ${(source.photos.find(p => p.frameId === view.record.frameId)?.inputOrder ?? -1) + 1 || short(view.record.frameId ?? "")}` : "Free viewpoint"} · model {view.record.source.modelIndex} · {new Date(view.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
            </button></li>)}{!views.length && !viewsError && <li className={styles.emptyList}>No view saved yet.</li>}</ul>
            <SaveView name={name} onName={setName} saving={saving} message={saveMessage} disabled={!ready} label="Save the current view" note={`In model ${Math.max(0, activeModel)}'s gauge. Pose and the view's pinhole intrinsics are stored with the source receipt and time.`} onSave={() => void save("free-viewpoint")} />
            <p className={styles.layerNote}>Later, saved views can become Film location references. That is not wired yet.</p>
          </>}
        </div>
      </aside>}

      {inspectorOpen && <aside className={styles.inspector} data-stage-obstruction="right" aria-label={photo ? `Photograph ${photo.inputOrder + 1}` : "Reconstruction summary"}>
        <div className={styles.inspectorHead}><span className={styles.eyebrow}>{photo ? "Source photograph" : "Reconstruction"}</span>
          <div className={styles.inspectorHeadActions}>{photo && <button type="button" className={styles.textButton} onClick={() => setSelected(null)}>Summary</button>}
            <button type="button" className={styles.iconButton} onClick={() => setInspectorOpen(false)} aria-label="Close inspector" title="Close inspector"><SceneGlyph name="close" size={14} /></button></div></div>
        <div className={styles.inspectorBody}>{photo ? <PhotoEvidence photo={photo} camera={camera} onLookThrough={lookThrough} looking={looking?.frameId === photo.frameId}
          save={<SaveView name={name} onName={setName} saving={saving} message={saveMessage} disabled={!camera} label="Save this camera as a view" note="Its recorded pose and intrinsics are stored, with the source receipt and time." onSave={() => void save("recovered-camera")} />} />
          : <ReconstructionSummary source={source} totalPoints={totalPoints} />}</div>
      </aside>}
    </div>

    <footer className={styles.statusBar}>
      <span className={styles.statusStanding}><span aria-hidden="true">◆</span> Photographs observed · cameras and points estimated{source.splat.available ? " · splat: appearance at estimated poses" : ""} · relative scale · unsupported areas unknown</span>
      <span>Opening reads the sealed receipt · no GPU job · writes nothing</span>
      <span className={styles.statusRight}><span role="status" aria-live="polite">{ready ? `${status.backend} · ${cameras.length} cameras · ${totalPoints.toLocaleString("en-US")} points` : status.message}</span></span>
    </footer>
  </div>;
}

function SaveView({ name, onName, saving, message, disabled, label, note, onSave }: { name: string; onName(value: string): void; saving: boolean; message: string; disabled: boolean; label: string; note: string; onSave(): void }) {
  return <div className={styles.saveView}>
    <label><span className={styles.srOnly}>View name</span><input className={styles.search} type="text" maxLength={120} placeholder="Name this view" value={name} onChange={event => onName(event.target.value)} /></label>
    <button type="button" className={styles.secondaryButton} disabled={disabled || saving} onClick={onSave}>{saving ? "Saving…" : label}</button>
    <p className={styles.layerNote}>{note}</p>
    {message && <p className={styles.layerNote} role="status">{message}</p>}
  </div>;
}

function PhotoEvidence({ photo, camera, onLookThrough, looking, save }: { photo: ReconstructionPhoto; camera: ReconstructionCamera | null; onLookThrough(c: ReconstructionCamera): void; looking: boolean; save: ReactNode }) {
  return <>
    <figure className={styles.photoCard} data-photo={photo.frameId}><img src={photo.url} alt={`Source photograph ${photo.inputOrder + 1}`} /><figcaption><span>Photograph {photo.inputOrder + 1} · {photo.width} × {photo.height}</span><span>observed</span></figcaption></figure>
    <h2 className={styles.inspectorTitle}>{OUTCOME_COPY[photo.outcome]}</h2>
    {camera ? <>
      <p className={styles.inspectorLead}>The pixels are observed. Where this camera stood is estimated from the photographs, in model {camera.modelIndex}&apos;s relative gauge: not surveyed, not measured.</p>
      <button type="button" className={styles.secondaryButton} aria-pressed={looking} onClick={() => onLookThrough(camera)}><SceneGlyph name="camera" size={14} />{looking ? "Looking through this camera" : "Look through this camera"}</button>
      {camera.guard?.flagged && <p className={styles.unknownBlock}><strong>Wide-baseline guard flag</strong> {(camera.guard.reason ?? "No supporting link was found").replace(/\.?$/, ".")} The flag is reported; the camera is not moved or removed.</p>}
      <dl className={styles.statGrid}>
        <div><dt>Focal fx · fy</dt><dd>{fixed(camera.fx, 1)} · {fixed(camera.fy, 1)} px</dd></div>
        <div><dt>Principal point</dt><dd>{fixed(camera.cx, 1)}, {fixed(camera.cy, 1)}</dd></div>
        <div><dt>Reprojection</dt><dd>{fixed(camera.reprojectionRmsPx, 2, " px RMS")}</dd></div>
        <div><dt>Observations</dt><dd>{camera.observations ?? "—"}</dd></div>
      </dl>
      <p className={styles.note}><strong>Intrinsics:</strong> {camera.intrinsicsLabel}</p>
      {save}
    </> : <>{photo.reasons.map(reason => <p key={reason} className={styles.unknownBlock}><strong>Why</strong> {reason}</p>)}<p className={styles.inspectorLead}>Nothing about where this photograph was taken was recovered.</p></>}
    <details className={styles.disclosure}><summary>Photograph identities</summary><dl className={styles.identityList}>
      <div><dt>Frame</dt><dd><code>{photo.frameId}</code></dd></div>
      <div><dt>Display proxy SHA-256</dt><dd><code>{photo.displaySha256}</code></dd></div>
      <div><dt>Native SHA-256</dt><dd><code>{photo.nativeSha256}</code></dd></div>
      <div><dt>Source</dt><dd>{photo.sourceKind}</dd></div>
    </dl></details>
  </>;
}

function ReconstructionSummary({ source, totalPoints }: { source: ReconstructionSource; totalPoints: number }) {
  return <>
    <h2 className={styles.inspectorTitle}>{source.caseTitle}</h2>
    <p className={styles.inspectorLead}>{source.summary}</p>
    <dl className={styles.statGrid}>
      <div><dt>Photographs</dt><dd>{source.photos.length}</dd></div>
      <div><dt>Models</dt><dd>{source.models.length}</dd></div>
      <div><dt>Points</dt><dd>{totalPoints.toLocaleString("en-US")}</dd></div>
      <div><dt>Weak support below</dt><dd>{source.weakSupportMinPhotos} photographs</dd></div>
    </dl>
    <SplatSummary source={source} />
    {source.guard && <section className={styles.section} aria-label="Wide-baseline guard"><h3>Wide-baseline guard</h3><p className={styles.note} data-guard-rule="worded">{guardRuleInWords(source.guard)}</p></section>}
    <details className={styles.disclosure}><summary>Limitations and diagnostics</summary><ul className={styles.limitList}>{[...source.limitations, ...source.diagnostics].map(line => <li key={line}>{line}</li>)}</ul></details>
  </>;
}

/** The bound splat in the summary: what trained it, how many Gaussians, the exact bytes, and its standing in words. */
function SplatSummary({ source }: { source: ReconstructionSource }) {
  const splat = source.splat;
  return <section className={styles.section} aria-label="Gaussian splat" data-splat={splat.available ? "bound" : "none"}><h3>Gaussian splat</h3>
    {splat.available ? <>
      <p className={styles.note}><strong>{SPLAT_STANDING}.</strong> Fitted to the training photographs at their estimated cameras, in model {splat.modelIndex}&apos;s relative gauge. It shows how the scene looks from those poses; it measures no surface, position or distance.</p>
      <dl className={`${styles.identityList} ${styles.splatFacts}`}>
        <div><dt>Gaussians</dt><dd>{splat.gaussians.toLocaleString("en-US")} · SH degree {splat.shDegree}</dd></div>
        <div><dt>Reconstruction receipt</dt><dd><code>{splat.receiptId}</code></dd></div>
        <div><dt>Configuration</dt><dd>{splat.configId}</dd></div>
        <div><dt>PLY SHA-256</dt><dd><code>{splat.asset.sha256}</code></dd></div>
        <div><dt>Size</dt><dd>{(splat.asset.byteLength / 1024 ** 2).toFixed(2)} MiB · verified before drawing</dd></div>
      </dl>
    </> : <p className={styles.note}>{splat.reason}</p>}
  </section>;
}
