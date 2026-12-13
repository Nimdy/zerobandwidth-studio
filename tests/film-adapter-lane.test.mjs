/**
 * A FILM SHOT RENDERS WITH ITS CAST MEMBER'S TRAINED ADAPTER (2026-11-20, #181 Phase 9).
 *
 * The owner: "Bandwidth trained Lora only this is why we are using Lora training her trigger word is bndwdth".
 * Behaviour, end to end without a GPU:
 *
 *   1. THE RULE (`filmShotAdapterLane`): one cast member in frame with exactly one `available` adapter renders on the
 *      adapter lane at strength 1, with the trigger as the subject of the motion words; a candidate, retired or revoked
 *      adapter, two people, nobody, an uncast figure, a subject line that does not open on her, or the switch off all
 *      render on the two-stage lane.
 *   2. THE WORDS: film-panel@8 composes "bndwdth walks…" in place of "She walks…", records the adapter beside the
 *      exact words, and every earlier composer recomposes byte for byte; a recorded proposal recomposes from its own
 *      snapshot, and the build pins the adapter lane from the recorded draft.
 *   3. THE EVIDENCE: the Run's current inputs carry the adapter's identity, exactly on the adapter lane and only with
 *      its trigger in the words; the receipt accepts the Run's composed manifest only in its exact shape.
 *   4. THE DRIFT: a queued adapter Run whose adapter was retired, revoked, unregistered or replaced on the shot is stale.
 *
 * Break-tested 2026-11-20 on the Spark, each restored; every mutation failed its own test at the assertion named:
 *   - the rule's `state === "available"` filter removed: a candidate is chosen (the rule test's state loop);
 *   - film-compose's `>= film-panel@8` gate made `>= 0`: @7 reads the adapters (the earlier-composer test);
 *   - film-board-types' trigger-is-the-subject check removed: a draft whose words do not open on the trigger parses;
 *   - the build's `filmShotAdapterPackageId` replaced by the two-stage id: the built shot is not on the adapter lane;
 *   - the Motion step's "adapter lane without a recorded adapter" refusal removed: nothing is refused;
 *   - run-evidence's adapter-iff-lane check and, separately, its trigger check removed: the Run is admitted;
 *   - the receipt's composed-manifest branch removed: the Run's composed manifest is no longer accepted;
 *   - the compile's `state !== "available"` check removed: a retired adapter composes;
 *   - the drift check's trained-adapter block disabled: a revoked or replaced adapter reports no drift.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { filmShotAdapterLane, filmTriggerAsSubject, filmShotAdapterPackageId, FILM_ADAPTER_STRENGTH } from "../lib/projects/film-adapter-lane.ts";
import { composeFilmScene } from "../lib/projects/planning/film-compose.ts";
import { compileFilmScenePlan, compileFilmShotPlan } from "../lib/projects/planning/film-plan.ts";
import { createFilmShotProposal, readFilmShotProposal, composeRecordedFilmShotProposal } from "../lib/projects/planning/film-shot-proposal.ts";
import { parseFilmPanelMetadata } from "../lib/projects/film-board-types.ts";
import { planStoryboardShots } from "../lib/projects/storyboard-shot-plan.ts";
import { filmMotionAdapter } from "../lib/director/film-motion-step.ts";
import { filmPlanFixture, sceneProposal, shotProposal } from "./film-plan-fixture.mjs";
import { filmBoardApprovalFixture } from "./film-board-approval-fixture.mjs";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const { createServerOwnedLtxReferenceChaosIntent, createServerOwnedLtxReferenceRunFacts } = await import("@/lib/projects/run-evidence");
const { createLtxReferenceJobSnapshot, ltxReferenceSnapshotDivergence } = await import("@/lib/projects/ltx-reference-snapshot");
const { ltxReferenceOutputPrefix } = await import("@/lib/projects/ltx-reference-contract");
const { acceptedLtxModelManifestForVerification, isAcceptedLtxRunModelManifest } = await import("@/lib/receipts/ltx-accepted-packages");
const { composeShotAdapterModelManifest } = await import("@/lib/projects/ltx-shot-adapter-manifest-server");
const { LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST, LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS } = await import("@/lib/comfy/ltx25-i2v-two-stage-adapter-package");
const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");
const fs = await import("node:fs");
const { createHash } = await import("node:crypto");

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const ADAPTER = "d263604e" + "a".repeat(56);
const OTHER = "9ec26806" + "b".repeat(56);
const ADAPTER_LANE = "ltx25-i2v-two-stage-adapter";
const TWO_STAGE = "ltx25-i2v-two-stage";
const her = (state = "available", sha256 = ADAPTER) => ({ characterId: "person-1", sha256, subject: "Bandwidth", trigger: "bndwdth", state });
const SHE = { pronoun: "she", form: "a woman" };
const CAST = { kind: "cast", characterId: "person-1" };

/* ------------------------------------------------------------------------------------------------------ 1. the rule */

test("the rule: one cast member with exactly one available adapter renders on the adapter lane at strength 1, the trigger as the subject", () => {
  const lane = filmShotAdapterLane({ presence: CAST, person: SHE, subjectLine: "She walks to the steel door.", adapters: [her()] });
  assert.equal(lane.packageId, ADAPTER_LANE);
  assert.deepEqual(lane.adapter, { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 });
  assert.equal(FILM_ADAPTER_STRENGTH, 1);
  assert.equal(lane.subject, "bndwdth walks to the steel door.");
  assert.equal(lane.reason, null);
  /* A cast member at a distance is still the one person in frame. */
  assert.equal(filmShotAdapterLane({ presence: { kind: "cast-distant", characterId: "person-1" }, person: SHE, subjectLine: "The woman walks away along the track.", adapters: [her()] }).packageId, ADAPTER_LANE);
});

test("the rule: candidate, retired and revoked adapters, two people, nobody, an uncast figure and the switch off all stay on the two-stage lane", () => {
  const subjectLine = "She walks to the steel door.";
  for (const state of ["candidate", "retired", "revoked"]) {
    const lane = filmShotAdapterLane({ presence: CAST, person: SHE, subjectLine, adapters: [her(state)] });
    assert.equal(lane.packageId, TWO_STAGE, state);
    assert.equal(lane.adapter, null, state);
    assert.match(lane.reason, /none is finalized/, state);
  }
  const ensemble = { kind: "ensemble", members: [{ characterId: "person-1" }, { characterId: "person-2" }] };
  for (const presence of [ensemble, { kind: "none" }, { kind: "anonymous", what: "a woman" }]) {
    const lane = filmShotAdapterLane({ presence, person: SHE, subjectLine, adapters: [her()] });
    assert.deepEqual([lane.packageId, lane.adapter, lane.reason], [TWO_STAGE, null, null], presence.kind);
  }
  assert.equal(filmShotAdapterLane({ presence: CAST, person: SHE, subjectLine, adapters: [her()], enabled: false }).packageId, TWO_STAGE, "the switch");
  assert.equal(filmShotAdapterLane({ presence: { kind: "cast", characterId: "person-2" }, person: SHE, subjectLine, adapters: [her()] }).adapter, null, "another cast member's adapter is not hers");
  const two = filmShotAdapterLane({ presence: CAST, person: SHE, subjectLine, adapters: [her(), her("available", OTHER)] });
  assert.equal(two.adapter, null);
  assert.match(two.reason, /2 finalized adapters/);
});

test("the trigger replaces only the person the subject line opens on; a line that opens on anything else keeps her off the adapter", () => {
  assert.equal(filmTriggerAsSubject("She walks to the gate, and she turns.", "bndwdth", SHE), "bndwdth walks to the gate, and she turns.");
  assert.equal(filmTriggerAsSubject("The woman turns from the window.", "bndwdth", SHE), "bndwdth turns from the window.");
  assert.equal(filmTriggerAsSubject("A woman turns from the window.", "bndwdth", SHE), "bndwdth turns from the window.");
  assert.equal(filmTriggerAsSubject("Snow drifts past her as she looks up.", "bndwdth", SHE), null);
  assert.equal(filmTriggerAsSubject("She's at the gate.", "bndwdth", SHE), null, "a contraction is not a subject to replace");
  assert.equal(filmTriggerAsSubject("They walk to the gate.", "bndwdth", { pronoun: "they", form: "a person" }), null, "a singular trigger cannot take a plural verb");
  assert.equal(filmTriggerAsSubject("Shelves line the wall.", "bndwdth", SHE), null, "a word that only begins with the pronoun");
  const lane = filmShotAdapterLane({ presence: CAST, person: SHE, subjectLine: "Snow drifts past her as she looks up.", adapters: [her()] });
  assert.equal(lane.packageId, TWO_STAGE);
  assert.match(lane.reason, /does not open on Bandwidth/);
});

/* ------------------------------------------------------------------------------------------------------ 2. the words */

function shotsFor(change = () => {}) {
  const material = filmPlanFixture();
  material.presence.people[0] = { ...material.presence.people[0], form: "a woman", pronoun: "she" };
  const proposal = shotProposal(material);
  for (const shot of proposal.shots) shot.visual = { ...shot.visual, words: "A woman stands beside the steel door.", action: "She waits.",
    motion: { subject: "She walks slowly to the steel door and rests a hand on it.", envStems: ["Dust drifts through the lamplight."], move: "push-in", destination: "steel door" } };
  change(material, proposal);
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  return { material, scenePlan, shots: good(compileFilmShotPlan(proposal, scenePlan, material)) };
}

test("film-panel@8 composes the trigger as the subject of the exact motion words and records the adapter beside them", () => {
  const f = shotsFor();
  const result = good(composeFilmScene({ ...f, artifactId: "film-artifact", runSeed: 70707, names: ["Bandwidth"], trainedAdapters: [her()], composerVersion: "film-panel@8" }));
  const [first] = result.shots;
  assert.equal(first.motionInstruction, "bndwdth walks slowly to the steel door and rests a hand on it. Dust drifts through the lamplight. The view pushes slowly in toward the steel door.");
  /* @9 (§8dd) keeps the trigger and the adapter, and leaves out only the push-in: she is in frame. */
  const [now] = good(composeFilmScene({ ...f, artifactId: "film-artifact", runSeed: 70707, names: ["Bandwidth"], trainedAdapters: [her()] })).shots;
  assert.equal(now.motionInstruction, "bndwdth walks slowly to the steel door and rests a hand on it. Dust drifts through the lamplight.");
  assert.deepEqual(now.adapter, first.adapter);
  assert.equal(now.panel.film.draftInstructions.composerVersion, "film-panel@14");
  assert.ok(parseFilmPanelMetadata(now.panel.film), "the board's reader accepts an @9 record with its adapter");
  assert.deepEqual(first.adapter, { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 });
  assert.deepEqual(first.panel.film.draftInstructions, { version: 1, composerVersion: "film-panel@8", still: first.stillInstruction, motion: first.motionInstruction, adapter: first.adapter });
  assert.ok(parseFilmPanelMetadata(first.panel.film), "the board's reader accepts the recorded adapter");
  assert.ok(result.notes.some((note) => note.code === "trained-adapter" && note.message.includes("bndwdth")));
  assert.equal(first.panel.plan.motion.subject, "She walks slowly to the steel door and rests a hand on it.", "the planner's line stays the planner's; only the composed words name her by the trigger");
  assert.equal(filmShotAdapterPackageId(first.panel.film.draftInstructions), ADAPTER_LANE);
  /* The board reader holds the record to the words: an adapter whose trigger is not their subject is malformed. */
  assert.equal(parseFilmPanelMetadata({ ...first.panel.film, draftInstructions: { ...first.panel.film.draftInstructions, motion: "She walks." } }), null);
  assert.equal(parseFilmPanelMetadata({ ...first.panel.film, draftInstructions: { ...first.panel.film.draftInstructions, composerVersion: "film-panel@7" } }), null);
});

test("without an available adapter, and under every earlier composer, the words are exactly what they were", () => {
  const f = shotsFor();
  const base = { ...f, artifactId: "film-artifact", runSeed: 70707, names: ["Bandwidth"] };
  const at7 = good(composeFilmScene({ ...base, composerVersion: "film-panel@7" }));
  const at7WithAdapter = good(composeFilmScene({ ...base, composerVersion: "film-panel@7", trainedAdapters: [her()] }));
  assert.deepEqual(at7WithAdapter, at7, "an earlier composer never reads the adapters, so a recorded proposal recomposes byte for byte");
  assert.equal(at7.shots[0].motionInstruction, "She walks slowly to the steel door and rests a hand on it. Dust drifts through the lamplight. The view pushes slowly in toward the steel door.");
  assert.equal(Object.hasOwn(at7.shots[0].panel.film.draftInstructions, "adapter"), false);
  for (const trainedAdapters of [undefined, [], [her("candidate")], [her("retired")], [her("revoked")]]) {
    const at8 = good(composeFilmScene({ ...base, trainedAdapters, composerVersion: "film-panel@8" }));
    assert.deepEqual(at8.shots.map((shot) => shot.motionInstruction), at7.shots.map((shot) => shot.motionInstruction), JSON.stringify(trainedAdapters));
    assert.equal(at8.shots.every((shot) => shot.adapter === null && !Object.hasOwn(shot.panel.film.draftInstructions, "adapter")), true);
    assert.equal(at8.shots.every((shot) => filmShotAdapterPackageId(shot.panel.film.draftInstructions) === TWO_STAGE), true);
  }
});

test("a subject line the composer drops takes its trigger with it, and the shot keeps the two-stage lane", () => {
  /* "camera" is a forbidden motion word: the composed clip words leave the whole subject line out. */
  const f = shotsFor((_m, p) => { for (const shot of p.shots) shot.visual.motion = { ...shot.visual.motion, subject: "She walks past the camera to the steel door." }; });
  const result = good(composeFilmScene({ ...f, artifactId: "film-artifact", runSeed: 70707, names: [], trainedAdapters: [her()] }));
  assert.equal(result.shots[0].adapter, null);
  assert.doesNotMatch(result.shots[0].motionInstruction, /bndwdth/);
  assert.ok(result.notes.some((note) => note.code === "trained-adapter-not-used"));
});

test("a recorded proposal keeps its adapter snapshot, recomposes byte for byte, and its board panel builds on the adapter lane", () => {
  const f = shotsFor();
  const context = { runSeed: 7, names: ["Bandwidth"], wardrobeReferenceSha256ByCharacter: {}, trainedAdapters: [her()] };
  const proposal = good(createFilmShotProposal(f.shots, f.scenePlan, f.material, context));
  assert.deepEqual(proposal.preview.trainedAdapters, [her()]);
  assert.ok(proposal.preview.shots.every((shot) => shot.motionInstruction.startsWith("bndwdth ") && shot.adapter?.sha256 === ADAPTER));
  assert.deepEqual(good(readFilmShotProposal(proposal, f.scenePlan, f.material)), proposal);
  /* The snapshot is the composer's input: the same proposal with the adapter now retired is not this proposal. */
  const retired = structuredClone(proposal); retired.preview.trainedAdapters[0].state = "retired";
  assert.equal(readFilmShotProposal(retired, f.scenePlan, f.material).ok, false);
  /* A proposal recorded without one recomposes without one. */
  const plain = good(createFilmShotProposal(f.shots, f.scenePlan, f.material, { runSeed: 7, names: ["Bandwidth"], wardrobeReferenceSha256ByCharacter: {} }));
  assert.equal(Object.hasOwn(plain.preview, "trainedAdapters"), false);
  assert.ok(plain.preview.shots.every((shot) => shot.motionInstruction.startsWith("She walks") && !Object.hasOwn(shot, "adapter")));

  const project = filmBoardApprovalFixture(), panels = [];
  for (const shot of good(composeRecordedFilmShotProposal(proposal, f.scenePlan, f.material, "accepted-0")).shots) {
    panels.push({ ...project.storyboardBoard.panels[0], ...shot.panel, id: `panel-${panels.length}`, order: panels.length });
  }
  project.storyboardBoard.panels = panels;
  const built = planStoryboardShots({ board: project.storyboardBoard, characters: [], castLimit: 2 }).shots;
  assert.ok(built.length > 0);
  for (const shot of built) {
    assert.equal(shot.ltxPackageId, ADAPTER_LANE, "the build pins the lane the recorded draft names");
    assert.ok(shot.motionPrompt.startsWith("bndwdth walks"));
    assert.deepEqual(shot.film.draftInstructions.adapter, { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 });
  }
});

test("the Motion step names the adapter beside the words, and refuses what admission refuses", () => {
  const recorded = { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 };
  const film = { draftInstructions: { adapter: recorded } };
  const words = "bndwdth walks to the steel door.";
  assert.deepEqual(filmMotionAdapter({ ltxPackageId: ADAPTER_LANE, film }, words), { adapter: recorded, refused: null });
  assert.match(filmMotionAdapter({ ltxPackageId: ADAPTER_LANE }, words).refused, /not composed for a trained adapter/);
  assert.match(filmMotionAdapter({ ltxPackageId: TWO_STAGE, film }, words).refused, /not on the trained-adapter lane/);
  assert.match(filmMotionAdapter({ ltxPackageId: ADAPTER_LANE, film }, "She walks to the steel door.").refused, /no longer carry “bndwdth”/);
  assert.deepEqual(filmMotionAdapter({ ltxPackageId: TWO_STAGE }, "She walks."), { adapter: null, refused: null });
});

/* --------------------------------------------------------------------------------------------------- 3. the evidence */

const PROJECT_ID = "project-a", SHOT_ID = "shot-a";
const PROMPT = "bndwdth walks to the steel door. The view pushes slowly in toward the steel door.";
const EVIDENCE = { role: "subject-adapter", sha256: ADAPTER, byteLength: 654_000_000, loraName: `cockpit/${ADAPTER}.safetensors`, strength: 1, subject: "Bandwidth", trigger: "bndwdth", state: "available", engineFamily: "ltx25-22b" };

function currentRun(overrides = {}) {
  const prompt = overrides.prompt ?? PROMPT;
  const { adapter, ...rest } = overrides;
  return {
    workflowPackageId: ADAPTER_LANE,
    runId: "22222222-2222-4222-8222-222222222222",
    recordedAt: "2026-11-20T12:05:00.000Z",
    projectId: PROJECT_ID, shotId: SHOT_ID, prompt,
    referenceImage: "ltx_reference_run.png", seed: 43, outputPrefix: "video/project-a/shot-a_ltx_reference",
    frozenReferenceSha256: "a".repeat(64), frozenReferenceByteLength: 12_345,
    promptAuthorship: exactPromptAuthorshipEvidence({ projectId: PROJECT_ID, shotId: SHOT_ID, prompt }),
    ...(adapter === null ? {} : { adapter: adapter ?? EVIDENCE }),
    ...rest,
  };
}

test("the Run's evidence carries the adapter's identity exactly on the adapter lane, and only with its trigger in the words", () => {
  const facts = createServerOwnedLtxReferenceRunFacts(currentRun());
  assert.deepEqual(facts.currentInputs.adapter, EVIDENCE);
  assert.equal(facts.recipeIdentity.id, "ltx25-i2v-two-stage-adapter-reference");
  assert.equal(facts.currentInputs.workflowPackage.artifactId, ADAPTER_LANE);
  const intent = createServerOwnedLtxReferenceChaosIntent({ current: currentRun() });
  assert.deepEqual(intent.currentInputs.adapter, EVIDENCE, "the durable intent keeps it");
  assert.throws(() => createServerOwnedLtxReferenceRunFacts(currentRun({ adapter: null })), /malformed/, "the adapter lane without its adapter");
  assert.throws(() => createServerOwnedLtxReferenceRunFacts(currentRun({ workflowPackageId: TWO_STAGE })), /malformed/, "an adapter on a lane that loads none");
  assert.throws(() => createServerOwnedLtxReferenceRunFacts(currentRun({ prompt: "She walks to the steel door." })), /malformed/, "words without its trigger");
  for (const bad of [{ state: "retired" }, { loraName: `cockpit/${OTHER}.safetensors` }, { strength: 0 }, { trigger: "" }, { extra: 1 }]) {
    assert.throws(() => createServerOwnedLtxReferenceRunFacts(currentRun({ adapter: { ...EVIDENCE, ...bad } })), /malformed/, JSON.stringify(bad));
  }
  assert.equal(Object.hasOwn(createServerOwnedLtxReferenceRunFacts(currentRun({ workflowPackageId: TWO_STAGE, adapter: null, prompt: "She walks." })).currentInputs, "adapter"), false);
});

function sourceOf(file) {
  const raw = fs.readFileSync(`templates/${file}`);
  return { graph: JSON.parse(raw.toString("utf8")), rawSha256: createHash("sha256").update(raw).digest("hex") };
}

test("the receipt accepts the Run's composed manifest only in its exact shape, and the worker can resolve it from its verification", () => {
  const source = sourceOf(`${ADAPTER_LANE}.json`);
  const built = buildLtxReference(source.graph, source.rawSha256,
    { prompt: PROMPT, negativePrompt: "", referenceImageName: "ltx_reference_run.png", seed: 43, outputPrefix: "video/p/s", adapterLoraName: EVIDENCE.loraName, adapterStrength: 1 },
    { width: 1920, height: 1088, fps: 24, durationSeconds: 5 }, {}, ADAPTER_LANE);
  const resolve = (sha256) => (sha256 === ADAPTER ? { sha256, byteLength: EVIDENCE.byteLength, state: "available", engineFamily: "ltx25-22b" } : null);
  const composed = composeShotAdapterModelManifest({ baseManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST, adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
    sourceWorkflow: source.graph, workflow: built.workflow, adapter: EVIDENCE, resolve });
  assert.deepEqual(composed.artifacts.at(-1), { role: "subject-adapter", locator: `loras/${EVIDENCE.loraName}`, byteLength: EVIDENCE.byteLength, sha256: ADAPTER,
    uses: [{ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }] });
  assert.equal(isAcceptedLtxRunModelManifest(ADAPTER_LANE, composed), true);
  assert.equal(isAcceptedLtxRunModelManifest(ADAPTER_LANE, LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST), false, "its pinned rows alone leave node 2201's file unpinned");
  assert.equal(isAcceptedLtxRunModelManifest(TWO_STAGE, composed), false, "no other package carries an adapter row");
  assert.equal(isAcceptedLtxRunModelManifest(TWO_STAGE, LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST), true, "the two-stage lane's own check is unchanged");
  const mislabelled = structuredClone(composed); mislabelled.artifacts.at(-1).locator = `loras/cockpit/${OTHER}.safetensors`;
  assert.equal(isAcceptedLtxRunModelManifest(ADAPTER_LANE, mislabelled), false, "an adapter file's name is its digest");
  /* What the worker holds is the verification; the composed manifest is rebuilt from its rows and its claimed hash. */
  const verification = { manifestSha256: composed.manifestSha256, verifiedAt: "2026-11-20T12:06:00.000Z",
    artifacts: composed.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })) };
  assert.deepEqual(acceptedLtxModelManifestForVerification(verification), JSON.parse(JSON.stringify(composed)));
  assert.equal(acceptedLtxModelManifestForVerification({ ...verification, manifestSha256: "f".repeat(64) }), null);
  /* The compile refuses an adapter the registry no longer holds available, or whose bytes differ from the admitted ones. */
  assert.throws(() => composeShotAdapterModelManifest({ baseManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST, adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
    sourceWorkflow: source.graph, workflow: built.workflow, adapter: EVIDENCE, resolve: (sha256) => ({ ...resolve(sha256), state: "retired" }) }), /retired/);
  assert.throws(() => composeShotAdapterModelManifest({ baseManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST, adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
    sourceWorkflow: source.graph, workflow: built.workflow, adapter: EVIDENCE, resolve: (sha256) => ({ ...resolve(sha256), byteLength: 1 }) }), /differ/);
});

/*
 * THE OPTED-IN SPARK SAVES AN ADAPTER SHOT AT CRF 12, LIKE THE REST OF ITS FILM (2026-11-20). The live Spark runs with
 * COCKPIT_ENCODE_PROFILE=spark-master, where every two-stage Film clip executes `ltx25-i2v-two-stage-crf12`; an adapter
 * shot must execute its lane's own revision there, not the CRF-23 lane beside them, and that revision must be held to
 * every adapter rule the lane is (`ltxPackageBindsAdapter` answers for the lane a package renders).
 *
 * Break-tested 2026-11-20 on the Spark, each restored: removing the adapter lane from LTX_MASTER_ENCODE_REVISION_BY_LANE
 * resolves the adapter shot to the CRF-23 lane (the first resolve assertion fails: 'ltx25-i2v-two-stage-adapter' where
 * '-crf12' is expected); making `ltxPackageBindsAdapter` answer for the lane id alone makes the revision no adapter
 * package (the `ltxPackageBindsAdapter(CRF12)` assertion fails), which every adapter gate (evidence, compile, receipt)
 * reads.
 */
test("on the Spark with spark-master, an adapter shot executes the adapter lane's CRF-12 revision, held to every adapter rule", async () => {
  const CRF12 = "ltx25-i2v-two-stage-adapter-crf12";
  const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
  const { resolveRunLtxPackageId } = await import("@/lib/projects/ltx-run-package");
  const { ltxPackageBindsAdapter, ltxPackageLane, resolveLtxPackageId } = await import("@/lib/comfy/ltx-package-selection");
  const { ltxReferenceSlots } = await import("@/lib/comfy/ltx-reference-lane");
  const recorded = { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 };
  const lane = filmShotAdapterPackageId({ adapter: recorded });
  assert.equal(lane, ADAPTER_LANE, "the build pins the lane; the machine picks its revision");
  const saved = { profile: process.env.COCKPIT_HARDWARE_PROFILE, encode: process.env.COCKPIT_ENCODE_PROFILE };
  try {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
    process.env.COCKPIT_ENCODE_PROFILE = "spark-master";
    resetRuntimePolicyCache();
    assert.equal(resolveRunLtxPackageId({ shotPackageId: lane }), CRF12, "an adapter shot saves at CRF 12 on the opted-in Spark");
    assert.equal(resolveRunLtxPackageId({ shotPackageId: TWO_STAGE }), "ltx25-i2v-two-stage-crf12", "as the film's other shots do");
    assert.equal(resolveRunLtxPackageId({ shotPackageId: lane, admittedPackageId: CRF12 }), CRF12, "a Run admitted on it compiles on it");
    delete process.env.COCKPIT_ENCODE_PROFILE;
    assert.equal(resolveRunLtxPackageId({ shotPackageId: lane }), lane, "no switch: the lane itself, as for every lane");
  } finally {
    if (saved.profile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE; else process.env.COCKPIT_HARDWARE_PROFILE = saved.profile;
    if (saved.encode === undefined) delete process.env.COCKPIT_ENCODE_PROFILE; else process.env.COCKPIT_ENCODE_PROFILE = saved.encode;
    resetRuntimePolicyCache();
  }
  assert.equal(resolveLtxPackageId({ shotPackageId: lane, hardwareProfileId: "rtx5090", masterEncode: "crf12" }), lane, "never on another machine");
  assert.equal(ltxPackageLane(CRF12), lane);
  assert.equal(ltxPackageBindsAdapter(CRF12), true);
  assert.equal(ltxPackageBindsAdapter("ltx25-i2v-two-stage-crf12"), false);
  /* The revision's Run carries the adapter exactly as the lane's does, and is refused without it. */
  const facts = createServerOwnedLtxReferenceRunFacts(currentRun({ workflowPackageId: CRF12 }));
  assert.deepEqual(facts.currentInputs.adapter, EVIDENCE);
  assert.equal(facts.recipeIdentity.id, "ltx25-i2v-two-stage-adapter-crf12-reference");
  assert.throws(() => createServerOwnedLtxReferenceRunFacts(currentRun({ workflowPackageId: CRF12, adapter: null })), /malformed/);
  /* It binds the adapter slots and refuses without them, like the lane. */
  const params = { prompt: PROMPT, negativePrompt: "", referenceImageName: "ltx_reference_run.png", seed: 43, outputPrefix: "video/p/s" };
  const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };
  assert.throws(() => ltxReferenceSlots(params, timing, {}, CRF12), /requires slot "adapter"/);
  const source = sourceOf(`${CRF12}.json`);
  const built = buildLtxReference(source.graph, source.rawSha256, { ...params, adapterLoraName: EVIDENCE.loraName, adapterStrength: 1 }, timing, {}, CRF12);
  assert.equal(built.workflow["2201"].inputs.lora_name, EVIDENCE.loraName);
  assert.equal(built.workflow["1001"].inputs["codec.encoding.crf"], 12);
  /* Its receipt accepts the Run's composed manifest, and not the bare pinned rows. */
  const resolve = (sha256) => (sha256 === ADAPTER ? { sha256, byteLength: EVIDENCE.byteLength, state: "available", engineFamily: "ltx25-22b" } : null);
  const composed = composeShotAdapterModelManifest({ baseManifest: LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST, adapterSlots: LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
    sourceWorkflow: source.graph, workflow: built.workflow, adapter: EVIDENCE, resolve });
  assert.equal(isAcceptedLtxRunModelManifest(CRF12, composed), true);
  assert.equal(isAcceptedLtxRunModelManifest(CRF12, LTX25_I2V_TWO_STAGE_ADAPTER_MODEL_MANIFEST), false);
  /* A stored revision pin is the adapter lane to the Motion step too. */
  assert.deepEqual(filmMotionAdapter({ ltxPackageId: CRF12, film: { draftInstructions: { adapter: recorded } } }, PROMPT), { adapter: recorded, refused: null });
});

/* ------------------------------------------------------------------------------------------------------ 4. the drift */

function adapterSnapshot() {
  const recorded = { sha256: ADAPTER, subject: "Bandwidth", trigger: "bndwdth", strength: 1 };
  const shot = { ...mkShot({ id: SHOT_ID, keyframe: ref("keyframe.png", "keyframes"), durationSeconds: 5.04 }), label: "Bandwidth at the door",
    prompt: "A woman stands beside the steel door.", motionPrompt: PROMPT, seed: 43, method: "motion", ltxPackageId: ADAPTER_LANE,
    film: { draftInstructions: { version: 1, composerVersion: "film-panel@8", still: "A woman stands beside the steel door.", motion: PROMPT, adapter: recorded } } };
  const project = { ...mkProject([shot], { slug: "music-video" }), id: PROJECT_ID };
  const frozen = { filename: "ltx_reference_run.png", subfolder: "", type: "input" };
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current: currentRun({ outputPrefix: ltxReferenceOutputPrefix(project, shot) }) });
  const snapshot = createLtxReferenceJobSnapshot(project, shot, { sha256: "a".repeat(64), byteLength: 12_345 }, frozen, evidence);
  return { project, shot, snapshot, recorded };
}

test("a queued adapter Run is stale when its adapter is retired, revoked, unregistered or replaced on the shot", () => {
  const { project, shot, snapshot, recorded } = adapterSnapshot();
  assert.deepEqual(snapshot.intent.runEvidence.currentInputs.adapter, EVIDENCE);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot, () => "available"), []);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot, () => "retired"), ["trained adapter (retired)"]);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot, () => "revoked"), ["trained adapter (revoked)"]);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot, () => null), ["trained adapter (no longer registered)"]);
  const replaced = { ...shot, film: { draftInstructions: { ...shot.film.draftInstructions, adapter: { ...recorded, sha256: OTHER } } } };
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, replaced, () => "available"), ["trained adapter"]);
  const restrengthened = { ...shot, film: { draftInstructions: { ...shot.film.draftInstructions, adapter: { ...recorded, strength: 0.5 } } } };
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, restrengthened, () => "available"), ["trained adapter"]);
  const removed = { ...shot, film: { draftInstructions: { ...shot.film.draftInstructions, adapter: undefined } } };
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, removed, () => "available"), ["trained adapter"]);
});

test("a Run without an adapter never reads the registry and drifts exactly as before", () => {
  const { project, shot } = adapterSnapshot();
  const plainShot = { ...shot, motionPrompt: "She walks.", ltxPackageId: TWO_STAGE, film: undefined };
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current: currentRun({ workflowPackageId: TWO_STAGE, adapter: null, prompt: "She walks.", outputPrefix: ltxReferenceOutputPrefix(project, plainShot) }) });
  const snapshot = createLtxReferenceJobSnapshot(project, plainShot, { sha256: "a".repeat(64), byteLength: 12_345 }, { filename: "ltx_reference_run.png", subfolder: "", type: "input" }, evidence);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, plainShot, () => { throw new Error("the registry is read only for an adapter Run"); }), []);
});
