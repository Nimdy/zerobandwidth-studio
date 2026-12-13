"use client";

import { useState } from "react";
import type { ResearchCamera } from "@/lib/forensics/research-scene-types";
import { researchImageUrl } from "@/lib/forensics/research-image-url";
import styles from "./research-scene-workspace.module.css";
export { researchImageUrl } from "@/lib/forensics/research-image-url";

/** Display-only comparison. No metric is inferred from the displayed images. */
export function ResearchImageComparison({ camera }: { camera: ResearchCamera }) {
  const [mode, setMode] = useState<"split" | "side-by-side" | "toggle">("split");
  const [showOriginal, setShowOriginal] = useState(false), [split, setSplit] = useState(50);
  const original = researchImageUrl(camera.source), prediction = researchImageUrl(camera.retained?.prediction);
  return <section className={styles.comparison} aria-label="Original versus retained reconstruction comparison">
    <div className={styles.compareToolbar}><div><span className={styles.eyebrow}>APPEARANCE COMPARISON</span><strong>{camera.split.toUpperCase()} · {camera.label}</strong></div><div role="group" aria-label="Comparison presentation">{(["split", "side-by-side", "toggle"] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{value === "split" ? "Split" : value === "side-by-side" ? "Side by side" : "A / B"}</button>)}</div></div>
    {!original || !prediction ? <div className={styles.unavailable}>Retained comparison is NOT AVAILABLE for this camera. No substitute was synthesized.</div> : <>
      {mode === "side-by-side" ? <div className={styles.sideBySide}>
        <figure><img src={original} alt="SYNTHETIC_SOURCE · original observation" draggable={false} /><figcaption>A · Original synthetic image</figcaption></figure>
        <figure><img src={prediction} alt="SYNTHESIZED_VIEW · retained historical prediction" draggable={false} /><figcaption>B · Historical model prediction</figcaption></figure>
      </div> : <div className={styles.compareImage}>
        {mode === "split" ? <>
          <img src={prediction} alt="SYNTHESIZED_VIEW · retained historical prediction" draggable={false} />
          <div className={styles.splitOriginal} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}><img src={original} alt="SYNTHETIC_SOURCE · original observation" draggable={false} /></div>
          <div className={styles.splitDivider} style={{ left: `${split}%` }} aria-hidden="true"><span>↔</span></div>
          <span className={`${styles.compareBadge} ${styles.compareBadgeLeft}`}>A · Original</span><span className={`${styles.compareBadge} ${styles.compareBadgeRight}`}>B · Historical prediction</span>
        </> : <><img src={showOriginal ? original : prediction} alt={showOriginal ? "SYNTHETIC_SOURCE · original observation" : "SYNTHESIZED_VIEW · retained historical prediction"} draggable={false} /><button type="button" className={styles.abToggle} onClick={() => setShowOriginal(value => !value)}>{showOriginal ? "A · Original synthetic image" : "B · Historical model prediction"}<span>Switch to {showOriginal ? "B" : "A"}</span></button></>}
      </div>}
      {mode === "split" && <label className={styles.splitControl}><span>Original</span><input aria-label="Original and prediction split position" type="range" min="0" max="100" step="0.5" value={split} onChange={event => setSplit(Number(event.target.value))} /><span>Historical prediction</span></label>}
    </>}
    <p className={styles.compareNote}>Matched display framing · original RGBA composited over white · retained prediction · no new GPU render</p>
  </section>;
}

export function ResearchDiagnosticImage({ camera, kind }: { camera: ResearchCamera; kind: "residual" | "depth" | "alpha" }) {
  const image = camera.retained?.[kind], url = researchImageUrl(image);
  const notes = {
    residual: "Per-image display normalization. Brightness is not a calibrated error threshold or a cross-view measurement.",
    depth: "Percentile-scaled model visualization. Alpha-composited expected depth is not measured physical first-hit depth.",
    alpha: "Clipped visualization of compositing opacity. Alpha is not geometric confidence; uncertainty remains UNKNOWN.",
  };
  return <figure className={styles.diagnosticStage} aria-label={`Retained ${kind} visualization`}>
    <div className={styles.diagnosticTitle}><span className={styles.eyebrow}>RETAINED DISPLAY VISUALIZATION</span><strong>{kind.toUpperCase()} · {camera.split.toUpperCase()} {camera.label}</strong></div>
    {url ? <img src={url} alt={`Retained ${kind} · display visualization`} draggable={false} /> : <p className={styles.unavailable}>NOT AVAILABLE for this camera.</p>}
    <figcaption>{notes[kind]}</figcaption>
  </figure>;
}
