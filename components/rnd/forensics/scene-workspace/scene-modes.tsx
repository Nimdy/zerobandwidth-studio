"use client";

import type { ResearchScene } from "@/lib/forensics/research-scene-types";
import { EVIDENCE_TIERS, sceneComparisonState, sceneTierInventory } from "@/lib/forensics/scene-workspace";
import { SceneGlyph } from "./scene-glyphs";
import styles from "./scene-workspace.module.css";

const COMPARE_CONTROLS = [
  { label: "Synchronize viewpoints", reason: "Needs a recorded registration between the two states." },
  { label: "Overlay states", reason: "Needs a second recorded state." },
  { label: "Recorded changes", reason: "No change observation is recorded." },
  { label: "Coverage limits", reason: "Needs the capture coverage of both states." },
];

/** The second pane of a before/after comparison. With one recorded state it says so; nothing is simulated. */
export function SceneComparePane({ scene }: { scene: ResearchScene }) {
  const state = sceneComparisonState(scene);
  return <section className={styles.comparePane} aria-label="Second scene state">
    <div className={styles.paneHead}><span className={styles.paneTag} data-tone="unavailable">State B</span><strong>No second recorded state</strong></div>
    <div className={styles.emptyWell}>
      <div className={styles.emptyIcon}><SceneGlyph name="compare" size={28} /></div>
      <h2>Comparison unavailable</h2>
      <ul className={styles.reasonList}>{state.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <h3>A comparison needs</h3>
      <ol className={styles.requirementList}>{state.requirements.map(item => <li key={item}>{item}</li>)}</ol>
      <p className={styles.note}>Intended for before/after captures of one physical scene, where an object moves, disappears or turns. Nothing in this view is simulated: no second scene, registration or change is drawn.</p>
    </div>
    <div className={styles.compareControls} role="group" aria-label="Comparison controls">
      {COMPARE_CONTROLS.map(control => <button key={control.label} type="button" disabled aria-describedby={`compare-${control.label.replace(/\W+/g, "-")}`}>{control.label}<small id={`compare-${control.label.replace(/\W+/g, "-")}`}>{control.reason}</small></button>)}
      <div className={styles.registration}><span>Registration uncertainty</span><strong>UNKNOWN</strong></div>
    </div>
  </section>;
}

/** Speculation, structurally apart: the ladder lists what the records hold at each standing, and the empty tier stays empty. */
export function SceneHypothesisPanel({ scene }: { scene: ResearchScene }) {
  const inventory = sceneTierInventory(scene);
  return <aside className={styles.hypothesisPanel} aria-label="Hypothesis lab">
    <div className={styles.inspectorHead}><span className={styles.eyebrow} data-tone="hypothetical">Hypothesis lab · speculative</span></div>
    <div className={styles.inspectorBody}>
      <h2 className={styles.inspectorTitle}>Speculation, kept apart</h2>
      <p className={styles.inspectorLead}>A place to explore explanations. Nothing made here is evidence, and nothing here can become an observation, finding or report.</p>
      <ol className={styles.ladder} aria-label="Evidence standing, strongest first">
        {EVIDENCE_TIERS.map(tier => <li key={tier.id} data-tier={tier.id}>
          <div className={styles.ladderHead}><span className={styles.tierSwatch} data-tier={tier.id} aria-hidden="true" /><strong>{tier.label}</strong><span className={styles.ladderCount}>{inventory[tier.id].length || "none"}</span></div>
          <p className={styles.note}>{tier.definition}</p>
          {inventory[tier.id].length ? <ul>{inventory[tier.id].map(entry => <li key={entry.label}><strong>{entry.label}</strong><span>{entry.detail}</span></li>)}</ul>
            : <p className={styles.emptyTier}>No hypothesis is recorded for this scene.</p>}
        </li>)}
      </ol>
      <section className={styles.section}>
        <h3>Hypothesis tools</h3>
        <div className={styles.toolList}>
          <button type="button" disabled aria-describedby="hypothesis-completion">Propose a scene completion<small id="hypothesis-completion">Generative completion is not authorized in this milestone.</small></button>
          <button type="button" disabled aria-describedby="hypothesis-object">Place a hypothetical object<small id="hypothesis-object">No separate hypothesis store exists yet, so nothing speculative is drawn or saved.</small></button>
        </div>
        <p className={styles.ruleCard}><strong>Rule.</strong> A hypothesis is stored apart from evidence and is never promoted to an observation without new recorded evidence.</p>
      </section>
    </div>
  </aside>;
}
