/**
 * THE LIVE EVALUATION'S TEST FILM, AS A FIXTURE (director context fixes, 2026-11-24).
 *
 * The Director evaluation of deploy 198 built its P1 Film through the app's own routes (`scripts/director-probes.mjs`
 * `setupProjects`): the probe set's brief, which says "About 30 seconds, six shots, two places" while naming three
 * places, a saved target of 180 seconds, 40 Shots added through the shots route in three scenes, and an uploaded opening
 * still on every Shot (no render Run, so its record reads "no recorded Run identity"), no clip, and no planning beyond
 * Film notes ready to run. Every model graded on it repeated the brief's numbers as the film's state or said no stills
 * existed. This rebuilds that Film from the harness's own data (its brief and `builtScaleShots`), read through the real
 * retrieval owner, and P0, the same brief on an empty Film. No store is written.
 */
import { createHash } from "node:crypto";
import { mkProject, mkShot } from "./helpers.mjs";
import { builtScaleShots, loadProbeSet, PROBES_CURRENT } from "../scripts/director-probes.mjs";
import { readDirectorStateRetrieval } from "@/lib/director/project-conversation-server";
import { directorProgramFromReads } from "@/lib/director/film-step-server";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const uuid = (text) => { const h = sha(text); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

const SET = loadProbeSet(PROBES_CURRENT);
/** The probe set's own brief for the test Films, verbatim. */
export const TEST_FILM_BRIEF = SET.projects.P1.create.brief;
/** The probe set's own words for the questions the grades are about. */
export const TEST_FILM_PROBES = Object.freeze(Object.fromEntries(SET.probes.map((probe) => [probe.id, probe.text])));

const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264,
  observedAt: "2026-11-24T16:36:00Z", modelListingReadable: true, memoryPolicy: "studio", memorySwitch: null,
  packages: [{ id: "ltx25-i2v-two-stage-crf12", hostEligible: true, operationalStatus: "sovereign", hostRefusal: null, runtimeRefusal: null, memoryPolicyRequirement: null, missingWeights: [], installed: true }],
  admission: "not-requested", error: null };

const keyRow = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [],
  staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const stageRow = (stage, kind, keys) => ({ stage, kind, applicable: true, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
/* The live P1's stage table: Film notes ready to run, everything after it waiting for it. */
const STAGES = () => [stageRow("film-notes", "film.notes", [keyRow({ status: "ready" })]),
  ...[["film-look", "film.look"], ["film-design-style", "film.design.style"], ["film-design-presence", "film.design.presence"]]
    .map(([stage, kind]) => stageRow(stage, kind, [keyRow({ status: "waiting-upstream", missingSummary: "Film notes" })]))];

/** P1: the brief, a 180-second target, 40 Shots in three scenes, 40 uploaded stills and no clip. */
export async function testFilm({ clips = 0 } = {}) {
  const projectId = uuid("director-context-test-film");
  const shots = builtScaleShots(40).map((row, offset) => ({
    ...mkShot({ id: uuid(`test-film-shot-${offset + 1}`), index: offset + 1, label: row.label, sceneNumber: row.sceneNumber, durationSeconds: row.durationSeconds, prompt: row.prompt,
      keyframe: { filename: `still-${offset + 1}.png`, subfolder: projectId, type: "output" },
      clip: offset < clips ? { filename: `clip-${offset + 1}.mp4`, subfolder: projectId, type: "output" } : null }),
    motionPrompt: row.motionPrompt,
  }));
  const project = { ...mkProject(shots, { brief: TEST_FILM_BRIEF }), id: projectId, name: "Director context fixture P1 built-scale Film", kind: "visual", song: null,
    targetDurationSeconds: 180, castPolicy: "single", treatment: "" };
  const planningStages = STAGES();
  const production = { messages: [], question: null, summary: "",
    state: { planningStages, artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null,
      story: { sourceSha: sha(TEST_FILM_BRIEF), proposal: null, adoption: null, adoptedProposal: null, stale: false },
      production: { shots: shots.map((shot) => ({ id: shot.id, index: shot.index, label: shot.label, still: shot.keyframe, stillRunId: null, clip: shot.clip, clipRunId: null })),
        stillCount: 40, clipCount: clips, nextStep: "Run Film notes from your brief." } } };
  /* Uploaded stills: their bytes are read, and there is no Run behind them (the owner's own "no recorded Run identity"). */
  production.state.retrieval = await readDirectorStateRetrieval(project, production, {
    identify: async (ref) => ({ sha256: sha(`${ref.subfolder}/${ref.filename}`), byteLength: 2048 }),
    receipt: () => { throw new Error("an uploaded still has no Run receipt to read"); },
    manualClipReview: () => null, jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [],
  });
  const program = directorProgramFromReads(project, [], { staleSketchPanelIds: [], planningStages, planningBuild: null, planningError: null });
  return { project, production, program };
}

/** The pack input for one question on the test Film, as the conversation builds it on the Spark. */
export function testFilmInput(film, message, { focusShot = null, turns = [] } = {}) {
  return { project: film.project, production: film.production, productionSummary: film.production.summary, program: film.program, focusShot, turns, message, hardwareProfileId: "dgx-spark" };
}

/** P0: the same brief on an empty Film with a 180-second target, before any story. */
export function emptyTestFilm() {
  const project = { ...mkProject([], { brief: TEST_FILM_BRIEF }), id: uuid("director-context-empty-film"), name: "Director context fixture P0 empty Film", kind: "visual", song: null,
    targetDurationSeconds: 180, castPolicy: "single", treatment: "" };
  return { project };
}
