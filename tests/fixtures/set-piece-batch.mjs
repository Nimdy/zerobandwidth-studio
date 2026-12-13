/**
 * A SET PIECE AS THE RENDER BATCH SEES IT (MEASURED_REFERENCE §8bw): an opening
 * shot on the bridge lane and the derived landing after it, each built from a
 * planned panel, and a batch loop driven with fakes that RECORD what it did.
 *
 * The fakes stand in for the three things the loop calls (`RenderBatchDependencies`):
 * a stage Run draws its still or its clip instantly and says so; the Director's
 * bind edits the opening's still only once that still exists (refusing, naming
 * the opening, as `bindDirectorStills` does); the gates are no-ops, and the clip
 * checks record whether the loop called the take an event bridge. Everything
 * else -- the order, the waits, the releases, the counts -- is the real loop.
 */
import { randomUUID } from "node:crypto";
import { CAST_NAME, design, spec, timing } from "./director-design-fixtures.mjs";
import { ref } from "../helpers.mjs";

const compose = await import("@/lib/projects/planning/compose-panel");

export const SET_PIECE_LANDING = Object.freeze({
  change: "A column of white-hot light now bursts up out of the round steel wheel head into the ceiling.",
  keeps: ["the workbench", "the shelf", "the window"],
});

function plannedPanel(id, order, planExtra = {}, fields = {}) {
  const result = compose.composeDirectorPanel({
    spec: spec(fields), design: design(), timing: timing(), artifactId: "artifact-set-piece", runSeed: 7, mode: "director", castNames: [CAST_NAME],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return {
    id, order, subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null,
    createdAt: "2026-09-26T00:00:00.000Z", updatedAt: "2026-09-26T00:00:00.000Z",
    ...result.panel,
    plan: {
      ...result.panel.plan,
      frame: spec(fields).frame,
      motion: { subject: null, envStems: [], move: "push-in", destination: "the pumps", layers: [] },
      lane: "i2v",
      ...planExtra,
    },
  };
}

/**
 * The project: the opening (a bridge, shot-a) and its landing (shot-b), with no
 * stills yet. `derived: false` makes the second shot an ordinary drawn landing,
 * which the batch walks landings-first as before.
 */
export function setPieceProject({ derived = true } = {}) {
  const openingPanel = plannedPanel("panel-a", 0, { lane: "bridge" });
  const landingPanel = plannedPanel("panel-b", 1, derived ? { landing: SET_PIECE_LANDING } : {}, { slot: 1 });
  const shot = (fields) => ({
    prompt: "The forecourt.", seed: 11, width: 1024, height: 576, castMemberIds: [], stillEngine: null,
    status: "draft", stage: "idle", keyframe: null, keyframeRunId: null, clip: null, clipRunId: null,
    method: "i2v", motionEngine: "ltx", durationSeconds: 8.28, sceneNumber: 1, ...fields,
  });
  return {
    id: `set-piece-${randomUUID()}`,
    name: "Set piece",
    ltxPackageId: null,
    shots: [
      shot({ id: "shot-a", index: 0, label: "Opening", storyboardPanelId: "panel-a", ltxPackageId: "ltx25-i2v-bridge" }),
      shot({ id: "shot-b", index: 1, label: "Landing", storyboardPanelId: "panel-b" }),
    ],
    storyboardBoard: { panels: [openingPanel, landingPanel], casting: [] },
  };
}

/**
 * The fakes. `failStill` names a shot whose still Run fails. The returned
 * `steps` is the loop's order: "keyframe:<shot>", "bind:<shot>", "clip:<shot>".
 */
export function recordingDependencies(project, { failStill = null } = {}) {
  const steps = [];
  const eventBridge = {};
  const activity = [];
  const binds = [];
  const byId = (shotId) => project.shots.find((candidate) => candidate.id === shotId);
  const deps = {
    getProject: async () => structuredClone(project),
    runStage: async (_batchId, shotId, stage) => {
      steps.push(`${stage}:${shotId}`);
      if (stage === "keyframe" && shotId === failStill) return { ok: false, runId: null };
      const shot = byId(shotId);
      if (stage === "keyframe") Object.assign(shot, { keyframe: ref(`${shotId}-still.png`, "keyframes"), keyframeRunId: `run-${shotId}`, stage: "keyframe_ready", status: "completed" });
      else Object.assign(shot, { clip: ref(`${shotId}-clip.mp4`, "video"), clipRunId: `clip-${shotId}`, stage: "done", status: "completed" });
      return { ok: true, runId: `${stage}-${shotId}` };
    },
    bindDirectorStills: async (_projectId, options) => {
      const shotId = options.shotIds?.[0];
      steps.push(`bind:${shotId}`);
      const opening = byId("shot-a");
      const outcome = opening.keyframe
        ? { shotId, label: byId(shotId).label, outcome: "bound" }
        : { shotId, label: byId(shotId).label, outcome: "refused", reason: "This panel is a landing, an edit of the still of “Opening”, which has no still drawn by a Run yet.", awaitingShotId: "shot-a" };
      binds.push(outcome);
      if (outcome.outcome === "bound") {
        const content = { version: 1, exactInstruction: "bound", inputs: [], treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "" };
        byId(shotId).stillDirection = { ...content, revision: "0".repeat(64), acceptedAt: "2026-09-26T00:00:00.000Z" };
      }
      return { projectId: project.id, bound: outcome.outcome === "bound" ? 1 : 0, alreadyBound: 0, skipped: 0, refused: outcome.outcome === "refused" ? 1 : 0, shots: [outcome] };
    },
    gateKeyframe: async () => {},
    clipChecks: async (_batchId, _projectId, shotId, clipRun, options) => {
      eventBridge[shotId] = options.eventBridge;
      return clipRun.ok;
    },
    logActivity: async (_projectId, _kind, message) => { activity.push(message); },
    hardwareProfileId: () => "dgx-spark",
  };
  return { deps, steps, eventBridge, activity, binds };
}
