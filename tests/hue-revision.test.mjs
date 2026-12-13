import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE HUE REVISION (#128 step 4, the reviser's first job; 2026-09-04).
 *
 * A real board came back with a hue in five of five panels despite a brief
 * that forbids it twice; on the pencil medium that is the largest measured
 * pull away from the drawing. The reviser is one narrow call per panel, and
 * its answer is verified by the same finder that raised the note, never
 * trusted. Every property below was broken on purpose and watched fail.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "hue-revision-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
const store = await import("@/lib/projects/store");
const H = await import("@/lib/projects/hue-revision");
const P = await import("@/lib/brain/prompts");
const { STORYBOARD_MONOCHROME_MEDIA, STORYBOARD_SKETCH_MEDIA } = await import("@/lib/projects/storyboard-board-types");
after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const HUED = "Zero extends both arms toward a burst of swirling gold and violet particles. His cyan hands glow brightly, light trails pulse from fingertips. Far: the void behind, deep indigo, with no reflection or edge.";
const CLEAN = "Zero extends both arms toward a burst of swirling particles. His hands glow brightly, light trails pulse from fingertips. Far: the void behind, deep and dark, with no reflection or edge.";
const PANEL = { id: "p", sceneNumber: 1, beat: "reaching", sketchPrompt: HUED };

test("parse accepts a real hue-free revision and refuses the rest in words", () => {
  assert.deepEqual(H.parseHueRevision({ sketchPrompt: CLEAN }, PANEL), { sketchPrompt: CLEAN });
  assert.match(H.parseHueRevision({ sketchPrompt: HUED }, PANEL).refused, /unchanged/);
  assert.match(H.parseHueRevision({ sketchPrompt: CLEAN.replace("glow brightly", "glow a pale cyan") }, PANEL).refused, /still names a hue \(cyan\)/, "the finder that raised the note verifies the answer");
  assert.match(H.parseHueRevision({ sketchPrompt: "Zero reaches." }, PANEL).refused, /gutted, not revised/);
  assert.match(H.parseHueRevision({ sketchPrompt: `${CLEAN} The camera pushes in on his hands.` }, PANEL).refused, /names the camera/);
  assert.match(H.parseHueRevision({}, PANEL).refused, /no picture words/);
  assert.match(H.parseHueRevision({ sketchPrompt: "x".repeat(2_001) }, PANEL).refused, /over the panel's ceiling/);
  assert.match(H.parseHueRevision(null, PANEL).refused, /no picture words/);
});

test("the brief names the hues to take out, forbids negatives and camera words, and asks for the same length", () => {
  const messages = P.hueRevisionMessages({ beat: "reaching", sketchPrompt: HUED, hues: ["gold", "violet", "cyan"], maxChars: 2_000 });
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /NAME NO COLOUR/);
  assert.match(messages[0].content, /Never write a negative/);
  assert.match(messages[0].content, /No camera words/);
  assert.match(messages[0].content, /Same length/);
  assert.match(messages[1].content, /Colour words to take out: gold, violet, cyan/);
  assert.ok(messages[1].content.endsWith(HUED));
});

async function boardOn(mediumId, prompts) {
  const project = await store.createProject({ name: `Hue ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await store.updateStoryboardBoardStyleContract(project.id, null, "drawn", mediumId)).outcome, "saved");
  const panels = [];
  for (const [beat, sketchPrompt] of prompts) panels.push(await store.addStoryboardPanel(project.id, { beat, sketchPrompt, sceneNumber: 1, camera: "static", holdSeconds: 4 }));
  return { project, panels };
}

test("the pass revises only the panels that name a hue on a MONOCHROME board, retakes once, writes the verified words and records the miss", async () => {
  const monochrome = STORYBOARD_SKETCH_MEDIA.find((entry) => STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
  const { project, panels } = await boardOn(monochrome, [["reaching", HUED], ["the void", "The void alone, deep and dark, one point of light far off, motes drifting."], ["stubborn", "A ring of amber light pulses under him, wide and slow."]]);
  const calls = [];
  const result = await H.runHueRevision({ projectId: project.id }, {
    chat: async (messages, sceneNumber) => {
      const beat = /Panel: (.+)\n/.exec(messages[1].content)[1];
      calls.push([beat, sceneNumber]);
      if (beat === "reaching") return JSON.stringify({ sketchPrompt: calls.filter((c) => c[0] === "reaching").length === 1 ? CLEAN.replace("glow brightly", "glow cyan") : CLEAN });
      return JSON.stringify({ sketchPrompt: "A ring of light pulses under him, wide and slow, still warm." });
    },
  });
  assert.equal(result.outcome, "revised");
  assert.equal(result.read, 3);
  assert.deepEqual(calls.map((c) => c[0]).sort(), ["reaching", "reaching", "stubborn"], "the clean panel is never sent; the hued one is retaken once");
  assert.ok(calls.every((c) => c[1] === 1), "the scene number rides to the room-pass record");
  assert.deepEqual(result.revised.map((c) => [c.beat, c.attempts, c.hues]).sort(), [["reaching", 2, ["indigo", "violet", "cyan", "gold"]], ["stubborn", 1, ["amber"]]]);
  assert.equal(result.refused.length, 0);
  const board = await store.getStoryboardBoard(project.id);
  assert.equal(board.panels.find((p) => p.id === panels[0].id).sketchPrompt, CLEAN, "the verified rewrite is written");
  assert.equal(board.panels.find((p) => p.id === panels[1].id).sketchPrompt, "The void alone, deep and dark, one point of light far off, motes drifting.", "the clean panel is untouched");
  assert.equal(board.panels.find((p) => p.id === panels[2].id).sketchPrompt, "A ring of light pulses under him, wide and slow, still warm.");
});

test("a panel the reviser cannot clean in two attempts keeps its words, with the reason recorded", async () => {
  const monochrome = STORYBOARD_SKETCH_MEDIA.find((entry) => STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
  const { project, panels } = await boardOn(monochrome, [["reaching", HUED]]);
  let n = 0;
  const result = await H.runHueRevision({ projectId: project.id }, { chat: async () => { n += 1; return JSON.stringify({ sketchPrompt: `${CLEAN} A violet flare answers.` }); } });
  assert.equal(n, H.HUE_REVISION_MAX_ATTEMPTS);
  assert.equal(result.revised.length, 0);
  assert.equal(result.refused.length, 1);
  assert.match(result.refused[0].reason, /still names a hue \(violet\), after 2 attempts; the panel keeps its words/);
  assert.equal((await store.getStoryboardBoard(project.id)).panels.find((p) => p.id === panels[0].id).sketchPrompt, HUED, "REPORTED, not stripped: the words stand");
});

test("a COLOUR board is not revised (the hue renders there), a clean board is clean, and a thrown call is a note", async () => {
  const colour = STORYBOARD_SKETCH_MEDIA.find((entry) => !STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
  const onColour = await boardOn(colour, [["reaching", HUED]]);
  const never = { chat: async () => { throw new Error("never called"); } };
  assert.equal((await H.runHueRevision({ projectId: onColour.project.id }, never)).outcome, "not-monochrome");
  const monochrome = STORYBOARD_SKETCH_MEDIA.find((entry) => STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
  const clean = await boardOn(monochrome, [["the void", CLEAN]]);
  assert.equal((await H.runHueRevision({ projectId: clean.project.id }, never)).outcome, "clean");
  const thrown = await boardOn(monochrome, [["reaching", HUED]]);
  const result = await H.runHueRevision({ projectId: thrown.project.id }, { chat: async () => { throw new Error("the brain is out"); } });
  assert.equal(result.outcome, "revised");
  assert.equal(result.revised.length, 0);
  assert.ok(result.notes.some((note) => /the brain is out/.test(note)));
  assert.equal((await H.runHueRevision({ projectId: "missing" }, never)).outcome, "no-project");
});

/*
 * PROPOSE, THEN ACCEPT (#156): the reviser's verified rewrites are a proposal;
 * the artist accepts panels one by one, and each accepted rewrite is judged
 * again against the panel as stored before it is written.
 */
const monochromeMedium = () => STORYBOARD_SKETCH_MEDIA.find((entry) => STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
const AMBER = "A ring of amber light pulses under him, wide and slow.";
const AMBER_CLEAN = "A ring of light pulses under him, wide and slow, still warm.";
const words = async (projectId) => Object.fromEntries((await store.getStoryboardBoard(projectId)).panels.map((p) => [p.id, p.sketchPrompt]));
const reviser = async (messages) => {
  const beat = /Panel: (.+)\n/.exec(messages[1].content)[1];
  return JSON.stringify({ sketchPrompt: beat === "reaching" ? CLEAN : AMBER_CLEAN });
};

test("the hue proposal writes nothing, and each rewrite carries the words it would replace and the hues it takes out", async () => {
  const { project, panels } = await boardOn(monochromeMedium(), [["reaching", HUED], ["stubborn", AMBER]]);
  const dbFile = path.join(dataDir, "db.json");
  const bytes = await fs.readFile(dbFile, "utf8");
  const proposal = await H.proposeHueRevision({ projectId: project.id }, { chat: reviser });
  assert.equal(proposal.outcome, "proposed");
  assert.equal(await fs.readFile(dbFile, "utf8"), bytes, "the project store is byte-identical after a proposal");
  assert.deepEqual(proposal.changes.map((c) => [c.panelId, c.before, c.after, c.hues]).sort(), [
    [panels[0].id, HUED, CLEAN, ["indigo", "violet", "cyan", "gold"]],
    [panels[1].id, AMBER, AMBER_CLEAN, ["amber"]],
  ].sort());
});

test("the hue accept writes only the rewrites sent, and refuses stale words, a missing panel and a rewrite the reviser would refuse", async () => {
  const { project, panels } = await boardOn(monochromeMedium(), [["reaching", HUED], ["stubborn", AMBER], ["far", "The void, deep teal and wide, one mote drifting slowly down through it."]]);
  const proposal = await H.proposeHueRevision({ projectId: project.id }, { chat: async (messages) => {
    const beat = /Panel: (.+)\n/.exec(messages[1].content)[1];
    return JSON.stringify({ sketchPrompt: beat === "reaching" ? CLEAN : beat === "stubborn" ? AMBER_CLEAN : "The void, deep and wide, one mote drifting slowly down through it." });
  } });
  const change = Object.fromEntries(proposal.changes.map((c) => [c.beat, c]));
  await store.updateStoryboardPanel(project.id, panels[1].id, { sketchPrompt: "A ring of amber light, the artist's own words now." });
  const result = await H.applyHueRevisions(project.id, [
    change.reaching,
    change.stubborn,
    { panelId: "gone-panel", before: HUED, after: CLEAN },
  ]);
  assert.deepEqual(result.applied.map((c) => [c.panelId, c.after, c.hues]), [[panels[0].id, CLEAN, ["indigo", "violet", "cyan", "gold"]]]);
  assert.deepEqual(result.refused.map((r) => [r.panelId, r.beat]), [[panels[1].id, "stubborn"], ["gone-panel", "A panel"]]);
  assert.match(result.refused[0].reason, /picture words changed after the reviser read them/);
  assert.match(result.refused[1].reason, /the panel is gone/);
  const after = await words(project.id);
  assert.equal(after[panels[0].id], CLEAN);
  assert.equal(after[panels[1].id], "A ring of amber light, the artist's own words now.", "the stale panel keeps the artist's words");
  assert.match(after[panels[2].id], /deep teal/, "a rewrite that was not sent is not written");

  const invalid = [
    ["a hue still named", CLEAN.replace("glow brightly", "glow cyan"), /still names a hue \(cyan\)/],
    ["a gutted rewrite", "Zero reaches.", /gutted, not revised/],
    ["a camera word", `${CLEAN} The camera pushes in.`, /names the camera/],
    ["unchanged words", HUED, /unchanged/],
    ["stray spacing", `  ${CLEAN}`, /stray spacing/],
  ];
  const { project: second, panels: [panel] } = await boardOn(monochromeMedium(), [["reaching", HUED]]);
  const refused = await H.applyHueRevisions(second.id, invalid.map(([, after]) => ({ panelId: panel.id, before: HUED, after })));
  assert.equal(refused.applied.length, 0, "not one of them is written, though each was submitted");
  invalid.forEach(([what, , reason], index) => assert.match(refused.refused[index].reason, reason, what));
  assert.equal((await words(second.id))[panel.id], HUED);
});

test("the writing hue pass still writes what it verified, and words edited while the reviser read keep standing", async () => {
  const { project, panels } = await boardOn(monochromeMedium(), [["reaching", HUED], ["stubborn", AMBER]]);
  const result = await H.runHueRevision({ projectId: project.id }, { chat: async (messages) => {
    const answer = await reviser(messages);
    if (/Panel: stubborn\n/.test(messages[1].content)) await store.updateStoryboardPanel(project.id, panels[1].id, { sketchPrompt: "A ring of amber, rewritten by the artist mid-pass." });
    return answer;
  } });
  assert.equal(result.outcome, "revised");
  assert.deepEqual(result.revised.map((c) => c.beat), ["reaching"]);
  assert.ok(result.notes.some((note) => /^stubborn: its picture words changed after the reviser read them/.test(note)));
  const after = await words(project.id);
  assert.equal(after[panels[0].id], CLEAN);
  assert.equal(after[panels[1].id], "A ring of amber, rewritten by the artist mid-pass.");
});
