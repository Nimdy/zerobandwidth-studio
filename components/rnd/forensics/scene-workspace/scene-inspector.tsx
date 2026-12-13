"use client";

import type { ResearchCamera, ResearchScene } from "@/lib/forensics/research-scene-types";
import { cameraStanding, recoveryStanding, recoveryUnavailable, sceneEvidenceChain, SCENE_SPLITS, suppliedBy, type ChainStep, type RecoveryState } from "@/lib/forensics/scene-workspace";
import { DRAWN_ARMS, experimentShort, type CameraRecoveryView, type RecoveryArm } from "@/lib/forensics/camera-recovery-types";
import { researchImageUrl } from "@/lib/forensics/research-image-url";
import { SceneGlyph } from "./scene-glyphs";
import styles from "./scene-workspace.module.css";

export type RetainedView = "compare" | "residual" | "depth" | "alpha" | "reference";
const STATUS_COPY: Record<ChainStep["status"], string> = { recorded: "Recorded", none: "None recorded", unknown: "UNKNOWN" };
const short = (sha: string) => `${sha.slice(0, 12)}…${sha.slice(-6)}`;
const splitName = (camera: ResearchCamera) => camera.split === "validation" ? "VALIDATION" : camera.split.toUpperCase();
const fixed = (value: number | null | undefined, digits: number, unit = "") => value === null || value === undefined ? "—" : `${value.toFixed(digits)}${unit}`;
const percent = (value: number | null | undefined, digits = 2) => value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`;
const frameName = (id: string) => id.replace(/^(train|test|validation):/, "");
const degreeSpan = (values: number[]) => values.length ? `${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)}°` : "—";
const splitWord = (view: CameraRecoveryView) => view.coverage.split === "train" ? "TRAIN" : "TEST-split";
const ORIENTATION_NOTE = "Orientation errors use the global rotation of that same centre-based similarity, so they are not independent of it: one misplaced camera distorts every one of them.";

export interface SceneInspectorProps {
  scene: ResearchScene; camera: ResearchCamera | null; assetSha256: string | null;
  onRetained(view: RetainedView): void; onClose(): void; onClearSelection(): void;
  recovery?: RecoveryState; onShowRecovery?(): void;
  /** Every verified camera-recovery record, for per-photograph lookup and the side-by-side comparison. */
  verifiedViews?: readonly CameraRecoveryView[]; armId?: string;
}

export function SceneInspector({ scene, camera, assetSha256, onRetained, onClose, onClearSelection, recovery, onShowRecovery, verifiedViews = [], armId = DRAWN_ARMS[0] }: SceneInspectorProps) {
  return <aside className={styles.inspector} aria-label={camera ? `Evidence for ${camera.label}` : "Scene summary"}>
    <div className={styles.inspectorHead}>
      <span className={styles.eyebrow}>{camera ? "Source camera" : "Retained research reconstruction"}</span>
      <div className={styles.inspectorHeadActions}>
        {camera && <button type="button" className={styles.textButton} onClick={onClearSelection}>Scene summary</button>}
        <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Close inspector" title="Close inspector (I)"><SceneGlyph name="close" size={14} /></button>
      </div>
    </div>
    <div className={styles.inspectorBody}>{camera ? <CameraEvidence scene={scene} camera={camera} assetSha256={assetSha256} onRetained={onRetained} views={verifiedViews} armId={armId} />
      : <SceneSummary scene={scene} assetSha256={assetSha256} onRetained={onRetained} recovery={recovery} onShowRecovery={onShowRecovery} views={verifiedViews} />}</div>
  </aside>;
}

/** One photograph's part in the experiment that supplied it: F4's estimate from pixels, then its error against the generator
 * camera, which never reached F4. The experiments use disjoint photographs, so at most one applies. */
function CameraRecovery({ views, armId, cameraId }: { views: readonly CameraRecoveryView[]; armId: string; cameraId: string }) {
  const view = suppliedBy(views, cameraId);
  if (!view) return null;
  const arm = view.arms.find(a => a.id === armId) ?? null, experiment = experimentShort(view.experimentId);
  const standing = recoveryStanding({ status: "ready", view, arm }, cameraId);
  if (!standing?.supplied) return null;
  return <section className={styles.section} aria-label="Image-only recovery">
    <h3>Image-only recovery · {experiment}{arm ? ` · ${arm.label}` : ""}</h3>
    {view.roles && <p className={styles.note}><strong>Roles.</strong> {Object.values(view.roles).join(" ")}</p>}
    {arm && arm.completion !== "complete" ? <p className={styles.unknownBlock}><strong>{arm.completion.toUpperCase()}</strong> This arm was not sealed as a result. {arm.failure.join(" ")}</p> : <>
      <p><strong>{standing.label}.</strong> {standing.detail}</p>
      {standing.camera?.alignedCenter && <><dl className={styles.statGrid}>
        <div><dt>Centre error</dt><dd>{percent(standing.camera.centreErrorNormalized)}</dd></div>
        <div><dt>Orientation error</dt><dd>{fixed(standing.camera.orientationErrorDegrees, 2, "°")}</dd></div>
        <div><dt>Focal, F4 / generator</dt><dd>{fixed(standing.camera.focalPx, 0)} / {fixed(standing.camera.oracleFocalPx, 0)} px</dd></div>
        <div><dt>Tracks · reprojection</dt><dd>{standing.camera.trackCount ?? "—"} · {fixed(standing.camera.reprojectionRmsPx, 2, " px")}</dd></div></dl>
        <p className={styles.note}>Centre error is {fixed(standing.camera.centreError, 4)} scene units, as a share of the generator cameras&apos; radius, after one similarity fitted to {arm?.alignmentCameras} registered cameras. {ORIENTATION_NOTE}</p>
        {arm?.id === "A-default" && view.posthoc?.refit?.placed[cameraId] && <PosthocPlacement refit={view.posthoc.refit} cameraId={cameraId} />}</>}
      {standing.camera && <p className={styles.note}>{standing.camera.matchedWith.length
        ? <>F4 matched this photograph with {standing.camera.matchedWith.map(m => `${frameName(m.cameraId)} (${m.inliers})`).join(", ")}: at least 15 geometric inliers each.</>
        : "F4 matched this photograph with no other supplied photograph at 15 or more geometric inliers."}</p>}
    </>}
    <ul className={styles.factList} data-tone="recorded">
      <li>Estimate: F4 scene-geometry receipt {arm?.receiptId.slice(0, 8) ?? "—"}…, from the photographs alone</li>
      <li>Oracle: the generator camera, opened only after every run had finished</li>
    </ul>
    {standing.camera && <details className={styles.disclosure}><summary>Photograph identities</summary><dl className={styles.identityList}>
      <div><dt>F3 receipt</dt><dd><code>{standing.camera.f3ReceiptId}</code></dd></div>
      <div><dt>Geometry frame</dt><dd><code>{standing.camera.frameId}</code></dd></div>
      <div><dt>Photograph SHA-256</dt><dd><code>{standing.camera.imageSha256}</code></dd></div>
      <div><dt>Geometry SHA-256</dt><dd><code>{arm?.geometrySha256 ?? "—"}</code></dd></div>
    </dl></details>}
  </section>;
}

/** The labelled post-hoc refit for one registered camera: accurate within the contiguous run, or a wrong pose outside it. */
function PosthocPlacement({ refit, cameraId }: { refit: NonNullable<NonNullable<CameraRecoveryView["posthoc"]>["refit"]>; cameraId: string }) {
  const p = refit.placed[cameraId], run = `${frameName(refit.run[0])}–${frameName(refit.run[refit.run.length - 1])}`;
  return <p className={styles.unknownBlock}><strong>Post-hoc</strong> {p.inRun
    ? `With the alignment refitted to the contiguous run ${run} (${refit.run.length} cameras), this camera is ${p.centreError.toFixed(3)} units and ${p.orientationErrorDegrees.toFixed(2)}° from its generator camera.`
    : `With the alignment refitted to the contiguous run ${run}, this camera lands ${p.centreError.toFixed(2)} units from its generator position, nearest ${frameName(p.nearestTrueCamera)}, ${p.orientationErrorDegrees.toFixed(0)}° off: F4 registered it with a wrong pose.`}</p>;
}

const registeredCell = (arm: RecoveryArm | undefined) => !arm ? "—" : arm.completion === "complete" ? `${arm.registered} / ${arm.selected}` : arm.completion;
const coverageText = (view: CameraRecoveryView) => view.coverage.kind === "ring" ? "360° ring"
  : `${view.coverage.arcLengthDegrees.toFixed(0)}° arc, endpoints ${fixed(view.coverage.endpointSeparationDegrees, 0, "°")} apart`;

/** The experiments side by side: what each supplied and what F4 registered. Different photographs and coverage, never merged. */
function RecoveryComparison({ views }: { views: readonly CameraRecoveryView[] }) {
  const cell = (fn: (v: CameraRecoveryView) => string) => views.map(v => <td key={v.experimentId}>{fn(v)}</td>);
  const arm = (v: CameraRecoveryView, id: string) => v.arms.find(a => a.id === id);
  return <section className={styles.section} aria-label="Camera-recovery experiments compared">
    <h3>Camera-recovery experiments compared</h3>
    <table className={styles.metricTable}><thead><tr><th scope="col">Experiment</th>{views.map(v => <th key={v.experimentId} scope="col">{experimentShort(v.experimentId)}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">Photographs</th>{cell(v => `${v.selection.supplied.length} ${splitWord(v)}`)}</tr>
        <tr><th scope="row">Coverage</th>{cell(coverageText)}</tr>
        <tr><th scope="row">Neighbours</th>{cell(v => degreeSpan(v.coverage.adjacentSeparationsDegrees))}</tr>
        <tr><th scope="row">Elevation</th>{cell(v => degreeSpan(v.coverage.elevationRangeDegrees))}</tr>
        <tr><th scope="row">F4 default</th>{cell(v => registeredCell(arm(v, "A-default")))}</tr>
        <tr><th scope="row">Estimated focal</th>{cell(v => registeredCell(arm(v, "B-estimated")))}</tr>
        <tr><th scope="row">Decision</th>{cell(v => v.arc?.decision.category?.toLowerCase() ?? "—")}</tr>
      </tbody></table>
    <p className={styles.note}>Different photographs, elevations and coverage: a denser arc samples one side of the model and adds no coverage of the rest of the ring. The two camera sets are compared here and drawn one at a time, never together.</p>
  </section>;
}

/** One experiment: what F4 recovered from pixels alone, compared afterwards with the generator cameras. */
function RecoverySummary({ view, recovery, onShowRecovery }: { view: CameraRecoveryView; recovery: RecoveryState; onShowRecovery?(): void }) {
  const arms = DRAWN_ARMS.map(id => view.arms.find(a => a.id === id)), m = (fn: (a: RecoveryArm) => string) => arms.map((arm, i) => <td key={i}>{arm ? arm.completion === "complete" ? fn(arm) : "—" : "—"}</td>);
  const reason = recoveryUnavailable(recovery), experiment = experimentShort(view.experimentId), failed = view.arms.filter(a => a.completion !== "complete");
  const arcArm = view.arc?.arms.find(a => a.id === view.arc?.decision.readFrom);
  return <section className={styles.section} aria-label="Image-only camera recovery">
    <h3>Image-only camera recovery · {experiment}</h3>
    <p className={styles.note}>F4 was given {view.selection.supplied.length} {splitWord(view)} photographs and nothing else: no camera pose, no focal length, no checkpoint. The generator cameras were opened only afterwards, to score what it recovered. {view.coverage.description}.</p>
    <table className={styles.metricTable}><thead><tr><th scope="col">Arm</th>{arms.map((arm, i) => <th key={i} scope="col">{arm?.label.replace(/ \(.*\)$/, "") ?? DRAWN_ARMS[i]}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">Registered</th>{arms.map((arm, i) => <td key={i}>{registeredCell(arm)}</td>)}</tr>
        <tr><th scope="row">Components</th>{m(a => String(a.components ?? "—"))}</tr>
        <tr><th scope="row">Centre RMS</th>{m(a => a.aligned ? percent(a.metrics.normalizedCentreRms) : "—")}</tr>
        <tr><th scope="row">Orientation RMS</th>{m(a => fixed(a.metrics.orientationRmsDegrees, 2, "°"))}</tr>
        <tr><th scope="row">Fitted to</th>{m(a => a.aligned ? `${a.alignmentCameras} · ${fixed(a.alignmentSpread.maxSeparationDegrees, 0, "°")} wide` : "—")}</tr>
        <tr><th scope="row">Focal (px)</th>{m(a => { const f = a.cameras.map(c => c.focalPx).filter((v): v is number => v !== null); return f.length ? `${Math.min(...f).toFixed(0)}–${Math.max(...f).toFixed(0)}` : "—"; })}</tr>
        <tr><th scope="row">Relative pose</th>{m(a => a.metrics.relativeRotationRmsDegrees === null ? "not evaluable" : fixed(a.metrics.relativeRotationRmsDegrees, 2, "°"))}</tr>
      </tbody></table>
    <p className={styles.note}>Generator focal length {fixed(view.arms[0]?.cameras[0]?.oracleFocalPx, 0)} px. Centre RMS is a share of the generator cameras&apos; radius after one similarity fitted to the registered centres. {ORIENTATION_NOTE} Relative pose is scored between consecutive supplied photographs that both registered. F4&apos;s synthetic-fixture bounds (≥{percent(view.referenceBounds.registeredShare, 0)} registered, ≤{percent(view.referenceBounds.normalizedCentreRms, 0)} centre RMS) are reference only, not a pass mark.</p>
    {failed.map(arm => <p key={arm.id} className={styles.unknownBlock}><strong>{arm.label}: {arm.completion}</strong> {arm.failure.join(" ")}</p>)}
    <p className={styles.note}><strong>Repeat:</strong> {view.repeat.available ? view.repeat.byteIdentical ? "the default arm run twice produced byte-identical geometry." : `same registered set ${view.repeat.sameRegisteredSet ? "yes" : "no"}; largest centre discrepancy ${percent(view.repeat.normalizedCentreDiscrepancyMax, 3)}.` : "not available."}</p>
    {view.arc && arcArm?.distribution && arcArm.adjacencySummary && <div className={styles.note}>
      <p><strong>Preregistered decision: {view.arc.decision.category?.toLowerCase() ?? "none"}</strong> (read from {view.arc.decision.readFrom}). {view.arc.decision.standing}</p>
      <p>Along the arc, positions {arcArm.distribution.registeredPositions.join(", ")} of {arcArm.distribution.of} registered; start region {arcArm.distribution.startRegionRegistered ? "yes" : "no"}, end region {arcArm.distribution.endRegionRegistered ? "yes" : "no"}; registered span {arcArm.distribution.registeredSpanDegrees.toFixed(0)}° of {arcArm.distribution.arcLengthDegrees.toFixed(0)}°; longest unregistered run {arcArm.distribution.longestUnregisteredRun}. {arcArm.adjacencySummary.supported} of {arcArm.adjacencySummary.of} adjacent pairs reach 15 inliers; {arcArm.adjacencySummary.supportedWithUnregisteredCamera} of those have an unregistered camera (support the mapper did not incorporate) and {arcArm.adjacencySummary.unsupported} are unsupported.</p>
    </div>}
    {view.arc && arcArm?.adjacency && <details className={styles.disclosure}><summary>Adjacent-pair support · preregistered</summary>
      <table className={styles.metricTable}><thead><tr><th scope="col">Pair</th><th scope="col">Apart</th><th scope="col">Inliers</th><th scope="col">Both</th><th scope="col">Rel. rot.</th></tr></thead>
        <tbody>{arcArm.adjacency.map(row => <tr key={row.position}><th scope="row">{frameName(row.from)}–{frameName(row.to)}</th><td>{row.separationDegrees.toFixed(1)}°</td><td>{row.inliers}</td><td>{row.bothRegistered ? "yes" : "no"}</td><td>{fixed(row.relativeRotationErrorDegrees, 2, "°")}</td></tr>)}</tbody></table>
    </details>}
    {view.posthoc && <details className={styles.disclosure}><summary>Why so few registered · post-hoc</summary>
      <p className={styles.note}>{view.posthoc.label}. F4&apos;s geometric inliers per photograph pair, against how far apart the generator cameras stood: pairs in each band, how many reached 15 inliers, and the median.</p>
      <table className={styles.metricTable}><thead><tr><th scope="col">Apart</th><th scope="col">Pairs</th><th scope="col">≥15</th><th scope="col">Median</th></tr></thead>
        <tbody>{view.posthoc.bands.map(band => <tr key={band.band}><th scope="row">{band.band.replace(" deg", "°")}</th><td>{band.pairs}</td><td>{band.with15Inliers}</td><td>{band.medianInliers ?? "—"}</td></tr>)}</tbody></table>
      {view.posthoc.findings.length > 0 && <ul className={styles.limitList}>{view.posthoc.findings.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    </details>}
    {reason ? <p className={styles.unknownBlock}><strong>Not drawn</strong> {reason}</p> : <button type="button" className={styles.secondaryButton} onClick={onShowRecovery}>Show on the scene</button>}
    <details className={styles.disclosure}><summary>Experiment identities</summary><dl className={styles.identityList}>
      <div><dt>Case</dt><dd><code>{view.caseId}</code></dd></div>
      <div><dt>Selection receipt</dt><dd><code>{view.selection.receiptId}</code></dd></div>
      {view.arms.map(arm => <div key={arm.id}><dt>{arm.id} receipt</dt><dd><code>{arm.receiptId}</code></dd></div>)}
      <div><dt>Preregistration</dt><dd><code>{view.preregistrationSha256}</code></dd></div>
      <div><dt>Evaluation</dt><dd><code>{view.evaluationSha256}</code></dd></div>
      {view.arc && <div><dt>Arc measures</dt><dd><code>{view.arc.sha256}</code></dd></div>}
      <div><dt>Oracle (evaluation only)</dt><dd><code>{view.oracleSha256}</code></dd></div>
      <div><dt>Comparator</dt><dd><code>{view.comparatorSha256}</code></dd></div>
      <div><dt>Analyzer implementation</dt><dd><code>{view.analyzer.implementationSha256}</code></dd></div>
      <div><dt>Selection rule</dt><dd><small>{view.selection.rule}; supplied in {view.selection.orderRule}.</small></dd></div>
    </dl></details>
    <details className={styles.disclosure}><summary>Experiment limitations</summary><ul className={styles.limitList}>{view.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></details>
  </section>;
}

function SceneSummary({ scene, assetSha256, onRetained, recovery, onShowRecovery, views = [] }: { scene: ResearchScene; assetSha256: string | null; onRetained(view: RetainedView): void; recovery?: RecoveryState; onShowRecovery?(): void; views?: readonly CameraRecoveryView[] }) {
  const counts = SCENE_SPLITS.map(split => [split, scene.cameras.filter(c => c.split === split).length] as const);
  return <>
    <h2 className={styles.inspectorTitle}>LEGO 30K</h2>
    <p className={styles.inspectorLead}>A Gaussian reconstruction of the synthetic NeRF LEGO scene, fitted to its {counts[0][1]} TRAIN photographs and evaluated against views it never saw.</p>
    <dl className={styles.statGrid}>
      <div><dt>Gaussians</dt><dd>{scene.checkpoint.count.toLocaleString("en-US")}</dd></div>
      <div><dt>Colour basis</dt><dd>SH {scene.checkpoint.shDegree}</dd></div>
      <div><dt>Iteration</dt><dd>{scene.checkpoint.step.toLocaleString("en-US")}</dd></div>
      <div><dt>Cameras</dt><dd>{counts.map(([, n]) => n).join(" / ")}</dd></div>
    </dl>
    <section className={styles.section}>
      <h3>What the records establish</h3>
      <ul className={styles.factList} data-tone="recorded"><li>The exact photographs and supplied camera calibration the model used</li><li>Which views contributed and which were withheld</li><li>Historical appearance agreement with withheld views</li><li>The checkpoint, configuration and browser asset identities</li></ul>
      <h3>What they do not establish</h3>
      <ul className={styles.factList} data-tone="unknown"><li>Physical scale, dimensions or surveyed geometry</li><li>Geometric accuracy; uncertainty is {scene.uncertainty}</li><li>Authenticity or capture time: the source is synthetic</li><li>Any receipt: exploring here records nothing</li></ul>
    </section>
    <section className={styles.section}>
      <h3>Historical appearance agreement</h3>
      <table className={styles.metricTable}><thead><tr><th scope="col">Split</th><th scope="col">Views</th><th scope="col">SSIM</th><th scope="col">PSNR</th></tr></thead>
        <tbody>{SCENE_SPLITS.map(split => <tr key={split}><th scope="row">{split === "validation" ? "Validation" : split[0].toUpperCase() + split.slice(1)}</th><td>{scene.evaluation[split].n}</td><td>{scene.evaluation[split].ssim.toFixed(4)}</td><td>{scene.evaluation[split].psnrDb.toFixed(2)} dB</td></tr>)}</tbody></table>
      <p className={styles.note}>Measured at iteration {scene.evaluation.iteration.toLocaleString("en-US")} on retained predictions. Agreement in appearance is not proof of a physically correct surface.</p>
    </section>
    {views.length > 1 && <RecoveryComparison views={views} />}
    {recovery?.status === "ready" ? <RecoverySummary view={recovery.view} recovery={recovery} onShowRecovery={onShowRecovery} />
      : recovery && <section className={styles.section} aria-label="Image-only camera recovery"><h3>Image-only camera recovery</h3><p className={styles.note}>{recoveryUnavailable(recovery)}</p></section>}
    <details className={styles.disclosure}><summary>Identities</summary><dl className={styles.identityList}>
      <div><dt>Checkpoint</dt><dd><code>{scene.checkpoint.sha256}</code></dd></div>
      <div><dt>Configuration</dt><dd><code>{scene.configuration.sha256}</code></dd></div>
      <div><dt>Archive binding</dt><dd><code>{scene.provenance.bindingSha256}</code></dd></div>
      <div><dt>Browser asset</dt><dd>{assetSha256 ? <><code>{assetSha256}</code><small>Verified in this browser before display</small></> : <small>Not yet verified in this session</small>}</dd></div>
      <div><dt>Archive</dt><dd><code>{scene.provenance.archive}</code></dd></div>
      <div><dt>Camera convention</dt><dd><small>{scene.provenance.cameraConvention}</small></dd></div>
    </dl></details>
    <details className={styles.disclosure}><summary>Limitations</summary><ul className={styles.limitList}>{scene.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></details>
    <details className={styles.disclosure}><summary>Governed native reference renderer</summary>
      <p className={styles.note}>The canonical renderer is a separately governed operation with its own admission and receipts. Browser navigation never starts it. {scene.navigation.reason ?? ""}</p>
      <button type="button" className={styles.secondaryButton} onClick={() => onRetained("reference")}>Open the reference operation</button>
    </details>
  </>;
}

function CameraEvidence({ scene, camera, assetSha256, onRetained, views = [], armId = DRAWN_ARMS[0] }: { scene: ResearchScene; camera: ResearchCamera; assetSha256: string | null; onRetained(view: RetainedView): void; views?: readonly CameraRecoveryView[]; armId?: string }) {
  const standing = cameraStanding(scene, camera), chain = sceneEvidenceChain(scene, camera, assetSha256), photo = researchImageUrl(camera.source);
  const retained = (["residual", "depth", "alpha"] as const).filter(kind => standing.retained.includes(kind));
  return <>
    <h2 className={styles.inspectorTitle}>{splitName(camera)} <span>{camera.label.replace(/^\S+\s/, "")}</span></h2>
    <ul className={styles.chips}><li data-tone={standing.role === "included" ? "recorded" : standing.role === "withheld" ? "neutral" : "unknown"}>{standing.roleLabel}</li><li data-tone="neutral">{standing.poseLabel}</li></ul>
    <figure className={styles.photoCard}>
      {photo ? <img src={photo} alt={`Source photograph ${camera.label}, composited on white`} /> : <div className={styles.photoMissing}>Photograph not available</div>}
      <figcaption><span>Source photograph · {camera.width} × {camera.height}</span>{photo && <a href={photo} target="_blank" rel="noreferrer">Full size <SceneGlyph name="external" size={12} /></a>}</figcaption>
    </figure>
    <section className={styles.section}>
      <h3>Standing</h3>
      <p><strong>{standing.roleLabel}.</strong> {standing.roleDetail}</p>
      <p><strong>{standing.poseLabel}.</strong> {standing.poseDetail}</p>
    </section>
    <CameraRecovery views={views} armId={armId} cameraId={camera.id} />
    <section className={styles.section}>
      <h3>Agreement with the reconstruction</h3>
      {standing.measurement ? <><dl className={styles.statGrid} data-compact="true">
        <div><dt>SSIM</dt><dd>{standing.measurement.ssim.toFixed(4)}</dd></div><div><dt>PSNR</dt><dd>{standing.measurement.psnrDb.toFixed(2)} dB</dd></div><div><dt>nMAE</dt><dd>{standing.measurement.nMAE.toFixed(4)}</dd></div></dl>
        <p className={styles.note}>Historical, iteration {standing.measurement.iteration.toLocaleString("en-US")}, over {standing.measurement.pixelCount.toLocaleString("en-US")} pixels. It describes the retained prediction, not this browser display.</p></>
        : <p className={styles.unknownBlock}><strong>UNKNOWN</strong> No per-camera measurement was retained for this view.</p>}
    </section>
    <section className={styles.section}>
      <h3>Retained historical outputs</h3>
      {standing.retained.includes("prediction") ? <div className={styles.retainedGrid}>
        <button type="button" onClick={() => onRetained("compare")}>Photograph / prediction</button>
        {retained.map(kind => <button key={kind} type="button" onClick={() => onRetained(kind)}>{kind[0].toUpperCase() + kind.slice(1)}</button>)}
      </div> : <p className={styles.note}>None retained for this view; only {scene.cameras.filter(c => researchImageUrl(c.retained?.prediction)).length} views kept their historical outputs.</p>}
    </section>
    <section className={styles.section} aria-label="Evidence chain">
      <h3><SceneGlyph name="chain" size={14} /> Evidence chain</h3>
      <ol className={styles.chain}>{chain.map(step => <li key={step.id} data-status={step.status} data-tier={step.tier}>
        <div className={styles.chainHead}><span className={styles.chainNode} aria-hidden="true" /><strong>{step.label}</strong><span className={styles.chainStatus}>{STATUS_COPY[step.status]}</span></div>
        <p>{step.summary}</p>
        {step.identities.length > 0 && <details className={styles.chainDetails}><summary>Identities</summary><dl>{step.identities.map(id => <div key={id.label}><dt>{id.label}</dt><dd><code title={id.value}>{/^[a-f0-9]{64}$/.test(id.value) ? short(id.value) : id.value}</code></dd></div>)}</dl></details>}
      </li>)}</ol>
    </section>
    <details className={styles.disclosure}><summary>Supplied calibration</summary><dl className={styles.identityList}>
      <div><dt>Camera</dt><dd><code>{camera.id}</code></dd></div>
      <div><dt>Intrinsics K</dt><dd><code>{camera.K.map(n => Number(n.toFixed(3))).join(", ")}</code></dd></div>
      <div><dt>World to camera</dt><dd><code>{camera.w2c.map(n => Number(n.toFixed(4))).join(", ")}</code></dd></div>
      <div><dt>Convention</dt><dd><small>{scene.provenance.cameraConvention}</small></dd></div>
    </dl></details>
  </>;
}
