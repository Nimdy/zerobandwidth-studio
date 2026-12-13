import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import {
  CABLE_STATES,
  CAST_IDS,
  DEFAULT_ANSWERS,
  installPlannerStub,
  propsAnswer,
  sectionPlanAnswer,
  shotSpec,
  shotsAnswer,
  shotsPromptFacts,
  styleAnswerForC,
} from "./director-planner-stub.mjs";

/**
 * THE DIRECTOR'S PLAN, THROUGH THE REAL RUNTIME (the slice's part 2: the
 * section plan, one section's shots, the text revision, and the shots
 * projected onto the board).
 *
 * Everything is real -- the planning routes' server module, the runner, the
 * artifact store, the composer, the board checks, `replaceStoryboardSection`,
 * the project store and the character library in an isolated data directory
 * -- except the planner, a fetch stub answering canned JSON built from each
 * prompt (`director-planner-stub.mjs`), with invalid, truncated and slipping
 * answers queued where a test is about them.
 *
 * The song is the fixture's: four sections of 16.25, 16, 4 and 28 seconds at
 * two seconds a bar, the first with a quarter-bar pickup -- so the plan has a
 * fraction to place and a section only two bars long.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-plan-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { buildSongReading, effectiveSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const { storyboardBoardLintContext } = await import("@/lib/projects/board-lint-context-server");
const { sha256Hex } = await import("@/lib/comfy/template-parity");
const { PLANNER_REPAIR, PLANNER_PROMPT_BINDING_VERSION } = await import("@/lib/projects/planning/stage-kit");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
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

async function accept(projectId, stage, artifactId, extra = {}) {
  return routes.acceptPlanningStageArtifact(projectId, stage, { artifactId, ...extra });
}

const roomRows = (projectId, pass) =>
  cockpitDb().prepare("SELECT * FROM room_passes WHERE project_id = ? AND pass = ? ORDER BY ts, call_index").all(projectId, pass);

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;
const NAMES = ["Wren", "Wren Wisp"];

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

const SONG_SECONDS = 64.25;
const PLACE_IDS = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];

/** A project with its song read and every design pass accepted: the look's pitch C, its style, presence, places and props. */
async function designedProject(options = {}) {
  const project = await store.createProject({ name: `Plan ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: SONG_SECONDS, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  const notes = await runStage(project.id, "song-notes");
  await accept(project.id, "song-notes", notes.artifact.id);
  const look = await runStage(project.id, "look");
  await accept(project.id, "look", look.artifact.id, { choice: "C" });
  const style = await runStage(project.id, "design-style");
  const styled = await accept(project.id, "design-style", style.artifact.id);
  assert.equal(styled.body.projection.status, "done", styled.body.projection.error);
  const presence = await runStage(project.id, "design-presence");
  await accept(project.id, "design-presence", presence.artifact.id);
  const defaultPlace = DEFAULT_ANSWERS["design-place"];
  if (options.place) DEFAULT_ANSWERS["design-place"] = (messages) => options.place(defaultPlace(messages));
  for (const id of PLACE_IDS) {
    const place = await runStage(project.id, "design-place", id);
    assert.equal(place.job.status, "done", place.job.error ?? "");
    await accept(project.id, "design-place", place.artifact.id);
  }
  DEFAULT_ANSWERS["design-place"] = defaultPlace;
  planner.queue("design-props", propsAnswer(PLACE_IDS));
  const props = await runStage(project.id, "design-props");
  await accept(project.id, "design-props", props.artifact.id);
  return (await store.getProject(project.id));
}

/**
 * The section plan, accepted. Its sections carry NO set piece unless `setPieces`
 * is true: these tests read the ordinary shot mechanics slot for slot, and the
 * set piece's own are held in director-set-piece-plan and -shots.
 */
async function acceptedPlan(project, { setPieces = false } = {}) {
  const defaultPlan = DEFAULT_ANSWERS["section-plan"];
  /* Over whatever answer the test set: its sections with no set piece. */
  if (!setPieces) {
    DEFAULT_ANSWERS["section-plan"] = (messages) => {
      const answer = defaultPlan(messages);
      return { ...answer, sections: answer.sections.map((section) => ({ ...section, setPiece: null })) };
    };
  }
  try {
    const { job, artifact } = await runStage(project.id, "section-plan");
    assert.equal(job.status, "done", job.error ?? "");
    await accept(project.id, "section-plan", artifact.id);
    return artifact;
  } finally {
    DEFAULT_ANSWERS["section-plan"] = defaultPlan;
  }
}

/* ------------------------------------------------------------ the section plan */

test("section plan: code cuts the reading's bars exactly; the brain's places are held to the design; a cut answer is never read", async () => {
  const project = await designedProject();
  const before = planner.completionsFor("section-plan").length;
  const cut = { ...sectionPlanAnswer([{ role: "user", content: "- Section 0 · x" }]), storyObject: "THE-CUT-ANSWER" };
  planner.queue(
    "section-plan",
    { truncated: cut },
    (() => {
      /* An answer that names a place the piece does not have: a schema refusal, repaired. */
      const answer = { sections: [0, 1, 2, 3].map((sectionIndex) => ({ sectionIndex, placeIds: ["the-brass-dome"], energyRole: "build", lane: "i2v", slotCount: 2, intent: "x" })) };
      return answer;
    })(),
  );
  const { job, artifact } = await runStage(project.id, "section-plan");
  assert.equal(job.status, "done", job.error ?? "");
  assert.equal(planner.completionsFor("section-plan").length - before, 3, "truncated, refused, then repaired");
  assert.deepEqual(artifact.metrics.attempts.map((row) => row.outcome), ["truncated", "invalid", "ok"]);
  assert.deepEqual(artifact.metrics.attempts.map((row) => row.repair), [undefined, undefined, 1], "the refusal was repaired, the cut answer never");
  assert.match(artifact.metrics.attempts[1].error, /the-brass-dome/);
  assert.deepEqual(
    Object.keys(artifact.inputs).sort(),
    ["design.place:the-cable-river", "design.place:the-pylon-orchard", "design.place:the-relay-tower", "design.presence:", "design.props:", "design.style:", "look:", "song.notes:", "source.cast:", "source.song:"],
  );
  const plan = artifact.content;
  assert.equal(plan.sections.length, 4);
  assert.ok(Number.isInteger(plan.runSeed));
  /* T1-T5: each section ends on its measured boundary within half a frame, the holds add up to the song, no hold outside a take. */
  const boundaries = [16.25, 32.25, 36.25, 64.25];
  let clock = 0;
  plan.sections.forEach((section, index) => {
    assert.ok(section.slots.length > 0, `section ${index} has slots (T1)`);
    const held = section.slots.reduce((sum, slot) => sum + slot.bars * section.barSeconds, 0);
    clock += held;
    assert.ok(Math.abs(clock - boundaries[index]) < 1 / 48, `section ${index} ends on its boundary: ${clock} vs ${boundaries[index]}`);
    for (const slot of section.slots) {
      const seconds = slot.bars * section.barSeconds;
      assert.ok(seconds >= 1 && seconds <= 16.04, `a hold of ${seconds} s is a take (T5)`);
    }
    /* The stub spreads its long last section over every place (PLACE-SHARE). */
    assert.deepEqual(section.placeIds, index === 3 ? [PLACE_IDS[0], PLACE_IDS[1], PLACE_IDS[2]] : [PLACE_IDS[index % 3]]);
  });
  /* Its set pieces: the two sections that can hold one open on an 8 s bridge; the two-bar section drops its own and says so. */
  assert.equal(plan.sections[0].setPiece?.slot, 0);
  assert.equal(plan.sections[2].setPiece, null);
  assert.ok(artifact.findings.some((finding) => finding.code === "SETPIECE-SHORT" && finding.path === "sections[2].setPiece"), JSON.stringify(artifact.findings));
  assert.ok(Math.abs(clock - SONG_SECONDS) < 1 / 48, "the plan ends with the song (T3)");
  /* The pickup's fraction rides on the FIRST slot, so every interior cut lands on a bar line of the reading. */
  const fractional = plan.sections[0].slots.filter((slot) => !Number.isInteger(Number(slot.bars.toFixed(6))));
  assert.equal(fractional.length, 1);
  const barLines = effectiveSongReading((await store.getProject(project.id)).song).bars;
  for (const section of plan.sections) {
    let at = section.startSeconds;
    for (const slot of section.slots.slice(0, -1)) {
      at += slot.bars * section.barSeconds;
      assert.ok(barLines.some((line) => Math.abs(line - at) < 1e-3), `section ${section.sectionIndex} cuts at ${at.toFixed(4)} s, on a bar line`);
    }
  }
  assert.equal(plan.sections[2].slots.length, 2, "two bars cut into two one-bar takes");
  assert.deepEqual(plan.sections[3].layers, ["drums", "lowHits", "sub"], "the measured layers are carried for the motion lines");
  /* A fresh request, recorded on the room pass: the written answers think, the repair does not. */
  const rows = roomRows(project.id, "section-plan");
  assert.deepEqual(JSON.parse(rows.at(-1).prompt_json).map((message) => message.role), ["system", "user"]);
  const calls = planner.completionsFor("section-plan").slice(before);
  assert.equal(calls[1].body.chat_template_kwargs.enable_thinking, true, "the written answer after the cut thinks");
  assert.equal(calls[2].body.chat_template_kwargs.enable_thinking, false, "the repair copies, it does not think");
  const repair = JSON.parse(rows.at(-1).prompt_json)[1].content;
  assert.match(repair, /names "the-brass-dome", not one of this piece's places/, "the repair says what was wrong");
  assert.match(repair, /"placeIds":\s*\["the-brass-dome"\]/, "and shows the planner its own refused answer");
  for (const call of calls.slice(1)) {
    assert.doesNotMatch(call.body.messages[1].content, /THE-CUT-ANSWER/, "a cut answer is never sent back");
  }
  /* The accepted plan is what the board checks read for T2 and T4. */
  await accept(project.id, "section-plan", artifact.id);
  assert.equal(storyboardBoardLintContext(project.id).sections.length, 4);
});

test("section plan: the brain's own bars are taken when they add up; a count that cannot fit and a treatment this machine does not offer are said, not hidden", async () => {
  const project = await designedProject();
  /* No set piece at the peaks asks one retake (SETPIECE-PEAK); the same answer twice is the plan these checks read. */
  const answer = {
    storyObject: "cable-coil",
    sections: [
      { sectionIndex: 0, placeIds: [PLACE_IDS[0]], facetIds: [`${PLACE_IDS[0]}.hut`], energyRole: "sparse", lane: "cinemagraph", slotCount: 2, slotBars: [4.125, 4], intent: "the rows at rest", propStates: [{ propId: "cable-coil", state: "a loose heap of bundled cable" }] },
      { sectionIndex: 1, placeIds: [PLACE_IDS[1]], facetIds: [], energyRole: "build", lane: "i2v", slotCount: 40, intent: "the river wakes", propStates: [{ propId: "cable-coil", state: "a coil wound halfway round its drum" }] },
      { sectionIndex: 2, placeIds: [PLACE_IDS[2]], facetIds: [], energyRole: "stop", lane: "i2v", slotCount: 1, intent: "the tower stops" },
      { sectionIndex: 3, placeIds: [PLACE_IDS[0], PLACE_IDS[2]], facetIds: [], energyRole: "full", lane: "bridge", slotCount: 7, slotBars: [3, 3, 3, 3], intent: "everything answers", propStates: [{ propId: "cable-coil", state: "the cable strung taut up the pylon" }] },
    ],
  };
  planner.queue("section-plan", answer, structuredClone(answer), structuredClone(answer));
  const { job, artifact } = await runStage(project.id, "section-plan");
  /* An answer the retakes did not use must not answer the next test's plan. */
  planner.state.queues.delete("section-plan");
  assert.equal(job.status, "done", job.error ?? "");
  const [first, second, third, fourth] = artifact.content.sections;
  assert.deepEqual(first.slots.map((slot) => slot.bars), [4.125, 4], "the brain's lengths, as given");
  assert.deepEqual(first.facetIds, ["the-pylon-orchard.hut"]);
  assert.equal(second.slots.length, 8, "forty cuts of 16 s cannot exist; code made the most that can");
  assert.deepEqual(third.slots.map((slot) => slot.bars), [2]);
  assert.equal(fourth.slots.reduce((sum, slot) => sum + slot.bars, 0), 14, "lengths that do not add up are redrawn to the section");
  const codes = artifact.findings.map((finding) => finding.code);
  assert.ok(codes.filter((code) => code === "PACE").length >= 2, JSON.stringify(artifact.findings));
  /* This suite runs as the 5090 (tests/setup.mjs), which renders cuts only: a cinemagraph (H17) and a bridge are planned as cuts, and said. */
  const hosted = artifact.findings.filter((finding) => finding.code === "LANE-HOST");
  assert.deepEqual(hosted.map((finding) => [finding.path, finding.match]), [["sections[0].lane", "cinemagraph"], ["sections[3].lane", "bridge"]]);
  assert.match(hosted[0].message, /H17/);
  assert.match(hosted[1].message, /does not render it \(it offers i2v\)/);
  assert.deepEqual(artifact.content.sections.map((section) => section.lane), ["i2v", "i2v", "i2v", "i2v"]);
  assert.ok(!codes.includes("PEAK-PLAIN"), "a machine that only cuts is never asked for a treatment");
  assert.ok(codes.includes("SETPIECE-PEAK"), "the peaks without a set piece are said, after their one retake");
});

test("the story object: a plan with none, or one that ends as it began, is asked again; the kept plan carries each section's state", async () => {
  /* 2026-09-25, Love Has a Shape: the clay was "a lump of malleable earth" in 70 of 81 panels and never became the vessel. */
  const project = await designedProject();
  const defaultPlan = DEFAULT_ANSWERS["section-plan"];
  let calls = 0;
  DEFAULT_ANSWERS["section-plan"] = (messages) => {
    calls += 1;
    const answer = sectionPlanAnswer(messages);
    if (calls === 1) return { ...answer, storyObject: null, sections: answer.sections.map((section) => ({ ...section, propStates: [] })) };
    if (calls === 2) return { ...answer, sections: answer.sections.map((section) => ({ ...section, propStates: [{ propId: "cable-coil", state: "a loose heap of bundled cable" }] })) };
    return answer;
  };
  try {
    const { job, artifact } = await runStage(project.id, "section-plan");
    assert.equal(job.status, "done", job.error ?? "");
    const prompt = planner.completionsFor("section-plan").at(-3).body.messages[1].content;
    assert.match(prompt, /=== THIS PIECE'S PROPS \(by id\) ===/, "the plan sees the props");
    assert.match(prompt, /storyObject: the id of the ONE prop whose form tells the story/);
    const retakes = planner.completionsFor("section-plan").slice(-2).map((call) => call.body.messages[1].content);
    assert.match(retakes[0], /names no story object/, "no story object: asked again");
    assert.match(retakes[1], /ends as it began/, "a flat arc: asked again");
    assert.equal(artifact.content.storyObject, "cable-coil");
    assert.deepEqual(artifact.content.sections.map((section) => section.propStates[0].state), CABLE_STATES.slice(0, artifact.content.sections.length));
  } finally {
    DEFAULT_ANSWERS["section-plan"] = defaultPlan;
  }
});

test("a story object's state names its shape: 'the finished vessel' is asked again, a vase is kept", async () => {
  /* 2026-09-25: "the finished vessel cooling on the shelf" was drawn as a steel tub and as wide bowls in the finale. */
  const { storyArcFindings } = await import("@/lib/projects/planning/stages/section-plan");
  const plan = (states) => ({
    version: 1,
    storyObject: "clay",
    sections: states.map((state, sectionIndex) => ({ sectionIndex, propStates: [{ propId: "clay", state }] })),
  });
  const material = { props: [{ id: "clay" }] };
  const codes = (states) => storyArcFindings(plan(states), material).filter((finding) => finding.code === "STATE-SHAPE").map((finding) => finding.path);
  assert.deepEqual(codes(["a lump of clay", "a squat cone on the wheel", "the finished vessel cooling on the shelf"]), ["sections[2].propStates"]);
  assert.deepEqual(codes(["a lump of clay", "a squat cone on the wheel", "a tall vase with a narrow neck and a flared rim, cooling on the shelf"]), []);
  assert.deepEqual(codes(["a lump of clay", "a thick-walled cylinder", "the finished vessel, a wide bowl with a rolled lip"]), [], "a generic word with its shape named is fine");
});

test("the shot writer is told what is playing in words, never the layers' ids (2026-09-25: \"lowHits thump the concrete\" reached 20 clips)", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const { job } = await runStage(project.id, "shots", "3");
  assert.equal(job.status, "done", job.error ?? "");
  const prompt = planner.completionsFor("shots").at(-1).body.messages[1].content;
  assert.match(prompt, /^Playing: drums, low hits, sub\.$/m);
  assert.doesNotMatch(prompt, /lowHits/);
  assert.match(prompt, /never the music itself and never a layer's name/);
});

test("on a machine that only cuts, the plan and the shot writer are offered i2v alone, and a bridge answered anyway is stored as a cut and said", async () => {
  /* This suite runs as the 5090 (tests/setup.mjs): the bridge and speed graphs are Spark-only. The Spark's lanes are tested in director-plan-lanes.test.mjs. */
  const project = await designedProject();
  await acceptedPlan(project);
  const planPrompt = planner.completionsFor("section-plan").at(-1).body.messages[1].content;
  assert.match(planPrompt, /^- lane: "i2v" for every section/m);
  assert.doesNotMatch(planPrompt, /"slow-motion" \(its hits/);
  assert.doesNotMatch(planPrompt, /"lane": "(?:bridge|slow-motion)"/, "the example shows no lane this machine cannot render");
  const defaultShots = DEFAULT_ANSWERS.shots;
  DEFAULT_ANSWERS.shots = (messages) => shotsAnswer(messages, (slot) => (slot === 0 ? { lane: "bridge" } : {}));
  try {
    const { job, artifact } = await runStage(project.id, "shots", "1");
    assert.equal(job.status, "done", job.error ?? "");
    const prompt = planner.completionsFor("shots").at(-1).body.messages[1].content;
    const lanes = prompt.split("=== THE LANES OFFERED")[1].split("===")[1];
    assert.match(lanes, /^- "i2v": a hard cut/m);
    assert.doesNotMatch(lanes, /"bridge"|"slow-motion"/);
    assert.match(lanes, /It is the only lane here/);
    assert.doesNotMatch(prompt, /"lane": "(?:bridge|slow-motion)"/, "the example shows no lane this machine cannot render");
    assert.equal(artifact.content.shots[0].lane, "i2v");
    assert.deepEqual(artifact.findings.filter((finding) => finding.code === "LANE-HOST").map((finding) => [finding.path, finding.match]), [["shots[0].lane", "bridge"]]);
    assert.match(artifact.content.composed[0].motionPrompt, /The view (?:pushes slowly in toward|pulls slowly back from)/, "a cut keeps its camera sentence");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("the story object reaches the panels: each section's state is composed, the opening phrase never, and the writer is handed the change", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const { job, artifact } = await runStage(project.id, "shots", "2");
  assert.equal(job.status, "done", job.error ?? "");
  const prompt = planner.completionsFor("shots").at(-1).body.messages[1].content;
  assert.match(prompt, /When this section begins it looks like: a coil wound halfway round its drum\./, "the state the last section left");
  assert.match(prompt, /In THIS section it becomes: a tight coil full on its drum\./);
  assert.match(prompt, /After this section it becomes: the cable strung taut up the pylon\./);
  assert.ok(artifact.content.shots[0].props.includes("cable-coil"));
  const composed = artifact.content.composed.map((row) => row.sketchPrompt).join(" ");
  assert.match(composed, /A tight coil full on its drum\./, "the section's state, as the prop's sentence");
  assert.doesNotMatch(composed, /coil of bundled cable/i, "the opening phrase is never composed once the object has changed");

  /* A section that writes no state keeps the latest one: the object stays changed. */
  const plan = artifacts.currentAcceptedPlanningArtifact(project.id, "plan.sections", "").content;
  const { composeSection } = await import("@/lib/projects/planning/stages/shots-shared");
  const quiet = { ...plan.sections[3], propStates: [] };
  const held = composeSection([{ ...artifact.content.shots[0], sectionIndex: 3 }], {
    plan: { ...plan, sections: plan.sections.map((section, index) => (index === 3 ? quiet : section)) },
    section: quiet,
    places: [artifacts.currentAcceptedPlanningArtifact(project.id, "design.place", artifact.content.shots[0].placeId).content],
    style: artifacts.currentAcceptedPlanningArtifact(project.id, "design.style", "").content,
    presence: artifacts.currentAcceptedPlanningArtifact(project.id, "design.presence", "").content,
    props: artifacts.currentAcceptedPlanningArtifact(project.id, "design.props", "").content.props,
    runSeed: plan.runSeed, names: NAMES, referenceSha256ByCharacter: {}, fps: 24,
  }, "artifact-held");
  assert.ok(held.panels[0], JSON.stringify(held.findings));
  assert.match(held.panels[0].sketchPrompt, /A tight coil full on its drum\./, "section 2's state carries into a section that writes none");

  /* A section that changes the object and never shows it is asked again. */
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    const answer = shotsAnswer(messages);
    return calls === 1 ? { shots: answer.shots.map((spec) => ({ ...spec, props: [] })) } : answer;
  };
  try {
    const again = await runStage(project.id, "shots", "1");
    assert.equal(again.job.status, "done", again.job.error ?? "");
    assert.match(planner.completionsFor("shots").at(-1).body.messages[1].content, /no shot declares it/, "STORY-UNSEEN asked a retake");
    assert.ok(again.artifact.content.shots.some((spec) => spec.props.includes("cable-coil")));
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("a photographic pitch is finished as a photograph: the brain's illustration finish never reaches the style, whose finish is the pitch's medium and colours and whose format words are its medium", async () => {
  /* 2026-09-25: the owner chose cinematic photoreal cyberpunk and the style came back "Colour illustration on matte paper stock, flat opaque pigment with visible brush edges", copied from the prompt's gouache example. Since design-style@2 code composes the finish (2026-09-26). */
  const { finishMediumFindings } = await import("@/lib/projects/planning/stages/design-style");
  const photo = { medium: { family: "photographic", phrase: "cinematic photoreal night photograph, neon tube light, hard contrast" } };
  const today = { formatTags: "colour illustration, matte paper stock", paletteGroups: [{ id: "bay", finishSentence: "Colour illustration on matte paper stock, flat opaque pigment with visible brush edges, magenta neon against terracotta clay." }] };
  assert.deepEqual(finishMediumFindings(today, photo).map((finding) => [finding.severity, finding.path]), [["gate", "formatTags"], ["gate", "paletteGroups[0].finishSentence"]]);
  const photographed = { formatTags: "cinematic night photograph, hard contrast", paletteGroups: [{ id: "bay", finishSentence: "A cinematic night photograph with hard contrast, magenta neon against terracotta clay and a midnight blue city, high contrast." }] };
  assert.deepEqual(finishMediumFindings(photographed, photo), []);
  /* A photograph's own colour and material names are not a medium: no false retake. */
  const named = { formatTags: "cinematic night photograph", paletteGroups: [{ id: "mezzanine", finishSentence: "A night photograph with crisp edges, cyan light bars over charcoal wire shelves, ink black shadows, graphite grey steel, pastel pink haze, brushed chrome and painted concrete, paper white plaster." }] };
  assert.deepEqual(finishMediumFindings(named, photo), []);
  assert.deepEqual(finishMediumFindings(today, { medium: { family: "painted", phrase: "gouache on toned paper" } }), [], "a painted pitch may be finished in paint");
  assert.deepEqual(finishMediumFindings(today, { medium: { family: "abstract", phrase: "luminous lines" } }), []);

  /* Through the stage: pitch A of the stub is photographic, and the brain still writes an illustration finish. */
  const project = await store.createProject({ name: `Photo ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  await store.setProjectSong(project.id, { ref: IDENTITY.ref, name: "Test Song", durationSeconds: SONG_SECONDS, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  await accept(project.id, "song-notes", (await runStage(project.id, "song-notes")).artifact.id);
  await accept(project.id, "look", (await runStage(project.id, "look")).artifact.id, { choice: "A" });
  const groups = (finish) => [
    { id: "frost", names: ["steel blue", "brass"], groupPhrase: "steel blue and brass", finishSentence: `${finish} steel blue cold and brass dome, crisp and cold, high contrast, the dark open around the dome.` },
    { id: "ember", names: ["amber", "ash grey"], groupPhrase: "amber over ash grey", finishSentence: `${finish} amber bulbs over ash grey ice, crisp and cold, high contrast, one warm light against the cold.` },
  ];
  const defaultStyle = DEFAULT_ANSWERS["design-style"];
  let calls = 0;
  DEFAULT_ANSWERS["design-style"] = () => {
    calls += 1;
    return styleAnswerForC({
      formatTags: "colour illustration, matte paper stock",
      paletteGroups: groups("Colour illustration on matte paper stock, flat opaque pigment with visible brush edges, fine film grain,"),
      sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "people" },
      /* Pitch A's own set pieces, so the arc answers each and nothing else asks for a retake. */
      lightArc: {
        start: "cold starlight through a shut dome",
        setPieces: [
          { name: "The shutter opens", adds: "a hard white band of starlight across the brass floor" },
          { name: "Frost climbs", adds: "white frost light along the iron stands" },
          { name: "The ice breaks", adds: "pale gold light in the open water" },
        ],
        turn: "",
      },
    });
  };
  try {
    const { job, artifact } = await runStage(project.id, "design-style");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(calls, 1, "nothing to retake: the brain's finish and format words are not what is kept");
    /* The medium phrase and the group's colours, no surface line (review of 8d9d8c5a: an empty finish left a sketch Image 1 no word to leave its medium by). */
    assert.deepEqual(artifact.content.paletteGroups.map((group) => group.finishSentence), [
      "photographic film still, crisp and cold, in steel blue and brass",
      "photographic film still, crisp and cold, in amber and ash grey",
    ], "a photograph's finish is its medium and its colours");
    assert.equal(artifact.content.formatTags, "photographic film still, crisp and cold", "the format words are the pitch's medium phrase");
    assert.ok(!artifact.findings.some((finding) => finding.code === "FINISH-MEDIUM" || finding.code === "GRAIN"), JSON.stringify(artifact.findings));
  } finally {
    DEFAULT_ANSWERS["design-style"] = defaultStyle;
  }
});

test("the light law is a tonal range: one that counts sources or says 'every frame' is asked again once, and no place is handed the light law as furniture", async () => {
  /* 2026-09-25, the cyberpunk style: its light law became "a single dominant tube light" in five sketch prompts and one camera destination. */
  const { lightLawFindings } = await import("@/lib/projects/planning/stages/design-style");
  const cyber = lightLawFindings({ lightLaw: "Deep shadow with a single dominant tube source in every frame; the dark retains visible texture." });
  assert.deepEqual(cyber.map((finding) => [finding.code, finding.severity, finding.retake, finding.path]), [["LIGHT-EVERY-FRAME", "gate", "once", "lightLaw"]]);
  for (const law of ["Deep shadow with one warm source; the dark keeps its detail.", "Light in every panel falls from above.", "A dominant glare.", "One cold source from the left."]) {
    assert.equal(lightLawFindings({ lightLaw: law }).length, 1, law);
  }
  for (const law of ["Deep, soft-edged shadow and light that falls hard where it lands; the dark keeps its detail.", "Deep dark with thin bright lines; the dark stays open.", "Low contrast, the dark lifted and even, the highlights soft."]) {
    assert.deepEqual(lightLawFindings({ lightLaw: law }), [], law);
  }

  /* Through the stage: asked again once, and the tonal law is kept. */
  const project = await store.createProject({ name: `Light ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  await store.setProjectSong(project.id, { ref: IDENTITY.ref, name: "Test Song", durationSeconds: SONG_SECONDS, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  await accept(project.id, "song-notes", (await runStage(project.id, "song-notes")).artifact.id);
  await accept(project.id, "look", (await runStage(project.id, "look")).artifact.id, { choice: "C" });
  const defaultStyle = DEFAULT_ANSWERS["design-style"];
  let calls = 0;
  DEFAULT_ANSWERS["design-style"] = () => {
    calls += 1;
    return styleAnswerForC(calls === 1 ? { lightLaw: "Deep dark with a single dominant line of current in every frame; the dark stays open." } : {});
  };
  try {
    const { job, artifact } = await runStage(project.id, "design-style");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(calls, 2, "the source-counting law was asked again");
    const prompts = planner.completionsFor("design-style").slice(-2).map((entry) => entry.body.messages[1].content);
    assert.match(prompts[0], /- lightLaw: the piece's TONAL RANGE in one sentence[^\n]*Never a count of light sources, never "every frame"/);
    assert.match(prompts[0], /actionsAllowed \(WHOLE-BODY actions done without the hands/);
    assert.match(prompts[1], /- lightLaw: The light law says "single"/);
    assert.equal(artifact.content.lightLaw, "Deep dark with thin bright lines; the dark stays open.");
    assert.ok(!artifact.findings.some((finding) => finding.code === "LIGHT-EVERY-FRAME"), JSON.stringify(artifact.findings));
    await accept(project.id, "design-style", artifact.id);
  } finally {
    DEFAULT_ANSWERS["design-style"] = defaultStyle;
  }
  await accept(project.id, "design-presence", (await runStage(project.id, "design-presence")).artifact.id);
  const place = await runStage(project.id, "design-place", "the-pylon-orchard");
  assert.equal(place.job.status, "done", place.job.error ?? "");
  const placePrompt = planner.completionsFor("design-place").at(-1).body.messages[1].content;
  assert.match(placePrompt, /=== THE PIECE ===\nWorld: /);
  assert.doesNotMatch(placePrompt, /^Light:/m, "a place is never handed the light law");
  assert.doesNotMatch(placePrompt, /thin bright lines/);
});

/* ------------------------------------------------------------ the shots */

test("shots: one pass per planned section; composed from the design, no name, the paragraph verbatim, holds exactly the bars", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const table = await routes.readPlanningStageTable(project.id);
  const shotsRow = table.body.stages.find((stage) => stage.stage === "shots");
  assert.deepEqual(shotsRow.keys.map((row) => row.key), ["0", "1", "2", "3"]);
  assert.deepEqual(table.body.stages.map((stage) => stage.stage).slice(-3), ["section-plan", "shots", "revise-panel"]);
  await assert.rejects(routes.queuePlanningRun(project.id, "shots", { key: "9" }), (error) => error.status === 409);

  const { job, artifact } = await runStage(project.id, "shots", "1");
  assert.equal(job.status, "done", job.error ?? "");
  /* Only the section's own place is recorded, so another section's place can move without staling this one. */
  assert.deepEqual(
    Object.keys(artifact.inputs).sort(),
    ["design.place:the-cable-river", "design.presence:", "design.props:", "design.style:", "plan.sections:", "song.notes:", "source.cast:"],
  );
  const content = artifact.content;
  assert.equal(content.sectionIndex, 1);
  assert.equal(content.sceneNumber, 2);
  assert.equal(content.shots.length, content.composed.length);
  const place = artifacts.currentAcceptedPlanningArtifact(project.id, "design.place", "the-cable-river").content;
  for (const row of content.composed) {
    assert.ok(row.sketchPrompt.includes(place.paragraph), "the place paragraph, verbatim");
    for (const name of NAMES) assert.doesNotMatch(row.sketchPrompt, new RegExp(`\\b${name}\\b`), "no cast name in render text");
    for (const name of NAMES) assert.doesNotMatch(row.motionPrompt, new RegExp(`\\b${name}\\b`), "no cast name in clip text");
    assert.doesNotMatch(row.motionPrompt, /\b(?:tripod|dolly|crane|gimbal|camera)\b/i, "no equipment in the clip text");
    assert.match(row.motionPrompt, /The view (?:pushes slowly in toward|pulls slowly back from) the (?:gravel track|steel fence|concrete hut)\./);
  }
  const plan = artifacts.currentAcceptedPlanningArtifact(project.id, "plan.sections", "").content;
  content.composed.forEach((row, index) => {
    assert.equal(row.holdSeconds, plan.sections[1].slots[index].bars * plan.sections[1].barSeconds, "exactly the slot's bars");
  });
  /* The prompt shows places by their furniture, never their paragraph (Q16). */
  const prompt = JSON.parse(roomRows(project.id, "shots").at(-1).prompt_json)[1].content;
  assert.doesNotMatch(prompt, new RegExp(place.paragraph.slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(prompt, /furniture: gravel track; steel fence; concrete hut/);
  assert.doesNotMatch(prompt, /Wren/, "the prompt names nobody");
  assert.ok(!artifact.findings.some((finding) => finding.severity === "block" || finding.severity === "gate"), JSON.stringify(artifact.findings));
});

test("shots: a slot the checks refuse is retaken alone; the kept slots stay; a cut answer is never parsed", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const before = planner.completionsFor("shots").length;
  let firstAnswer;
  planner.queue("shots", { truncated: { shots: [] } });
  /* Slot 1 names the character: the composer refuses it, and only slot 1 is asked again. Built from the real prompt. */
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    if (calls === 1) {
      firstAnswer = shotsAnswer(messages, (slot) => (slot === 1 ? { words: "Wren drifts along the steel fence, current climbing the lattice beside it." } : {}));
      return firstAnswer;
    }
    return shotsAnswer(messages);
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "0");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(planner.completionsFor("shots").length - before, 3, "cut, slipped, then only the refused slot");
    assert.deepEqual(artifact.metrics.attempts.map((row) => row.outcome), ["truncated", "ok", "ok"]);
    const retake = planner.completionsFor("shots").at(-1).body.messages[1].content;
    assert.match(retake, /holding ONLY slots 1, each with its slot number/);
    assert.doesNotMatch(retake, /Wren drifts/, "the refused words are never sent back");
    assert.deepEqual(artifact.content.shots[0], { ...firstAnswer.shots[0], sectionIndex: 0, motion: firstAnswer.shots[0].motion }, "slot 0 kept from the first answer");
    assert.doesNotMatch(artifact.content.shots[1].words, /Wren/);
    assert.ok(!artifact.findings.some((finding) => finding.code === "name-in-render-text"));
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: a partial retake the schema refuses is repaired against the same kept slots, never rewritten whole", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const before = planner.completionsFor("shots").length;
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  let firstAnswer;
  let refusedRetake;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    /* Slot 1 names the character: only slot 1 is asked again. */
    if (calls === 1) {
      firstAnswer = shotsAnswer(messages, (slot) => (slot === 1 ? { words: "Wren drifts along the steel fence, current climbing the lattice beside it." } : {}));
      return firstAnswer;
    }
    /* The retake of slot 1 aims its view at a relation, not a thing in the place: the schema refuses it. */
    if (calls === 2) {
      refusedRetake = shotsAnswer(messages, (slot) => (slot === 1
        ? { motion: { subject: "it drifts a little closer", envStems: [], move: "push-in", destination: "what stands above the opening frame" } }
        : {}));
      return refusedRetake;
    }
    return shotsAnswer(messages);
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "0");
    assert.equal(job.status, "done", job.error ?? "");
    assert.deepEqual(artifact.metrics.attempts.map((row) => [row.attempt, row.repair ?? null, row.outcome]), [[1, null, "ok"], [2, null, "invalid"], [2, 1, "ok"]]);
    assert.match(artifact.metrics.attempts[1].error, /motion\.destination must be one of the place's furniture or lights/);
    const sent = planner.completionsFor("shots").slice(before);
    assert.equal(sent.length, 3, "one answer, one partial retake, one repair");
    const retakePrompt = sent[1].body.messages[1].content;
    const repairPrompt = sent[2].body.messages[1].content;
    assert.match(retakePrompt, /holding ONLY slots 1, each with its slot number/);
    assert.ok(repairPrompt.startsWith(retakePrompt), "the repair repeats the partial retake's prompt, still asking only for slot 1");
    assert.ok(repairPrompt.includes(JSON.stringify(refusedRetake)), "with the retake's own answer, verbatim");
    assert.match(repairPrompt, /motion\.destination must be one of the place's furniture or lights/);
    assert.equal(sent[2].body.temperature, PLANNER_REPAIR.temperature);
    assert.equal(sent[2].body.chat_template_kwargs.enable_thinking, false);
    /* The repair's slot 1 merged into the kept slot 0, exactly as the retake's would have been. */
    assert.deepEqual(artifact.content.shots[0], { ...firstAnswer.shots[0], sectionIndex: 0, motion: firstAnswer.shots[0].motion }, "slot 0 kept from the first answer");
    assert.doesNotMatch(artifact.content.shots[1].words, /Wren/);
    assert.notEqual(artifact.content.shots[1].motion.destination, "what stands above the opening frame");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: a retake that rewrites slots it was not asked for keeps the kept ones; an empty slot's aim is dropped, not refused", async () => {
  /* 2026-09-25, Love Has a Shape section 1: a retake asked for four slots rewrote a fifth with an empty slot's gaze, and the whole answer was thrown away. */
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  let firstAnswer;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    if (calls === 1) {
      firstAnswer = shotsAnswer(messages, (slot) => (slot === 1
        ? { words: "Wren drifts along the steel fence, current climbing the lattice beside it." }
        : slot === 0 ? { head: "profile-left", gazeTarget: "steel fence" } : {}));
      return firstAnswer;
    }
    /* Asked for slot 1 only, it writes every slot again, slot 0 into a place that is not the section's. */
    const facts = shotsPromptFacts(messages);
    assert.deepEqual(facts.retakeSlots, [1]);
    return { shots: facts.slots.map((slot) => shotSpec(facts, slot, slot === 0 ? { placeId: "nowhere" } : {})) };
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "0");
    assert.equal(job.status, "done", job.error ?? "");
    assert.deepEqual(artifact.metrics.attempts.map((row) => row.outcome), ["ok", "ok"], "neither answer is thrown away");
    assert.equal(artifact.content.shots[0].placeId, firstAnswer.shots[0].placeId, "slot 0 kept from the first answer, the unasked rewrite not read");
    assert.equal(artifact.content.shots[0].head, null, "nobody in slot 0: no head");
    assert.equal(artifact.content.shots[0].gazeTarget, null, "nobody in slot 0: no gaze");
    assert.doesNotMatch(artifact.content.shots[1].words, /Wren/);
    assert.ok(artifact.findings.some((finding) => finding.code === "RETAKE-EXTRA"), JSON.stringify(artifact.findings.map((finding) => finding.code)));
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: the budget grows with the section's slots, and a prop named by its words or out of its place is dropped, not refused", async () => {
  /* 2026-09-25: nine slots were cut off at 12,000 tokens on every first call, and a nine-slot answer was thrown away over one prop id. */
  const { shotsBudget } = await import("@/lib/projects/planning/stages/shots-shared");
  assert.equal(shotsBudget(2), 12_000, "a small section keeps the stage's budget");
  assert.ok(shotsBudget(9) >= 17_000, "nine slots: past the 12,000 that cut them off twice");
  assert.equal(shotsBudget(16), 24_000, "the ceiling: doubled after cuts, it still fits the 64K context with the prompt");
  const project = await designedProject();
  /* The stub cuts two slots a section; section 1 is cut as finely as its bars allow, so its budget is past the floor. */
  const defaultPlan = DEFAULT_ANSWERS["section-plan"];
  DEFAULT_ANSWERS["section-plan"] = (messages) => sectionPlanAnswer(messages, (index) => (index === 1 ? { slotCount: 40 } : {}));
  try {
    await acceptedPlan(project);
  } finally {
    DEFAULT_ANSWERS["section-plan"] = defaultPlan;
  }
  const plan = artifacts.currentAcceptedPlanningArtifact(project.id, "plan.sections", "").content;
  assert.ok(shotsBudget(plan.sections[1].slots.length) > 12_000, `section 1 has ${plan.sections[1].slots.length} slots`);
  const props = artifacts.currentAcceptedPlanningArtifact(project.id, "design.props", "").content.props;
  const before = planner.completionsFor("shots").length;
  const defaultShots = DEFAULT_ANSWERS.shots;
  DEFAULT_ANSWERS.shots = (messages) => shotsAnswer(messages, (slot) => (slot === 0 ? { props: ["A Glowing Thing", props[0].id] } : {}));
  try {
    const { job, artifact } = await runStage(project.id, "shots", "1");
    assert.equal(job.status, "done", job.error ?? "");
    const call = planner.completionsFor("shots")[before];
    assert.equal(call.body.max_tokens, shotsBudget(plan.sections[1].slots.length), "the first call carries the section's budget");
    const place = artifact.content.shots[0].placeId;
    const kept = props[0].allowedPlaceIds.includes(place) ? [props[0].id] : [];
    assert.deepEqual(artifact.content.shots[0].props, kept, "the misnamed prop dropped; the design's own kept where it is allowed");
    assert.ok(artifact.findings.some((finding) => finding.code === "PROP-DROPPED" && finding.match === "A Glowing Thing"), JSON.stringify(artifact.findings));
    assert.ok(!artifact.metrics.attempts.some((row) => row.outcome === "invalid"), `no answer thrown away: ${JSON.stringify(artifact.metrics.attempts)}`);
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: a view aimed at a prop of the place travels to it, and a slot set outside a one-place section is moved in, not refused", async () => {
  /* 2026-09-25, Love Has a Shape section 2: three answers thrown away over "clay-lump" as a destination and a slot set in another place. */
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    const facts = shotsPromptFacts(messages);
    const elsewhere = PLACE_IDS.find((id) => !facts.places.some((place) => place.id === id));
    return shotsAnswer(messages, (slot) => (slot === 0
      ? { motion: { subject: null, envStems: [], move: "push-in", destination: "cable-coil" } }
      : slot === 1 ? { placeId: elsewhere } : {}));
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "1");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(artifact.metrics.attempts[0].outcome, "ok", JSON.stringify(artifact.metrics.attempts[0]));
    const [first, second] = artifact.content.shots;
    assert.equal(first.motion.destination, "a coil of bundled cable", "the prop's own phrase");
    assert.ok(first.props.includes("cable-coil"), "declared on the slot, so the board holds it");
    assert.match(artifact.content.composed[0].motionPrompt, /toward a coil of bundled cable\./);
    const plan = artifacts.currentAcceptedPlanningArtifact(project.id, "plan.sections", "").content;
    assert.equal(second.placeId, plan.sections[1].placeIds[0], "moved into the section's one place");
    const codes = artifact.findings.map((finding) => finding.code);
    assert.ok(codes.includes("DESTINATION-PROP") && codes.includes("PLACE-MOVED"), JSON.stringify(codes));
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: a destination that is not a piece of the place, and a subject on an empty panel, are held to the place", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    return shotsAnswer(messages, (slot) => (calls === 1 && slot === 0
      ? { motion: { subject: null, envStems: [], move: "push-in", destination: "what stands above the opening frame" } }
      : slot === 0 ? { motion: { subject: "a figure walks in", envStems: [], move: "pull-back", destination: "concrete hut" } } : {}));
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "2");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(artifact.metrics.attempts[0].outcome, "invalid");
    assert.match(artifact.metrics.attempts[0].error, /motion\.destination must be one of the place's furniture or lights/);
    assert.equal(artifact.content.shots[0].motion.subject, null, "a subject on a panel with nobody in it is dropped");
    assert.ok(artifact.findings.some((finding) => finding.code === "MOTION-SUBJECT"));
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: a cast id outside the piece is refused with the piece's cast named, so a repair can pick one", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    return shotsAnswer(messages, (slot) => (calls === 1 && slot === 1 ? { presence: { kind: "cast", characterId: "figure-1", wardrobe: "upper" } } : {}));
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "2");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(artifact.metrics.attempts[0].outcome, "invalid");
    assert.match(artifact.metrics.attempts[0].error, /"figure-1", not one of the piece's cast \(/);
    assert.ok(artifact.metrics.attempts[0].error.includes(`(${CAST_IDS.wisp})`), "the refusal names the one being this piece casts");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

test("shots: an unnamed person written as \"a figure\" is refused with what to write instead, so a repair can name a kind of person", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  let calls = 0;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    return shotsAnswer(messages, (slot) => (slot === 0
      ? { presence: { kind: "anonymous", what: calls === 1 ? "a lone figure" : "a man in a dark coat" } }
      : {}));
  };
  try {
    const { job, artifact } = await runStage(project.id, "shots", "2");
    assert.equal(job.status, "done", job.error ?? "");
    assert.equal(artifact.metrics.attempts[0].outcome, "invalid");
    assert.match(artifact.metrics.attempts[0].error, /presence\.what is "a lone figure": "a figure" is drawn as a flat cut-out/);
    assert.equal(artifact.content.shots[0].presence.what, "a man in a dark coat");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
});

/* ------------------------------------------------------------ onto the board */

test("accepting a section's shots puts it on the board through replaceStoryboardSection, with the plan's motion and lane", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const { artifact } = await runStage(project.id, "shots", "3");
  const accepted = await accept(project.id, "shots", artifact.id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  const board = (await store.getProject(project.id)).storyboardBoard;
  const panels = board.panels.filter((panel) => panel.sceneNumber === 4).sort((a, b) => a.order - b.order);
  assert.equal(panels.length, artifact.content.shots.length);
  const plan = artifacts.currentAcceptedPlanningArtifact(project.id, "plan.sections", "").content;
  panels.forEach((panel, index) => {
    assert.equal(panel.sketchPrompt, artifact.content.composed[index].sketchPrompt, "the words the card showed");
    assert.equal(panel.holdSeconds, plan.sections[3].slots[index].bars * plan.sections[3].barSeconds);
    assert.equal(panel.plan.composedSha256, sha256Hex(panel.sketchPrompt));
    assert.equal(panel.plan.lane, "i2v");
    assert.deepEqual(panel.plan.motion.layers, ["drums", "lowHits", "sub"]);
    assert.equal(panel.plan.motion.destination, artifact.content.shots[index].motion.destination);
    assert.deepEqual(panel.plan.frame, artifact.content.shots[index].frame);
  });
  /* The contract on the board is the one derived from the accepted style. */
  const style = artifacts.currentAcceptedPlanningArtifact(project.id, "design.style", "").content;
  assert.equal(board.styleContract.world, style.world);
  /* The board's own checks see the section as planned: T2 and T4 clean for scene 4. */
  const { storyboardBoardFindingsNow } = await import("@/lib/projects/board-lint-context-server");
  const findings = storyboardBoardFindingsNow(await store.getProject(project.id));
  assert.ok(!findings.some((finding) => ["T2", "T4", "T5"].includes(finding.code) && finding.scope.id === "scene.4"), JSON.stringify(findings.filter((f) => f.scope.id === "scene.4")));

  /* A person's panel in the scene refuses a re-projection until it is confirmed (R7). */
  const edited = await store.updateStoryboardPanel(project.id, panels[0].id, { sketchPrompt: `${panels[0].sketchPrompt} The artist adds this.` });
  assert.ok(edited);
  const changed = { ...artifact.content, shots: artifact.content.shots.map((spec, index) => (index === 1 ? { ...spec, beat: "A new beat" } : spec)) };
  const refused = await routes.savePlanningArtistEdit(project.id, "shots", { key: "3", content: changed });
  assert.equal(refused.body.projection.status, "failed");
  assert.match(refused.body.projection.error, /written or edited by hand/);
  assert.equal((await store.getProject(project.id)).storyboardBoard.panels.find((panel) => panel.id === panels[0].id).sketchPrompt, edited.sketchPrompt, "the artist's words stand");
  const confirmed = await routes.savePlanningArtistEdit(project.id, "shots", { key: "3", content: changed, confirm: [panels[0].id] });
  assert.equal(confirmed.body.projection.status, "done", confirmed.body.projection.error);
  const after = (await store.getProject(project.id)).storyboardBoard.panels.filter((panel) => panel.sceneNumber === 4).sort((a, b) => a.order - b.order);
  assert.equal(after[1].beat, "A new beat");
  assert.ok(!after.some((panel) => panel.sketchPrompt.includes("The artist adds this.")), "confirmed, the section replaced it");
});

/* ------------------------------------------------------------ the revision */

test("revise-panel: one spec against one finding; kept only when the finding is gone and nothing new fires; not stale against itself", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  /* Section 1's slot 0 says "key light": W2 holds it at every retake, so the kept shots carry the finding. */
  const defaultShots = DEFAULT_ANSWERS.shots;
  DEFAULT_ANSWERS.shots = (messages) => shotsAnswer(messages, (slot) => (slot === 0
    ? { words: `the gravel track under a hard key light, rows of lattice towers behind, slot 0 of section ${shotsPromptFacts(messages).sectionIndex}.` }
    : {}));
  let shots;
  try {
    shots = await runStage(project.id, "shots", "1");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
  assert.ok(shots.artifact.findings.some((finding) => finding.code === "W2" && finding.path.startsWith("shots[0]")), JSON.stringify(shots.artifact.findings));
  await accept(project.id, "shots", shots.artifact.id);

  /* The first rewrite keeps the jargon (not kept, retaken); the second clears it. */
  planner.queue(
    "revise-panel",
    (() => ({ shot: { ...shots.artifact.content.shots[0], words: "the gravel track under a key light again, lattice towers in rows." } }))(),
    (() => ({ shot: { ...shots.artifact.content.shots[0], words: "the gravel track under low warm light, rows of lattice towers behind it." } }))(),
  );
  const revised = await runStage(project.id, "revise-panel", "1");
  assert.equal(revised.job.status, "done", revised.job.error ?? "");
  assert.equal(revised.artifact.kind, "plan.shots");
  assert.equal(revised.artifact.passVersion, `revise-panel@2#${PLANNER_PROMPT_BINDING_VERSION}`);
  assert.deepEqual(revised.artifact.content.revisions.map((row) => [row.slot, row.code, row.kept]), [[0, "W2", true]]);
  assert.match(revised.artifact.content.shots[0].words, /low warm light/);
  assert.deepEqual(revised.artifact.content.shots[1], shots.artifact.content.shots[1], "the other slot is untouched");
  assert.equal(revised.artifact.metrics.attempts.length, 2, "the rewrite that kept the finding was retaken");
  const prompt = JSON.parse(roomRows(project.id, "revise-panel")[0].prompt_json)[1].content;
  assert.match(prompt, /=== THE FINDING \(W2\) ===/);
  const place = artifacts.currentAcceptedPlanningArtifact(project.id, "design.place", "the-cable-river").content;
  assert.doesNotMatch(prompt, new RegExp(place.paragraph.slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "never the paragraph");
  assert.ok(Object.keys(revised.artifact.inputs).includes("plan.shots:1"));

  const done = await accept(project.id, "revise-panel", revised.artifact.id);
  assert.equal(done.body.projection.status, "done", done.body.projection.error);
  assert.equal(done.body.stale, false, "a revision is not stale against the version it replaced");
  const table = await routes.readPlanningStageTable(project.id);
  const row = table.body.stages.find((stage) => stage.stage === "shots").keys.find((entry) => entry.key === "1");
  assert.equal(row.status, "accepted");
  const panel = (await store.getProject(project.id)).storyboardBoard.panels.find((entry) => entry.sceneNumber === 2 && entry.plan?.slot === 0);
  assert.match(panel.sketchPrompt, /low warm light/, "the revision is on the board");
});

test("revise-panel: a rewrite that raises a new finding is not kept; the slot keeps its accepted spec and the revision says why", async () => {
  const project = await designedProject();
  await acceptedPlan(project);
  const defaultShots = DEFAULT_ANSWERS.shots;
  DEFAULT_ANSWERS.shots = (messages) => shotsAnswer(messages, (slot) => (slot === 0 ? { words: "the gravel track under a hard key light, lattice towers in rows behind." } : {}));
  let shots;
  try {
    shots = await runStage(project.id, "shots", "2");
  } finally {
    DEFAULT_ANSWERS.shots = defaultShots;
  }
  await accept(project.id, "shots", shots.artifact.id);
  const worse = { shot: { ...shots.artifact.content.shots[0], words: "the gravel track with a sign reading OPEN over the hut, towers behind." } };
  planner.queue("revise-panel", worse, worse, worse);
  const revised = await runStage(project.id, "revise-panel", "2");
  assert.equal(revised.job.status, "done", revised.job.error ?? "");
  const [revision] = revised.artifact.content.revisions;
  assert.equal(revision.kept, false);
  assert.match(revision.reason, /raised/);
  assert.deepEqual(revised.artifact.content.shots[0], shots.artifact.content.shots[0], "the accepted spec stands");
  assert.ok(revised.artifact.findings.some((finding) => finding.code === "REVISION"));
});

test("shots and the revision wait for their upstream; a revision refuses when nothing needs revising", async () => {
  const project = await designedProject();
  await assert.rejects(routes.queuePlanningRun(project.id, "shots", { key: "0" }), (error) => error.status === 409);
  await acceptedPlan(project);
  const shots = await runStage(project.id, "shots", "0");
  assert.ok(!shots.artifact.findings.some((finding) => finding.severity === "block" || finding.severity === "gate"), JSON.stringify(shots.artifact.findings));
  await accept(project.id, "shots", shots.artifact.id);
  const revision = await runStage(project.id, "revise-panel", "0");
  assert.equal(revision.job.status, "failed");
  assert.match(revision.job.error, /Nothing to revise/);
});

/* ------------------------------------------------------------ no bleed */

/** Give a library character an adopted reference in the sandbox's own library file; returns its sha. */
async function plantReference(characterId) {
  const file = path.join(dataDir, "characters.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const sha = randomUUID().replace(/-/g, "").repeat(2);
  const character = db.characters.find((candidate) => candidate.id === characterId);
  character.sourceArtifact = {
    ref: { filename: "front.png", subfolder: `character-library/${characterId}`, type: "output" },
    artifactId: `sha256:${sha}`, artifactSha256: sha, byteLength: 1024, provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-25T00:00:00.000Z",
  };
  await fs.writeFile(file, JSON.stringify(db, null, 2));
  return sha;
}

test("shots compose a wardrobe confirmed against the character's adopted reference: on the card and on the board (D5)", async () => {
  /* Neither the shots pass nor its projection handed the composer the reference shas, so a confirmed wardrobe never composed (2026-09-25). */
  const project = await designedProject();
  const against = await plantReference(CAST_IDS.wisp);
  const ring = "It wears a thin copper ring at its centre.";
  const wardrobe = { text: { upper: ring, full: ring, hand: "", back: "" }, origin: "brain-proposal", confirmedBy: "artist", confirmedAgainstSha256: against };
  const presence = artifacts.currentAcceptedPlanningArtifact(project.id, "design.presence", "").content;
  const edited = await routes.savePlanningArtistEdit(project.id, "design-presence", {
    key: "",
    content: { ...presence, people: presence.people.map((person) => ({ ...person, wardrobe })) },
  });
  assert.ok(edited.body.artifact ?? edited.body, "the artist's presence is saved");
  await acceptedPlan(project);
  const { job, artifact } = await runStage(project.id, "shots", "3");
  assert.equal(job.status, "done", job.error ?? "");
  const cast = artifact.content.shots.map((spec, index) => (spec.presence.kind === "cast" ? index : null)).filter((index) => index !== null);
  assert.ok(cast.length > 0, "the section has a cast slot to dress");
  for (const index of cast) assert.ok(artifact.content.composed[index].sketchPrompt.endsWith(ring), "the card shows the confirmed wardrobe, last");
  const accepted = await accept(project.id, "shots", artifact.id);
  assert.equal(accepted.body.projection.status, "done", accepted.body.projection.error);
  const panels = (await store.getProject(project.id)).storyboardBoard.panels.filter((panel) => panel.sceneNumber === 4).sort((a, b) => a.order - b.order);
  for (const index of cast) assert.ok(panels[index].sketchPrompt.endsWith(ring), "the board carries it too");
  /* Re-adopting the reference withdraws the confirmation: writing the section again drops the words. */
  await plantReference(CAST_IDS.wisp);
  const rewritten = await accept(project.id, "shots", artifact.id);
  assert.equal(rewritten.body.projection.status, "done", rewritten.body.projection.error);
  const after = (await store.getProject(project.id)).storyboardBoard.panels.filter((panel) => panel.sceneNumber === 4).sort((a, b) => a.order - b.order);
  for (const index of cast) assert.ok(!after[index].sketchPrompt.includes(ring), "confirmed against an earlier reference: nothing composed");
});

test("NO BLEED 1 for the plan: another project's places never reach this project's section plan or shots prompts", async () => {
  const a = await designedProject({
    place: (answer) => ({
      ...answer,
      paragraph: answer.paragraph.replace("a steel fence", "a granite quern"),
      furniture: answer.furniture.map((entry) => (entry === "steel fence" ? "granite quern" : entry)),
    }),
  });
  await acceptedPlan(a);
  await runStage(a.id, "shots", "0");
  const b = await designedProject();
  await acceptedPlan(b);
  await runStage(b.id, "shots", "0");
  const prompts = cockpitDb().prepare("SELECT prompt_json FROM room_passes WHERE project_id = ? AND pass IN ('section-plan', 'shots')").all(b.id)
    .map((row) => JSON.parse(row.prompt_json));
  assert.ok(prompts.length >= 2);
  for (const messages of prompts) {
    assert.deepEqual(messages.map((message) => message.role), ["system", "user"], "a fresh request");
    const text = messages.map((message) => message.content).join("\n");
    assert.doesNotMatch(text, /granite quern/, "A's furniture never reaches B");
    assert.ok(!text.includes(a.name), "B's prompt never names project A");
  }
  assert.ok(prompts.some((messages) => messages[1].content.includes("steel fence")), "B's prompts carry B's own furniture");
});
