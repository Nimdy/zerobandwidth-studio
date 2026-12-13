/**
 * THE DP PASS (2026-09-02): the director of photography may change a panel's
 * MOTION line and CAMERA and nothing else. Held, against a real sandboxed
 * store and a fake brain: a change lands through the panel write; a motion
 * with a camera word, outside the word window, or unchanged is refused and
 * the old line stands; an unknown camera is refused; picture words are never
 * touched; a scene whose read throws is a note, never the pass's failure.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "dp-pass-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const DP = await import("@/lib/projects/dp-pass");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

async function boardWithTwoScenes() {
  const project = await store.createProject({ name: `DP ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const add = (sceneNumber, beat, motion, camera) => store.addStoryboardPanel(project.id, {
    beat, sketchPrompt: `${beat}: a wet rooftop at first light, the city below under low cloud`, sceneNumber, camera, holdSeconds: 4, motion,
  });
  const p1 = await add(1, "the roof", "a sense of dawn", "static");
  const p2 = await add(1, "the city", "the cloud lifts", "static");
  const p3 = await add(2, "the signal", "a light pulses, gathers, and steadies into one held point", "push-in");
  return { project, p1, p2, p3 };
}

const PANELS = (ps) => ps.map((p) => ({ id: p.id, order: p.order, sceneNumber: p.sceneNumber, beat: p.beat, sketchPrompt: p.sketchPrompt, motion: p.motion ?? null, camera: p.camera, shotSize: p.shotSize ?? null, holdSeconds: p.holdSeconds }));

test("parse keeps only real changes: word window, no camera words, known camera ids, and nothing unchanged", async () => {
  const { p1, p2, p3 } = await boardWithTwoScenes();
  const panels = PANELS([p1, p2]);
  const changes = DP.parseDpPass({ panels: [
    { index: 1, motion: "The first light reaches the wet roof, finds the puddles one by one, and holds on the far edge.", camera: "push-in", note: "no verb before" },
    { index: 2, motion: "the cloud lifts", camera: "orbit", note: "" },
  ] }, panels);
  assert.equal(changes.length, 1, "panel 2 sent nothing valid: motion unchanged, camera unknown");
  assert.equal(changes[0].panelId, p1.id);
  assert.match(changes[0].motion, /^The first light reaches/);
  assert.equal(changes[0].camera, "push-in");
  assert.equal(changes[0].note, "no verb before");

  const why = [];
  const refused = DP.parseDpPass({ panels: [
    { index: 1, motion: "The camera pushes in slowly as the light reaches the roof and holds there.", camera: "static" },
    { index: 2, motion: "cloud lifts now", camera: "orbit" },
  ] }, panels, why);
  assert.equal(refused.length, 0, "a camera word in a motion line is refused; a three-word line is refused; an unchanged camera is no change");
  /* EVERY REFUSAL SAYS WHY: the pass record reads it. */
  assert.deepEqual(why.map((r) => r.what), ["the roof motion", "the city motion", "the city camera"]);
  assert.match(why[0].reason, /camera word/);
  assert.match(why[1].reason, /3 words, under the floor/);
  assert.match(why[2].reason, /"orbit" is not a move/);

  const byPosition = DP.parseDpPass({ panels: [{ motion: "x" }, { motion: "y", camera: "tilt-up" }] }, panels);
  assert.deepEqual(byPosition.map((c) => [c.panelId, c.camera]), [[p2.id, "tilt-up"]], "no index: matched by position; a bad motion does not block a good camera");
  assert.equal(DP.parseDpPass("nope", panels).length, 0);
  assert.equal(DP.parseDpPass({ panels: [{ index: 9, motion: "far out of range for this scene, so it is dropped on the floor", camera: "push-in" }] }, PANELS([p3])).length, 0);
});

test("the pass reads every scene in parallel, writes only motion and camera, and turns a thrown scene into a note", async () => {
  const { project, p1, p2, p3 } = await boardWithTwoScenes();
  const seen = [];
  const result = await DP.runDpPass({ projectId: project.id }, {
    chat: async (messages) => {
      seen.push(messages);
      const scene = /reading scene (\d+) of (\d+)/.exec(messages[0].content);
      assert.equal(scene[2], "2", "two scenes on the board");
      if (scene[1] === "2") throw new Error("brain down");
      return JSON.stringify({ panels: [
        { index: 1, motion: "The first light reaches the wet roof, finds the puddles one by one, and holds on the far edge.", camera: "push-in", note: "no verb before" },
        { index: 2, motion: "the cloud lifts", camera: "crane-pull-back", note: "reveal the city" },
      ] });
    },
  });
  assert.equal(result.outcome, "read");
  assert.equal(result.read, 3);
  assert.equal(seen.length, 2, "one call per scene");
  assert.match(seen[0][1].content, /1\. the roof \| 4s \| unset \| camera static\n   picture: the roof: a wet rooftop/, "the DP sees the panel as the writer wrote it");
  assert.match(seen[0][1].content, /motion: a sense of dawn/);
  assert.deepEqual(result.changed.map((c) => [c.panelId, c.motion !== undefined, c.camera]), [[p1.id, true, "push-in"], [p2.id, false, "crane-pull-back"]]);
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /Scene 2 could not be read: brain down/);
  assert.equal(result.refused.length, 0, "every scene-1 answer was applied");

  const after = await store.getProject(project.id);
  const byId = Object.fromEntries(after.storyboardBoard.panels.map((p) => [p.id, p]));
  assert.match(byId[p1.id].motion, /^The first light reaches/);
  assert.equal(byId[p1.id].camera, "push-in");
  assert.equal(byId[p1.id].sketchPrompt, p1.sketchPrompt, "picture words are never touched");
  assert.equal(byId[p2.id].motion, "the cloud lifts", "an unchanged motion stands");
  assert.equal(byId[p2.id].camera, "crane-pull-back");
  assert.equal(byId[p3.id].motion, p3.motion, "the thrown scene is untouched");
  assert.equal(byId[p3.id].camera, "push-in");
});

test("no panels is an outcome, not a call", async () => {
  const project = await store.createProject({ name: "empty" });
  await store.createStoryboardBoard(project.id, "A board");
  const result = await DP.runDpPass({ projectId: project.id }, { chat: async () => { throw new Error("never called"); } });
  assert.equal(result.outcome, "no-panels");
  assert.equal((await DP.runDpPass({ projectId: "missing" }, { chat: async () => "" })).outcome, "no-project");
});

test("the DP writes the red subject arrows from its motion line, in the panel's own frame, and refuses ones the sheet could not draw (2026-09-04)", async () => {
  const panels = [{ id: "p1", order: 0, sceneNumber: 1, beat: "reaching", sketchPrompt: "Zero reaches into the burst", motion: "Zero raises both hands into the burst, the particles answer, the light settles.", camera: "static", shotSize: "medium", holdSeconds: 5, subjectArrows: [] }];
  const refused = [];
  const changes = DP.parseDpPass({ panels: [{
    index: 1, motion: panels[0].motion, camera: "static", note: "",
    arrows: [{ fromX: 0.45, fromY: 0.6, toX: 0.3, toY: 0.35, note: "left hand rises" }, { fromX: 0.55, fromY: 0.6, toX: 0.7, toY: 0.35, note: "right hand rises" }],
  }] }, panels, refused);
  assert.equal(refused.length, 0);
  assert.equal(changes.length, 1, "arrows alone are a change");
  assert.deepEqual(changes[0].subjectArrows.map((a) => [a.id, a.from, a.to, a.note]), [
    ["dp-1-1", { x: 0.45, y: 0.6 }, { x: 0.3, y: 0.35 }, "left hand rises"],
    ["dp-1-2", { x: 0.55, y: 0.6 }, { x: 0.7, y: 0.35 }, "right hand rises"],
  ]);
  assert.equal(changes[0].motion, undefined, "the motion was unchanged");
  /* the sheet's own rules judge them: outside the frame, a zero-length arrow, too many */
  const bad = [];
  assert.equal(DP.parseDpPass({ panels: [{ index: 1, motion: panels[0].motion, camera: "static", note: "", arrows: [{ fromX: 1.2, fromY: 0.5, toX: 0.5, toY: 0.5, note: "off" }] }] }, panels, bad).length, 0);
  assert.match(bad[0].reason, /must sit inside the panel|0\.\.1|between 0 and 1/i);
  const same = [];
  assert.equal(DP.parseDpPass({ panels: [{ index: 1, motion: panels[0].motion, camera: "static", note: "", arrows: [{ fromX: 0.5, fromY: 0.5, toX: 0.5, toY: 0.5, note: "" }] }] }, panels, same).length, 0);
  assert.equal(same.length, 1);
  const many = [];
  assert.equal(DP.parseDpPass({ panels: [{ index: 1, motion: panels[0].motion, camera: "static", note: "", arrows: Array.from({ length: 7 }, (_, i) => ({ fromX: 0.1 * i, fromY: 0.1, toX: 0.1 * i + 0.05, toY: 0.2, note: "" })) }] }, panels, many).length, 0);
  assert.match(many[0].reason, /at most/);
  /* the same arrows again are not a change */
  const again = DP.parseDpPass({ panels: [{ index: 1, motion: panels[0].motion, camera: "static", note: "", arrows: [{ fromX: 0.45, fromY: 0.6, toX: 0.3, toY: 0.35, note: "left hand rises" }, { fromX: 0.55, fromY: 0.6, toX: 0.7, toY: 0.35, note: "right hand rises" }] }] }, [{ ...panels[0], subjectArrows: changes[0].subjectArrows }], []);
  assert.equal(again.length, 0, "nothing changed, nothing to say");

  const { project, p1 } = await boardWithTwoScenes();
  const result = await DP.runDpPass({ projectId: project.id }, {
    chat: async (messages) => {
      assert.match(messages[0].content, /THE RED ARROWS/, "the DP is told what red means");
      const scene = /reading scene (\d+) of (\d+)/.exec(messages[0].content);
      if (scene[1] === "2") return JSON.stringify({ panels: [{ index: 1, motion: "the cloud lifts", camera: "push-in", note: "", arrows: [] }] });
      return JSON.stringify({ panels: [
        { index: 1, motion: "a sense of dawn", camera: "static", note: "", arrows: [{ fromX: 0.2, fromY: 0.8, toX: 0.8, toY: 0.2, note: "the light crosses" }] },
        { index: 2, motion: "the cloud lifts", camera: "crane-pull-back", note: "", arrows: [] },
      ] });
    },
  });
  assert.equal(result.outcome, "read");
  const after = await store.getProject(project.id);
  const written = after.storyboardBoard.panels.find((p) => p.id === p1.id);
  assert.deepEqual(written.subjectArrows.map((a) => [a.from, a.to, a.note]), [[{ x: 0.2, y: 0.8 }, { x: 0.8, y: 0.2 }, "the light crosses"]], "the arrow is on the panel for the sheet to draw");
});

/*
 * PROPOSE, THEN ACCEPT (#156). The DP proposes and the artist accepts per
 * panel: the proposal writes nothing, and the accept writes only the changes
 * sent, each judged again against the panel as stored. Every guard below was
 * removed on purpose and watched fail (the record is in the change's report).
 */
const LONG_LINE = "The first light reaches the wet roof, finds the puddles one by one, and holds on the far edge.";
const dbBytes = () => fs.readFile(path.join(dataDir, "db.json"), "utf8");
const byId = async (projectId) => Object.fromEntries((await store.getProject(projectId)).storyboardBoard.panels.map((p) => [p.id, p]));

function sceneAnswers(answers) {
  return async (messages) => {
    const scene = /reading scene (\d+) of (\d+)/.exec(messages[0].content)[1];
    return JSON.stringify({ panels: answers[scene] ?? [] });
  };
}

const THREE_CHANGES = {
  1: [
    { index: 1, motion: LONG_LINE, camera: "push-in", note: "no verb before" },
    { index: 2, motion: "the cloud lifts", camera: "crane-pull-back", note: "reveal the city" },
  ],
  2: [{ index: 1, motion: "a light pulses, gathers, and steadies into one held point", camera: "push-in", note: "the light crosses", arrows: [{ fromX: 0.2, fromY: 0.8, toX: 0.8, toY: 0.2, note: "the light crosses" }] }],
};

test("the DP proposal writes nothing, and each change carries the panel's motion, camera and arrows as the DP read them", async () => {
  const { project, p1, p2, p3 } = await boardWithTwoScenes();
  const bytes = await dbBytes();
  const stored = JSON.stringify(await store.getProject(project.id));
  const proposal = await DP.proposeDpPass({ projectId: project.id }, { chat: sceneAnswers(THREE_CHANGES) });
  assert.equal(proposal.outcome, "read");
  assert.equal(proposal.read, 3);
  assert.equal(await dbBytes(), bytes, "the project store is byte-identical after a proposal");
  assert.equal(JSON.stringify(await store.getProject(project.id)), stored);
  assert.deepEqual(proposal.changes.map((c) => [c.panelId, c.motion !== undefined, c.camera ?? null, c.subjectArrows?.length ?? null]), [
    [p1.id, true, "push-in", null],
    [p2.id, false, "crane-pull-back", null],
    [p3.id, false, null, 1],
  ]);
  assert.deepEqual(proposal.changes.map((c) => c.before), [
    { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" },
    { motion: "the cloud lifts", camera: "static", subjectArrows: [], cameraDestination: "" },
    { motion: p3.motion, camera: "push-in", subjectArrows: [], cameraDestination: "" },
  ]);
});

test("the DP accept writes exactly the changes sent, and refuses a stale panel and a missing one, each on its own", async () => {
  const { project, p1, p2, p3 } = await boardWithTwoScenes();
  const proposal = await DP.proposeDpPass({ projectId: project.id }, { chat: sceneAnswers(THREE_CHANGES) });
  const [c1, c2, c3] = proposal.changes;
  /* The artist edits panel 2's camera by hand after the DP read it. */
  await store.updateStoryboardPanel(project.id, p2.id, { camera: "tilt-up" });
  const result = await DP.applyDpChanges(project.id, [c1, c2, { ...c3, panelId: "gone-panel" }]);
  assert.equal(result.outcome, "applied");
  assert.deepEqual(result.applied.map((c) => [c.panelId, c.motion, c.camera]), [[p1.id, LONG_LINE, "push-in"]]);
  assert.deepEqual(result.refused.map((r) => [r.panelId, r.beat]), [[p2.id, "the city"], ["gone-panel", "the signal"]]);
  assert.match(result.refused[0].reason, /camera changed after the DP read it/);
  assert.match(result.refused[1].reason, /the panel is gone/);
  const after = await byId(project.id);
  assert.equal(after[p1.id].motion, LONG_LINE);
  assert.equal(after[p1.id].camera, "push-in");
  assert.equal(after[p2.id].camera, "tilt-up", "the stale panel keeps the artist's own camera");
  assert.equal(after[p3.id].motion, p3.motion, "a change that was not sent is not written");
  assert.deepEqual(after[p3.id].subjectArrows, [], "its arrows stay as they were");
});

test("the DP accept re-judges every submitted value by the DP's own rules and refuses what the pass would have refused", async () => {
  const { project, p1 } = await boardWithTwoScenes();
  const before = { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" };
  const words = (n) => Array.from({ length: n }, () => "luminous").join(" ");
  const submitted = [
    ["an unknown camera", { camera: "orbit" }, /camera was refused: "orbit" is not a move/],
    ["an over-long motion", { motion: `${words(50)}.` }, /motion line was refused: \d+ characters, over the panel's ceiling of 400/],
    ["a motion under the floor", { motion: "light arrives" }, /2 words, under the floor of 8/],
    ["a motion over the ceiling", { motion: Array.from({ length: 61 }, () => "go").join(" ") }, /61 words, over the ceiling of 60/],
    ["a camera word in the motion", { motion: "The camera pushes in slowly as the light reaches the roof and holds there." }, /carries a camera word/],
    ["arrows off the panel", { subjectArrows: [{ id: "a", from: { x: 1.4, y: 0.5 }, to: { x: 0.5, y: 0.5 }, note: "" }] }, /between 0 and 1/],
    ["an unchanged camera", { camera: "static" }, /camera is already what the change would write/],
    ["nothing at all", {}, /names nothing to write/],
  ];
  const stored = await dbBytes();
  const result = await DP.applyDpChanges(project.id, submitted.map(([, change]) => ({ panelId: p1.id, before, ...change })));
  assert.equal(result.applied.length, 0, "not one of them is written");
  assert.equal(result.refused.length, submitted.length);
  submitted.forEach(([what, , reason], index) => assert.match(result.refused[index].reason, reason, what));
  assert.equal(await dbBytes(), stored, "the store is untouched");
  const after = await byId(project.id);
  assert.equal(after[p1.id].motion, "a sense of dawn");
  assert.equal(after[p1.id].camera, "static");
});

test("the DP accept's stale check sees a write queued ahead of it, because it runs under the store lock", async () => {
  const { project, p1 } = await boardWithTwoScenes();
  const proposal = await DP.proposeDpPass({ projectId: project.id }, { chat: sceneAnswers(THREE_CHANGES) });
  const artist = store.updateStoryboardPanel(project.id, p1.id, { motion: "Zero lifts one hand to the light, holds it there, and lets it fall slowly." });
  const result = await DP.applyDpChanges(project.id, [proposal.changes[0]]);
  await artist;
  assert.equal(result.applied.length, 0);
  assert.match(result.refused[0].reason, /motion line and camera changed|motion line changed/);
  assert.match((await byId(project.id))[p1.id].motion, /^Zero lifts one hand/, "the artist's line stands");
});

test("the writing pass still writes what it verified, and a panel edited while the brain was reading keeps its words", async () => {
  const { project, p1, p2 } = await boardWithTwoScenes();
  const result = await DP.runDpPass({ projectId: project.id }, {
    chat: async (messages) => {
      const answer = await sceneAnswers(THREE_CHANGES)(messages);
      if (/reading scene 1 of/.test(messages[0].content)) await store.updateStoryboardPanel(project.id, p2.id, { motion: "The city wakes below, one window at a time, until the whole street is lit." });
      return answer;
    },
  });
  assert.deepEqual(result.changed.map((c) => c.panelId).sort(), [p1.id, result.changed.find((c) => c.sceneNumber === 2).panelId].sort());
  assert.ok(result.notes.some((note) => /^the city: its motion line changed after the DP read it/.test(note)), "the refusal is a note, never the pass's failure");
  const after = await byId(project.id);
  assert.equal(after[p1.id].camera, "push-in");
  assert.match(after[p2.id].motion, /^The city wakes below/);
  assert.equal(after[p2.id].camera, "static", "nothing of the stale proposal is written");
});

/*
 * THE DESTINATION, FROM THE DP'S ANSWER TO THE CLIP TEXT.
 *
 * §8bo measured a relational destination being RENDERED as an object that
 * satisfies it — a man standing in an aperture cut into the ceiling, at two
 * seeds — where concrete furniture produced a directed move. So the DP may
 * write a destination, and the judge refuses the shapes that were punished.
 *
 * This asserts the VALUES the pass produces, not prose about them.
 */
test("the DP may name what the camera ends on, and relational answers are refused", async () => {
  const DP = await import("@/lib/projects/dp-pass");
  const panel = {
    id: "p1", order: 0, sceneNumber: 1, beat: "the underpass",
    sketchPrompt: "He stands under the overpass", motion: "", camera: "tilt-up",
    shotSize: "medium", holdSeconds: 5, subjectArrows: [], cameraDestination: "",
  };

  const good = "the concrete ceiling and the lamps burning above";
  const accepted = DP.judgeDpCameraDestination(good, panel, "tilt-up");
  assert.deepEqual(accepted, { change: good });

  // The exact phrase that hallucinated.
  const refused = DP.judgeDpCameraDestination("what stands above the opening frame", panel, "tilt-up");
  assert.ok("refused" in refused, "a relational destination must be refused");

  /*
   * A move that ends on the SUBJECT takes no destination. Refusing rather than
   * dropping matters: a silently dropped value is how a producer comes to
   * believe a dial exists, which is the defect this session found three times.
   */
  const wrongMove = DP.judgeDpCameraDestination(good, panel, "push-in");
  assert.ok("refused" in wrongMove);
  assert.match(wrongMove.refused, /ends on the subject/);

  /*
   * JUDGED AGAINST THE MOVE THIS ANSWER LEAVES IN PLACE. A DP that switches a
   * panel to tilt-up and names the ceiling in the SAME answer is doing exactly
   * what §8bo asks for, and judging against the panel's stored move would
   * refuse it for belonging to a move that is being replaced.
   */
  const staticPanel = { ...panel, camera: "push-in" };
  const changes = DP.parseDpPass(
    { panels: [{ index: 1, camera: "tilt-up", cameraDestination: good, note: "reveal the roof" }] },
    [staticPanel], [],
  );
  assert.equal(changes.length, 1);
  assert.equal(changes[0].camera, "tilt-up");
  assert.equal(changes[0].cameraDestination, good, "the destination must survive a camera change in the same answer");
  assert.equal(changes[0].before.cameraDestination, "", "before must carry it for the stale check");
});

test("a DP destination reaches the clip text, and a refused one never does", async () => {
  const B = await import("@/lib/projects/storyboard-board-types");
  const good = "the concrete ceiling and the lamps burning above";

  const withDest = B.composeStoryboardMotionPrompt(
    "He stands under the overpass", "tilt-up", [], null, [], good,
  );
  assert.ok(withDest.includes(good), "the DP's words must reach the rendered clip prompt");

  /*
   * And the registry's own fallback must no longer carry the hazard: this is
   * the sentence that shipped, and that §8bo measured drawing a figure.
   */
  const plain = B.composeStoryboardMotionPrompt("He stands under the overpass", "tilt-up", [], null, []);
  assert.doesNotMatch(plain, /what stands above/i);
});
