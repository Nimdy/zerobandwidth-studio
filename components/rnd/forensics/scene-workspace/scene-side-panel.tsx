"use client";

import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import type { ResearchCamera, ResearchScene, ResearchSplit } from "@/lib/forensics/research-scene-types";
import { cameraFrameIndex, cameraStanding, recoveryUnavailable, SCENE_SPLITS, type RecoveryState, type SceneLayer, type SceneLayerId, type SceneLayerState } from "@/lib/forensics/scene-workspace";
import { DRAWN_ARMS, experimentShort, recoveryFor, type CameraRecoveryResponse } from "@/lib/forensics/camera-recovery-types";
import { researchImageUrl } from "@/lib/forensics/research-image-url";
import { SceneGlyph } from "./scene-glyphs";
import styles from "./scene-workspace.module.css";

export type SidePanelTab = "layers" | "cameras";
export type SceneBackdrop = "white" | "graphite";
const SPLIT_COPY: Record<ResearchSplit, string> = { train: "Contributed", validation: "Withheld", test: "Withheld" };

export interface SceneSidePanelProps {
  scene: ResearchScene; tab: SidePanelTab; onTab(tab: SidePanelTab): void;
  layers: readonly SceneLayer[]; layerState: SceneLayerState; onLayer(id: SceneLayerId, visible: boolean): void;
  splits: ResearchSplit[]; onSplits(splits: ResearchSplit[]): void;
  backdrop: SceneBackdrop; onBackdrop(backdrop: SceneBackdrop): void;
  /** Camera comparison holds the training white backdrop. */
  backdropLocked?: boolean;
  cameras: readonly ResearchCamera[]; search: string; onSearch(value: string): void;
  selectedId: string | null; onSelect(id: string): void; onCollapse(): void;
  /** The selected camera-recovery experiment (SYN-1 or SYN-1b), verified separately. Optional so the panel renders without it. */
  recovery?: RecoveryState; armId?: string; onArm?(id: string): void; syn1Only?: boolean; onSyn1Only?(on: boolean): void; onShowRecovery?(): void;
  experiments?: readonly CameraRecoveryResponse[]; experimentId?: string; onExperiment?(id: string): void;
}

const ARM_COPY: Record<string, string> = { "A-default": "F4 default", "B-estimated": "Estimated focal" };
const percent = (value: number | null | undefined, digits = 1) => value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`;

/** The selected camera-recovery record in one place: which experiment and arm are drawn, what they cover and recovered, and a
 * way to show it. Failure is stated plainly. */
function RecoverySection({ recovery, armId, onArm, onShowRecovery, experiments, experimentId, onExperiment }: Pick<SceneSidePanelProps, "recovery" | "armId" | "onArm" | "onShowRecovery" | "experiments" | "experimentId" | "onExperiment">) {
  if (!recovery) return null;
  const arm = recovery.status === "ready" ? recovery.arm : null, reason = recoveryUnavailable(recovery);
  return <section className={styles.panelSection} aria-label="Image-only camera recovery">
    <h3>Image-only recovery · {experimentShort(experimentId ?? "")}</h3>
    {experiments && experiments.length > 1 && <div className={styles.segmented} role="group" aria-label="Camera-recovery experiment">
      {experiments.map(item => <button key={item.experimentId} type="button" aria-pressed={experimentId === item.experimentId} onClick={() => onExperiment?.(item.experimentId)} title={item.available ? item.view.coverage.description : item.reason}>{item.label}</button>)}
    </div>}
    {recovery.status === "ready" && <p className={styles.layerNote}>{recovery.view.coverage.description}.</p>}
    {recovery.status === "ready" ? <>
      <div className={styles.segmented} role="group" aria-label="Recovery arm drawn">
        {DRAWN_ARMS.map(id => <button key={id} type="button" aria-pressed={armId === id} onClick={() => onArm?.(id)}>{ARM_COPY[id]}</button>)}
      </div>
      {arm?.id === "A-default" && recovery.view.posthoc?.refit && Object.values(recovery.view.posthoc.refit.placed).some(p => !p.inRun) && <p className={styles.layerNote}><strong>Post-hoc:</strong> {Object.entries(recovery.view.posthoc.refit.placed).filter(([, p]) => !p.inRun).map(([id]) => id.replace(/^\w+:/, "")).join(", ")} registered with a wrong pose and distorts this alignment; refitted to {recovery.view.posthoc.refit.run.map(id => id.replace(/^\w+:/, "")).join(", ")} the others agree within {Math.max(...Object.values(recovery.view.posthoc.refit.placed).filter(p => p.inRun).map(p => p.centreError)).toFixed(3)} units.</p>}
      {arm && <p className={styles.layerNote}><strong>{arm.registered} of {arm.selected}</strong> supplied photographs registered{arm.aligned ? <> · centre error {percent(arm.metrics.normalizedCentreRms)} of the camera radius (fit to {arm.alignmentCameras})</> : null}. {arm.intrinsicsMode === "assumed" ? "Focal length assumed, not taken from the generator." : "Focal length estimated from the images."}</p>}
      {reason ? <p className={styles.layerNote}><strong>Unavailable.</strong> {reason}</p>
        : <button type="button" className={styles.secondaryButton} onClick={onShowRecovery}>Show on the scene</button>}
    </> : <p className={styles.layerNote}>{reason}</p>}
  </section>;
}

export function SceneSidePanel(props: SceneSidePanelProps) {
  return <aside className={styles.sidePanel} aria-label="Scene layers and source cameras">
    <div className={styles.panelTabs} role="tablist" aria-label="Scene panel">
      {(["layers", "cameras"] as const).map(tab => <button key={tab} type="button" role="tab" id={`scene-panel-tab-${tab}`} aria-controls={`scene-panel-${tab}`} aria-selected={props.tab === tab} onClick={() => props.onTab(tab)}>
        <SceneGlyph name={tab === "layers" ? "layers" : "camera"} size={14} />{tab === "layers" ? "Layers" : "Cameras"}</button>)}
      <button type="button" className={styles.panelCollapse} onClick={props.onCollapse} aria-label="Hide scene panel" title="Hide panel"><SceneGlyph name="prev" size={14} /></button>
    </div>
    <div className={styles.panelBody} role="tabpanel" id={`scene-panel-${props.tab}`} aria-labelledby={`scene-panel-tab-${props.tab}`}>
      {props.tab === "layers" ? <LayersTab {...props} /> : <CamerasTab {...props} />}
    </div>
  </aside>;
}

function SplitChips({ scene, splits, onSplits }: Pick<SceneSidePanelProps, "scene" | "splits" | "onSplits">) {
  const toggle = (split: ResearchSplit) => onSplits(splits.includes(split) ? splits.filter(s => s !== split) : SCENE_SPLITS.filter(s => s === split || splits.includes(s)));
  return <div className={styles.splitChips} role="group" aria-label="Camera splits shown">
    {SCENE_SPLITS.map(split => <button key={split} type="button" data-split={split} aria-pressed={splits.includes(split)} onClick={() => toggle(split)}>
      <i aria-hidden="true" /><span>{split === "validation" ? "Valid." : split[0].toUpperCase() + split.slice(1)}</span><small>{scene.cameras.filter(c => c.split === split).length} · {SPLIT_COPY[split].toLowerCase()}</small>
    </button>)}
  </div>;
}

function LayersTab({ scene, layers, layerState, onLayer, splits, onSplits, backdrop, onBackdrop, backdropLocked, recovery, armId, onArm, onShowRecovery, experiments, experimentId, onExperiment }: SceneSidePanelProps) {
  return <>
    <p className={styles.panelLead}>What is drawn over the reconstruction. Overlays are supplied camera metadata or recorded instrument output, never reconstructed radiance.</p>
    <LayerList layers={layers.filter(l => !NOT_RECORDED.has(l.id) && !RECOVERY.has(l.id))} layerState={layerState} onLayer={onLayer} />
    <p className={styles.tierLegend} aria-label="Evidence standing of each layer"><span><i data-tier="observed" />Observed</span><span><i data-tier="reconstructed" />Reconstructed</span><span><i data-tier="inferred" />Inferred</span></p>
    <RecoverySection recovery={recovery} armId={armId} onArm={onArm} onShowRecovery={onShowRecovery} experiments={experiments} experimentId={experimentId} onExperiment={onExperiment} />
    {recovery && <LayerList layers={layers.filter(l => RECOVERY.has(l.id))} layerState={layerState} onLayer={onLayer} />}
    <section className={styles.panelSection} aria-label="Camera splits">
      <h3>Camera splits</h3>
      <SplitChips scene={scene} splits={splits} onSplits={onSplits} />
    </section>
    <section className={styles.panelSection} aria-label="Backdrop">
      <h3>Backdrop</h3>
      <div className={styles.segmented} role="group" aria-label="Viewport backdrop">
        {(["white", "graphite"] as const).map(value => <button key={value} type="button" aria-pressed={backdrop === value} disabled={backdropLocked} aria-describedby="backdrop-note" onClick={() => onBackdrop(value)}>{value === "white" ? "Training white" : "Graphite"}</button>)}
      </div>
      <p id="backdrop-note" className={styles.layerNote}>{backdropLocked ? "Camera comparison holds training white: the source photographs are composited on white." : backdrop === "white" ? "The model was fitted to photographs composited on white, so white matches the source." : "Graphite shows semi-transparent haze that the white training composite hides."}</p>
    </section>
    <section className={styles.panelSection} aria-label="Not recorded for this scene">
      <h3>Not recorded for this scene</h3>
      <LayerList layers={layers.filter(l => NOT_RECORDED.has(l.id))} layerState={layerState} onLayer={onLayer} />
    </section>
  </>;
}

/** Records this scene does not hold. They stay listed, switched off, with the reason, rather than disappearing. */
const NOT_RECORDED = new Set<SceneLayerId>(["annotations", "groundTruth"]);
/** Camera-recovery layers sit under their own heading, beside the experiment and arm they draw. */
const RECOVERY = new Set<SceneLayerId>(["recovered", "residuals", "sparse"]);

function LayerList({ layers, layerState, onLayer }: Pick<SceneSidePanelProps, "layers" | "layerState" | "onLayer">) {
  return <ul className={styles.layerList}>
      {layers.map(layer => {
        const on = layer.available && layerState[layer.id];
        return <li key={layer.id} data-available={layer.available} data-tier={layer.tier}>
          <label className={styles.layerRow}>
            <input type="checkbox" role="switch" checked={on} disabled={!layer.available} onChange={event => onLayer(layer.id, event.target.checked)} aria-describedby={`layer-note-${layer.id}`} />
            <span className={styles.switch} aria-hidden="true" />
            <span className={styles.layerName}>{layer.label}</span>
            <span className={styles.tierDot} data-tier={layer.tier} title={`Evidence standing: ${layer.tier}`} aria-hidden="true" />
          </label>
          <p id={`layer-note-${layer.id}`} className={styles.layerNote}>{layer.available ? layer.description : <><strong>Unavailable.</strong> {layer.reason}</>}</p>
        </li>;
      })}
    </ul>;
}

function CamerasTab({ scene, cameras, search, onSearch, selectedId, onSelect, splits, onSplits, recovery, syn1Only, onSyn1Only }: SceneSidePanelProps) {
  const arm = recovery?.status === "ready" ? recovery.arm : null, supplied = recovery?.status === "ready" ? recovery.view.selection.supplied : null;
  const short = recovery?.status === "ready" ? experimentShort(recovery.view.experimentId) : "";
  const list = useRef<HTMLOListElement>(null);
  const contributed = scene.cameras.filter(c => cameraStanding(scene, c).role === "included").length;
  const ids = useMemo(() => cameras.map(c => c.id), [cameras]);
  useEffect(() => { list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [selectedId]);
  function key(event: KeyboardEvent<HTMLOListElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const at = selectedId ? ids.indexOf(selectedId) : -1, next = ids[Math.min(ids.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) { onSelect(next); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-camera="${CSS.escape(next)}"]`)?.focus()); }
  }
  return <>
    <p className={styles.panelLead}><strong>{scene.cameras.length}</strong> supplied cameras · <strong>{contributed}</strong> contributed · <strong>{scene.cameras.length - contributed}</strong> withheld from the reconstruction.</p>
    <SplitChips scene={scene} splits={splits} onSplits={onSplits} />
    {supplied && <div className={`${styles.splitChips} ${styles.syn1Chips}`} role="group" aria-label="Camera-recovery filter">
      <button type="button" data-split="syn1" aria-pressed={!!syn1Only} onClick={() => onSyn1Only?.(!syn1Only)}>
        <i aria-hidden="true" /><span>{short}</span><small>{supplied.length} supplied · {arm ? `${arm.registered} recovered` : "no arm"}</small>
      </button>
    </div>}
    <input className={styles.search} type="search" aria-label="Find a source camera" placeholder="Find camera, e.g. test r_12" value={search} onChange={event => onSearch(event.target.value)} />
    <ol ref={list} className={styles.cameraList} aria-label={`${cameras.length} source cameras`} onKeyDown={key}>
      {cameras.map(camera => {
        const frame = cameraFrameIndex(camera), measured = !!camera.measurement, retained = researchImageUrl(camera.retained?.prediction) !== null;
        const syn1 = supplied?.includes(camera.id) ? recoveryFor(arm, camera.id) : null, recovered = syn1?.state === "registered" && !!syn1.alignedCenter;
        // Post-hoc only, for the default arm the refit describes: a registered camera the contiguous refit places elsewhere is a wrong pose.
        const wrongPose = recovered && arm?.id === "A-default" && recovery?.status === "ready" && recovery.view.posthoc?.refit?.placed[camera.id]?.inRun === false;
        return <li key={camera.id}><button type="button" data-camera={camera.id} data-split={camera.split} aria-current={camera.id === selectedId} onClick={() => onSelect(camera.id)}>
          <i aria-hidden="true" /><span className={styles.cameraName}>{camera.split === "validation" ? "VALID" : camera.split.toUpperCase()} <strong>r_{frame ?? "?"}</strong></span>
          <span className={styles.cameraBadges}>{measured && <span title="A historical per-camera measurement is retained">measured</span>}{retained && <span title="Retained historical prediction and diagnostics">retained</span>}
            {syn1 && <span data-tone={recovered && !wrongPose ? "recovered" : "missing"} title={wrongPose ? `${short}, post-hoc: F4 registered this camera with a wrong pose` : recovered ? `${short}: F4 recovered this camera from pixels alone` : `${short}: supplied to F4, not registered`}>{wrongPose ? "wrong pose" : recovered ? "recovered" : "not registered"}</span>}</span>
        </button></li>;
      })}
      {!cameras.length && <li className={styles.emptyList}>No camera matches these filters.</li>}
    </ol>
    <p className={styles.layerNote}>↑ ↓ move through the list · [ ] step from anywhere</p>
  </>;
}
