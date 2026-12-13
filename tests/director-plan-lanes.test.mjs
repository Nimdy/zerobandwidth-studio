import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import {
  CAST_IDS,
  DEFAULT_ANSWERS,
  installPlannerStub,
  pitchC,
  propsAnswer,
  sectionPlanAnswer,
  shotsAnswer,
  shotsPromptFacts,
} from "./director-planner-stub.mjs";

/**
 * THE DIRECTOR'S LANES ON THE SPARK, THROUGH THE REAL RUNTIME (§7.7).
 *
 * The section plan gives each section a treatment of the lanes this machine
 * offers -- a cut or slow motion; a section's bridge is its SET PIECE now
 * (the set-piece design, 2026-09-26, `director-set-piece-plan.test.mjs`), and
 * a peak without a headline set piece is asked again; the shot writer is offered
 * the same lanes, asked for whole-body action, and its answer's lanes are
 * SETTLED in code by the one lane rule the build uses (`directorLaneRefusal`),
 * so what is stored is what renders. Slow-motion words and a treatment no
 * slot kept are asked again once.
 *
 * AS THE DGX SPARK, SET BEFORE ANYTHING READS THE RUNTIME POLICY: it caches
 * (`currentRuntimePolicy`), and tests/setup.mjs pins the 5090, where every
 * stage offers i2v alone -- a test that forgot this would pass while
 * exercising nothing. The first test says which machine it is.
 *
 * Everything is real except the planner, the canned stub
 * (`director-planner-stub.mjs`). The song is the fixture's, with its energy
 * ranks turned round so the last section (the one with the sub) is the peak.
 * The plans here carry NO set piece unless a test gives one, so the ordinary
 * lanes are read slot for slot as before.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-lanes-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const { currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
const { directorLanesOffered } = await import("@/lib/projects/planning/director-motion");
const { treatmentFindings } = await import("@/lib/projects/planning/stages/section-plan");
const { settleLanes } = await import("@/lib/projects/planning/stages/shots-shared");

// Planner HTTP is canned; residency must not ask the host service to start.
runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, plannerResidency: { configured: () => false } });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

async function waitFor(predicate, label, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function runStage(projectId, stage, key = "") {
  const queued = await routes.queuePlanningRun(projectId, stage, { key });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, `${stage}${key ? `:${key}` : ""}`);
  return { job, artifact: job.artifactId ? artifacts.getPlanningArtifact(job.artifactId) : null };
}

const accept = (projectId, stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(projectId, stage, { artifactId, ...extra });

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;

const PLACE_IDS = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];
const SONG_SECONDS = 64.25;

/** The fixture's reading with the sub section as the peak: energy rank 1 is section 3, rank 4 the intro. */
function peakLastReading() {
  const output = readerOutput();
  return { ...output, sections: output.sections.map((section) => ({ ...section, energyRank: output.sections.length - section.index })) };
}

/** A project with its song read and every design pass accepted: the look's pitch C (a being of light), its style, presence, places and props. */
async function designedProject() {
  const project = await store.createProject({ name: `Lanes ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(peakLastReading(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: SONG_SECONDS, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  await accept(project.id, "song-notes", (await runStage(project.id, "song-notes")).artifact.id);
  await accept(project.id, "look", (await runStage(project.id, "look")).artifact.id, { choice: "C" });
  const styled = await accept(project.id, "design-style", (await runStage(project.id, "design-style")).artifact.id);
  assert.equal(styled.body.projection.status, "done", styled.body.projection.error);
  await accept(project.id, "design-presence", (await runStage(project.id, "design-presence")).artifact.id);
  for (const id of PLACE_IDS) {
    const place = await runStage(project.id, "design-place", id);
    assert.equal(place.job.status, "done", place.job.error ?? "");
    await accept(project.id, "design-place", place.artifact.id);
  }
  planner.queue("design-props", propsAnswer(PLACE_IDS));
  await accept(project.id, "design-props", (await runStage(project.id, "design-props")).artifact.id);
  return store.getProject(project.id);
}

/** The section plan, answered with `perSection` over the stub's own (the peak slowed, no set piece), and accepted. */
async function acceptedPlan(project, perSection = () => ({})) {
  const defaultPlan = DEFAULT_ANSWERS["section-plan"];
  DEFAULT_ANSWERS["section-plan"] = (messages) => sectionPlanAnswer(messages, (index) => ({ setPiece: null, ...(index === 3 ? { lane: "slow-motion" } : {}), ...perSection(index) }));
  try {
    const { job, artifact } = await runStage(project.id, "section-plan");
    assert.equal(job.status, "done", job.error ?? "");
    await accept(project.id, "section-plan", artifact.id);
    return artifact;
  } finally {
    DEFAULT_ANSWERS["section-plan"] = defaultPlan;
  }
}

/** The shots stage for one section, answered by `answer(messages, call)`. */
async function shotsWith(project, key, answer) {
  const defaultShots = DEFAULT_ANSWERS.shots;
  const before = planner.completionsFor("shots").length;
  let call = 0;
  DEFAULT_ANSWERS.shots = (messages) => answer(messages, (call += 1));
  try {
    const run = await runStage(project.id, "shots", key);
    assert.equal(run.job.status, "done", run.job.error ?? "");
    return { ...run, prompts: planner.completionsFor("shots").slice(before).map((entry) => entry.body.messages[1].content) };
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
}

const codes = (findings) => findings.map((finding) => finding.code);

/* An empty open view of the slot's place, whatever the stub would have drawn there. */
const emptyOpen = (facts, slot, distance, extra = {}) => ({
  presence: { kind: "none" },
  frame: { kind: "open", distance },
  placement: "unset",
  head: null,
  gazeTarget: null,
  action: null,
  words: `the ${facts.places[0].furniture[0]} seen ${distance === "wide" ? "from afar" : "nearer"} between the lattice towers, slot ${slot} of section ${facts.sectionIndex}.`,
  motion: { subject: null, envStems: ["current climbs the lattice"], move: "push-in", destination: facts.places[0].furniture[0] },
  ...extra,
});

/* ------------------------------------------------------------ the section plan */

test("the Spark offers a section cuts or slow motion, never a section bridge, with the pitch's own idea; a peak without a headline set piece is asked again once", async () => {
  assert.equal(currentRuntimePolicy().id, "dgx-spark", "this suite runs as the Spark, or it exercises nothing");
  assert.deepEqual(directorLanesOffered(currentRuntimePolicy().id), ["i2v", "bridge", "slow-motion"]);
  const project = await designedProject();
  const before = planner.completionsFor("section-plan").length;
  /* The first answer: every section cut and none with a set piece, the peak included, what every plan was before set pieces. */
  const defaultPlan = DEFAULT_ANSWERS["section-plan"];
  let call = 0;
  DEFAULT_ANSWERS["section-plan"] = (messages) => {
    call += 1;
    return sectionPlanAnswer(messages, () => (call === 1 ? { setPiece: null } : {}));
  };
  let run;
  try {
    run = await runStage(project.id, "section-plan");
  } finally {
    DEFAULT_ANSWERS["section-plan"] = defaultPlan;
  }
  assert.equal(run.job.status, "done", run.job.error ?? "");
  const calls = planner.completionsFor("section-plan").slice(before).map((entry) => entry.body.messages[1].content);
  assert.equal(calls.length, 2, "the bare peak asked one retake");

  const [first, retake] = calls;
  assert.match(first, /^- lane: this section's TREATMENT: "i2v" \(it cuts[^\n]*, or "slow-motion" \(its hits are fast whole-body actions in slow motion\)\./m);
  assert.doesNotMatch(first.split("- lane:")[1].split("\n")[0], /"bridge"/, "a section's bridge is withdrawn: its set piece is its bridge");
  assert.match(first, /- setPiece: the section's ONE EVENT/);
  assert.match(first, /"lane": "slow-motion"/, "the example shows a slowed peak");
  /* The pitch's own plan reaches the section plan: its idea, its key frames, how its voice behaves, its set pieces. */
  const pitch = pitchC();
  assert.ok(first.includes(`The idea: ${pitch.idea}`), "the pitch's idea");
  for (const frame of pitch.keyFrames) assert.ok(first.includes(`- ${frame.title} @ section ${frame.sectionIndex}: ${frame.words}`), `the key frame "${frame.title}"`);
  assert.ok(first.includes(pitch.voice.behaviour), "how the voice behaves");
  for (const piece of pitch.setPieces) assert.ok(first.includes(`"${piece.name}" (${piece.kind})`), `the pitch's set piece "${piece.name}"`);

  assert.match(retake, /sections\[3\]\.setPiece: Section 3 is one of the song's peaks and has no set piece/);
  assert.doesNotMatch(retake, /sections\[2\]\.setPiece/, "section 2 is a peak too, and too short to hold one: never asked");
  assert.equal(run.artifact.content.sections[3].setPiece?.scale, "headline");
  assert.ok(!codes(run.artifact.findings).includes("SETPIECE-PEAK"), JSON.stringify(run.artifact.findings));
});

test("a treatment the plan cannot keep is planned as cuts and said: a cinemagraph (H17), and a section's bridge, which its set piece is now", async () => {
  const project = await designedProject();
  planner.queue("section-plan", {
    storyObject: "cable-coil",
    sections: [
      { sectionIndex: 0, placeIds: [PLACE_IDS[0]], facetIds: [], energyRole: "sparse", lane: "cinemagraph", slotCount: 2, intent: "the rows at rest", propStates: [{ propId: "cable-coil", state: "a loose heap of bundled cable" }] },
      { sectionIndex: 1, placeIds: [PLACE_IDS[1]], facetIds: [], energyRole: "build", lane: "bridge", slotCount: 3, intent: "the river wakes", propStates: [{ propId: "cable-coil", state: "a coil wound halfway round its drum" }] },
      { sectionIndex: 2, placeIds: [PLACE_IDS[2]], facetIds: [], energyRole: "stop", lane: "bridge", slotCount: 1, intent: "the tower stops" },
      { sectionIndex: 3, placeIds: [PLACE_IDS[0], PLACE_IDS[1], PLACE_IDS[2]], facetIds: [], energyRole: "full", lane: "slow-motion", slotCount: 4, intent: "everything answers", propStates: [{ propId: "cable-coil", state: "the cable strung taut up the pylon" }],
        setPiece: { name: "Current climbs", kind: "ignite", placeId: PLACE_IDS[0], facetId: null, scale: "headline", idea: "Cyan current climbs every pylon from the ground to its top." } },
    ],
  });
  const { job, artifact } = await runStage(project.id, "section-plan");
  assert.equal(job.status, "done", job.error ?? "");
  assert.deepEqual(artifact.content.sections.map((section) => section.lane), ["i2v", "i2v", "i2v", "slow-motion"]);
  const said = artifact.findings.filter((finding) => finding.code === "LANE-HOST" || finding.code === "LANE-SETTLED");
  assert.deepEqual(said.map((finding) => [finding.code, finding.path, finding.match]), [
    ["LANE-HOST", "sections[0].lane", "cinemagraph"],
    ["LANE-SETTLED", "sections[1].lane", "bridge"],
    ["LANE-SETTLED", "sections[2].lane", "bridge"],
  ]);
  assert.match(said[0].message, /H17/);
  assert.match(said[1].message, /a section's bridge is its set piece now/);
  assert.match(said[2].message, /cut into one slot/);
  assert.ok(!codes(artifact.findings).some((code) => code === "PEAK-PLAIN" || code === "TREATMENT-SPREAD"), JSON.stringify(artifact.findings));
});

test("the spread: slow motion in most sections is said; the peak asks nothing of a treatment, its set piece is its event (SETPIECE-PEAK)", () => {
  const song = { sections: [0, 1, 2, 3].map((index) => ({ index, energyRank: 4 - index })) };
  const plan = (lanes, slots = [2, 2, 2, 2]) => ({
    version: 1,
    sections: lanes.map((lane, sectionIndex) => ({ sectionIndex, lane, slots: Array.from({ length: slots[sectionIndex] }, () => ({ bars: 2 })) })),
  });
  const spark = ["i2v", "bridge", "slow-motion"];
  assert.deepEqual(treatmentFindings(plan(["i2v", "i2v", "i2v", "i2v"]), { song, lanesOffered: spark }), [], "a peak that cuts is its set piece's business now");
  assert.deepEqual(treatmentFindings(plan(["i2v", "i2v", "i2v", "i2v"]), { song, lanesOffered: ["i2v"] }), []);
  const spread = treatmentFindings(plan(["slow-motion", "slow-motion", "i2v", "slow-motion"]), { song, lanesOffered: spark });
  assert.deepEqual(spread.map((finding) => [finding.code, finding.severity]), [["TREATMENT-SPREAD", "report"]]);
  assert.match(spread[0].message, /3 of 4 sections are slow-motion/);
});

/* ------------------------------------------------------------ the shots */

test("the shot writer is offered the Spark's lanes and the section's treatment, and asked for whole-body action", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const { prompts } = await shotsWith(project, "3", (messages) => shotsAnswer(messages, (slot) => (slot === 1 ? { lane: "slow-motion", motion: { subject: "it wheels round toward the steel fence", envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } } : {})));
  const prompt = prompts[0];
  const lanes = prompt.split("=== THE LANES OFFERED")[1].split("===")[1];
  assert.match(lanes, /^- "i2v": a hard cut/m);
  assert.match(lanes, /^- "bridge": this take ENDS EXACTLY on the NEXT slot's picture[^\n]*the same place and the same facet, seen from the same side, only nearer or farther, with the same cast member in both or nobody in either/m);
  assert.match(lanes, /^- "slow-motion": high-speed slow motion of a FAST whole-body action/m);
  assert.match(lanes, /Every slot still writes its move and destination/);
  assert.match(prompt, /^Its treatment: slow motion\./m);
  assert.match(prompt, /^This section has no set piece: write no event\./m);
  assert.match(prompt, /- action: what the person does in the take: one to three whole-body verbs with a beginning and an end inside the hold[^\n]*never a weight shift or a lean/);
  assert.match(prompt, /"lane": "bridge"/, "the example shows a bridge");
  assert.equal(prompts.length, 1, "a treatment kept on the first answer asks nothing");
});

test("each slot's lane is settled by the one lane rule and stored as it renders: the last slot, another place, and two strangers are cuts, and said", async () => {
  const project = await designedProject();
  /* Section 1 in two places, cut into four two-bar slots; the stub sets even slots in the first place, odd in the second. */
  await acceptedPlan(project, (index) => (index === 1 ? { placeIds: [PLACE_IDS[1], PLACE_IDS[0]], slotCount: 4 } : {}));
  const stranger = { kind: "anonymous", what: "a lineman" };
  const { artifact } = await shotsWith(project, "1", (messages) => {
    const facts = shotsPromptFacts(messages);
    return shotsAnswer(messages, (slot) => {
      if (slot === 0) return { lane: "bridge" };
      if (slot === 1) return { lane: "bridge", presence: stranger };
      if (slot === 2) {
        return {
          placeId: facts.places[1].id, presence: stranger, frame: { kind: "size", size: "close" }, placement: "left", head: "three-quarter-right",
          gazeTarget: facts.places[1].furniture[1], words: `They stand close by the ${facts.places[1].furniture[1]}, current climbing the lattice beside them.`,
          motion: { subject: "they turn sharply toward the fence", envStems: ["current climbs the lattice"], move: "push-in", destination: facts.places[1].furniture[1] },
        };
      }
      return { lane: "bridge" };
    });
  });
  const shots = artifact.content.shots;
  assert.equal(shots.length, 4);
  assert.deepEqual(shots.map((spec) => spec.lane), ["i2v", "i2v", "i2v", "i2v"], "stored as it renders");
  const settled = artifact.findings.filter((finding) => finding.code === "LANE-SETTLED");
  assert.deepEqual(settled.map((finding) => finding.path), ["shots[0].lane", "shots[1].lane", "shots[3].lane"]);
  assert.match(settled[0].message, /SAME place and facet/, "slot 0 would land in another place");
  assert.match(settled[1].message, /uncast figure[^]*§8bd/, "two strangers");
  assert.match(settled[2].message, /last of its scene/, "the section's last slot");
  /* The stored words are the cut's: every clip keeps its camera sentence. */
  for (const row of artifact.content.composed) assert.match(row.motionPrompt, /The view (?:pushes slowly in toward|pulls slowly back from)/);
});

test("a slow-motion slot that names a speed is asked again alone, and its fixed answer is kept on the speed lane with no camera sentence", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const move = (subject) => ({ lane: "slow-motion", motion: { subject, envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } });
  const { artifact, prompts } = await shotsWith(project, "3", (messages, call) => shotsAnswer(messages, (slot) => (slot === 1
    ? move(call === 1 ? "it turns slowly toward the steel fence" : "it wheels round toward the steel fence")
    : {})));
  assert.equal(prompts.length, 2, "one retake");
  assert.match(prompts[1], /holding ONLY slots 1, each with its slot number/, "the slot alone, never the whole section");
  assert.match(prompts[1], /shots\[1\]\.motion\.subject: Slot 1 is slow motion and its line names a speed/);
  assert.doesNotMatch(prompts[1], /TREATMENT-UNSHOT|no slot keeps it/, "the slot's retake is the treatment's");
  const slot = artifact.content.shots[1];
  assert.equal(slot.lane, "slow-motion");
  assert.equal(slot.motion.subject, "it wheels round toward the steel fence");
  assert.equal(artifact.content.composed[1].motionPrompt, "It wheels round toward the steel fence. Current climbs the lattice.", "the action and the world, no camera sentence (§8bk)");
  assert.ok(!codes(artifact.findings).some((code) => code.startsWith("SLOWMO") || code === "TREATMENT-UNSHOT"), JSON.stringify(artifact.findings));

  /* A lean is too small to slow down: asked again the same way (section 1, which cuts: the slot's own lane is what is held). */
  const lean = await shotsWith(project, "1", (messages, call) => shotsAnswer(messages, (slot) => (slot === 1
    ? move(call === 1 ? "it leans toward the steel fence" : "it spins toward the steel fence")
    : {})));
  assert.equal(lean.prompts.length, 2);
  assert.match(lean.prompts[1], /too small to slow down \(leans\)/);
  assert.equal(lean.artifact.content.shots[1].lane, "slow-motion");
});

test("a section asked for a bridge treatment cuts, and its shots are never asked for one; a writer's own bridge between two distances is kept and composed without camera words", async () => {
  const project = await designedProject();
  await acceptedPlan(project, (index) => (index === 1 ? { lane: "bridge" } : {}));
  const { artifact, prompts } = await shotsWith(project, "1", (messages) => {
    const facts = shotsPromptFacts(messages);
    return shotsAnswer(messages, (slot) => (slot === 0 ? emptyOpen(facts, slot, "wide", { lane: "bridge", props: facts.storyChanges ? [facts.storyObject] : [] }) : emptyOpen(facts, slot, "medium")));
  });
  assert.equal(prompts.length, 1, "no treatment to keep: nothing asked again");
  assert.match(prompts[0], /^Its treatment: cuts\./m, "the section's bridge was planned as cuts");
  assert.deepEqual(artifact.content.shots.map((spec) => spec.lane), ["bridge", "i2v"]);
  assert.equal(artifact.content.composed[0].motionPrompt, "Current climbs the lattice.", "the landing sets the travel: no camera words (§8bq)");
  assert.match(artifact.content.composed[1].motionPrompt, /The view pushes slowly in toward/, "the landing is a cut, with its move");
  assert.ok(!codes(artifact.findings).includes("TREATMENT-UNSHOT"), JSON.stringify(artifact.findings));
});

test("a partial retake leaves the settled slots exactly as they were: a kept bridge stays a bridge, a settled one stays a cut", async () => {
  const project = await designedProject();
  await acceptedPlan(project, (index) => (index === 1 ? { slotCount: 4 } : {}));
  let firstAnswer;
  const { artifact, prompts } = await shotsWith(project, "1", (messages, call) => {
    const facts = shotsPromptFacts(messages);
    const answer = shotsAnswer(messages, (slot) => {
      if (slot === 0) return emptyOpen(facts, slot, "wide", { lane: "bridge", props: facts.storyChanges ? [facts.storyObject] : [] });
      if (slot === 1) return emptyOpen(facts, slot, "medium", { lane: "bridge" });
      if (slot === 2) return emptyOpen(facts, slot, "medium", { words: `the ${facts.places[0].furniture[0]} again, nearer still, slot 2.` });
      /* Slot 3 puts a hand on something: a gate on that slot alone. */
      return call === 1 ? { motion: { subject: "it touches the steel fence", envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } } : {};
    });
    if (call === 1) firstAnswer = answer;
    return answer;
  });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /holding ONLY slots 3, each with its slot number/);
  const shots = artifact.content.shots;
  assert.deepEqual(shots.map((spec) => spec.lane), ["bridge", "i2v", "i2v", "i2v"]);
  /* Slot 0 lands on slot 1 (nobody, nearer): kept. Slot 1 would land on the same frame: settled on the first answer, and left so. */
  assert.deepEqual(shots[0], { ...firstAnswer.shots[0], sectionIndex: 1 }, "the kept bridge, as first answered");
  assert.deepEqual(shots[1], { ...firstAnswer.shots[1], sectionIndex: 1, lane: "i2v" }, "the settled slot, still a cut");
  assert.deepEqual(shots[2], { ...firstAnswer.shots[2], sectionIndex: 1 });
  assert.doesNotMatch(shots[3].motion.subject, /touches/);
});

test("settling is idempotent and reads the section's layers: a settled section settles to itself, and a bridge with nothing to say is a cut", () => {
  const empty = (distance, extra = {}) => ({
    sectionIndex: 0, slot: 0, beat: "b", placeId: "p", facetId: null, presence: { kind: "none" }, frame: { kind: "open", distance },
    placement: "unset", head: null, gazeTarget: null, action: null, props: [], words: "the yard.",
    motion: { subject: null, envStems: ["the lamps flicker"], move: "push-in", destination: "lamp" }, lane: "i2v", ...extra,
  });
  const design = (layers) => ({ section: { layers, lane: "bridge", slots: [{ bars: 2 }, { bars: 2 }] }, names: [], lanesOffered: ["i2v", "bridge", "slow-motion"] });
  const shots = [empty("wide", { lane: "bridge" }), empty("medium")];
  const once = settleLanes(shots, design(["drums"]));
  assert.deepEqual(once.shots.map((spec) => spec.lane), ["bridge", "i2v"]);
  assert.deepEqual(settleLanes(once.shots, design(["drums"])).shots, once.shots, "a settled section settles to itself");
  /* No layer plays, so the world line is not said, and the take has nothing that moves. */
  const quiet = settleLanes(shots, design([]));
  assert.deepEqual(quiet.shots.map((spec) => spec.lane), ["i2v", "i2v"]);
  assert.match(quiet.findings[0].message, /nothing else in this take moves/);
  /* A lane this machine does not render is a cut, said as the host's. */
  const off = settleLanes(shots, { ...design(["drums"]), lanesOffered: ["i2v"] });
  assert.deepEqual(off.findings.map((finding) => [finding.code, finding.match]), [["LANE-HOST", "bridge"]]);
});

/* ------------------------------------------------------------ review 2026-09-25 */

test("a once-finding asks only the retake it earned: a spent whole-section treatment never widens a later one-slot retake", async () => {
  const project = await designedProject();
  await acceptedPlan(project, (index) => (index === 1 ? { lane: "slow-motion", slotCount: 4 } : {}));
  /* Every answer cuts, and slot 3 puts a hand on something: the treatment asks the whole section once, the hand asks its slot each time. */
  const { artifact, prompts } = await shotsWith(project, "1", (messages) => shotsAnswer(messages, (slot) => (slot === 3
    ? { motion: { subject: "it touches the steel fence", envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } }
    : {})));
  assert.equal(prompts.length, 3);
  assert.match(prompts[1], /- shots: This section's treatment is slow motion, and no slot keeps it/);
  assert.doesNotMatch(prompts[1], /WRITE ONLY THESE SLOTS/, "the treatment's own retake is the whole section");
  assert.match(prompts[2], /holding ONLY slots 3, each with its slot number/, "the treatment's retake is spent: only the slot still asking");
  assert.doesNotMatch(prompts[2], /- shots: This section's treatment/, "and no line asks for the treatment again");
  assert.ok(artifact.findings.some((finding) => finding.code === "TREATMENT-UNSHOT"), "recorded, after its one retake");
});

test("a lane spelled as the prompts say it is read as that lane; a word that is no lane is a cut, said, and never refuses the answer", async () => {
  const project = await designedProject();
  const beforePlan = planner.completionsFor("section-plan").length;
  const plan = await acceptedPlan(project, (index) => (index === 0 ? { lane: "cuts" } : index === 1 ? { lane: "Dolly" } : index === 3 ? { lane: "slow motion" } : {}));
  /* The peak has no set piece here, which asks one retake of its own (SETPIECE-PEAK); no lane word refused the plan. */
  const planPrompts = planner.completionsFor("section-plan").slice(beforePlan).map((entry) => entry.body.messages[1].content);
  assert.ok(planPrompts.every((text) => !/could not be used/.test(text)), "nothing refused the plan");
  assert.ok(planPrompts.slice(1).every((text) => !/lane/.test(text.split("=== YOUR LAST ANSWER WAS REFUSED")[1] ?? "")), "no retake is about a lane");
  assert.deepEqual(plan.content.sections.map((section) => section.lane), ["i2v", "i2v", "i2v", "slow-motion"]);
  const unread = plan.findings.filter((finding) => finding.code === "LANE-UNREAD");
  assert.deepEqual(unread.map((finding) => [finding.path, finding.match, finding.severity]), [["sections[1].lane", "Dolly", "report"]]);

  const move = { motion: { subject: "it wheels round toward the steel fence", envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } };
  const { artifact, prompts } = await shotsWith(project, "3", (messages) => shotsAnswer(messages, (slot) => (slot === 1 ? { lane: "slow motion", ...move } : slot === 0 ? { lane: "a hard cut" } : {})));
  assert.equal(prompts.length, 1, "no slot refused the answer");
  assert.equal(artifact.content.shots[1].lane, "slow-motion");
  assert.equal(artifact.content.shots[0].lane, "i2v");
  /* Another section, so the run is a new question and not the answer above linked again. */
  const odd = await shotsWith(project, "2", (messages) => shotsAnswer(messages, (slot) => (slot === 1 ? { lane: "whip pan", ...move } : {})));
  assert.equal(odd.prompts.length, 1);
  assert.equal(odd.artifact.content.shots[1].lane, "i2v");
  assert.deepEqual(odd.artifact.findings.filter((finding) => finding.code === "LANE-UNREAD").map((finding) => [finding.path, finding.match]), [["shots[1].lane", "whip pan"]]);
});

test("a subject line naming a class or a relation where the place's thing belongs is asked again; the TASK gives no copyable target", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const copied = "it turns sharply toward a piece of the furniture, then steps into the light";
  const { artifact, prompts } = await shotsWith(project, "3", (messages, call) => shotsAnswer(messages, (slot) => (slot === 1
    ? { lane: "slow-motion", motion: { subject: call === 1 ? copied : "it wheels round toward the steel fence", envStems: ["current climbs the lattice"], move: "push-in", destination: "steel fence" } }
    : {})));
  assert.doesNotMatch(prompts[0], /a piece of the furniture|one of the lights|steps into the light/, "the TASK's examples name no class a writer can copy");
  assert.equal(prompts.length, 2, "one retake");
  assert.match(prompts[1], /holding ONLY slots 1, each with its slot number/);
  assert.match(prompts[1], /shots\[1\]\.motion\.subject: Slot 1's subject line says "a piece of the furniture", "the light" where a thing of the place belongs[^\n]*steel fence/);
  assert.equal(artifact.content.shots[1].motion.subject, "it wheels round toward the steel fence");
  assert.ok(!artifact.findings.some((finding) => finding.code === "MOTION-PLACEHOLDER"), JSON.stringify(artifact.findings));
});

test("a retaken landing of a kept bridge is told what it must keep, in code terms", async () => {
  const project = await designedProject();
  await acceptedPlan(project, (index) => (index === 1 ? { slotCount: 4 } : {}));
  const { artifact, prompts } = await shotsWith(project, "1", (messages, call) => {
    const facts = shotsPromptFacts(messages);
    return shotsAnswer(messages, (slot) => {
      if (slot === 0) return emptyOpen(facts, slot, "wide", { lane: "bridge", props: facts.storyChanges ? [facts.storyObject] : [] });
      /* The landing's world line names a tripod: a gate on the landing alone. */
      if (slot === 1) return emptyOpen(facts, slot, "medium", call === 1 ? { motion: { subject: null, envStems: ["a tripod rocks in the current"], move: "push-in", destination: facts.places[0].furniture[0] } } : {});
      if (slot === 2) return emptyOpen(facts, slot, "medium", { words: `the ${facts.places[0].furniture[0]} again, nearer still, slot 2.` });
      return {};
    });
  });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /holding ONLY slots 1, each with its slot number/);
  const bridge = artifact.content.shots[0];
  assert.ok(
    prompts[1].includes(`- shots[1]: Slot 1 is the LANDING of slot 0's bridge, which is kept: that take ends exactly on this slot's picture. Keep placeId "${bridge.placeId}", facetId null and nobody in shot, presence {"kind":"none"}, seen from the same side; change only the distance, to a frame nearer or farther than slot 0's {"kind":"open","distance":"wide"}.`),
    prompts[1],
  );
  assert.deepEqual(artifact.content.shots.slice(0, 2).map((spec) => spec.lane), ["bridge", "i2v"], "the landing kept its pairing, and the bridge its lane");
});
