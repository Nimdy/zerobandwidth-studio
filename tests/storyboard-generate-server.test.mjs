import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * Writing a board from a concept, against a REAL sandboxed store and a FAKE
 * brain.
 *
 * The brain is injected because what needs testing is not whether a language
 * model writes well -- it is what this module does with whatever it returns.
 * Every rule below is one the render lane enforces downstream, so a panel that
 * slips through here fails much later and much less clearly.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-generate-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const gen = await import("@/lib/projects/storyboard-generate-server");
const SC = await import("@/lib/projects/storyboard-style-contract");
const T = await import("@/lib/projects/storyboard-board-types");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

/* A board is written inside a chosen direction (#167); these boards have their look locked. */
const LOCKED = { ...SC.emptyStoryboardStyleContract(), world: "a paper sea" };

async function boardProject() {
  const project = await store.createProject({ name: `Gen ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  await store.updateStoryboardBoardStyleContract(project.id, LOCKED);
  return project;
}

test("a board with no direction chosen and no look locked is refused before the brain is asked (#167)", async () => {
  const project = await store.createProject({ name: `Gen ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  let calls = 0;
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: async () => { calls += 1; return "{}"; } },
  );
  assert.deepEqual(result, { outcome: "no-direction" });
  assert.equal(calls, 0);
});

/** A brain that answers the outline call, then every scene call, from a script. */
function scriptedBrain({ outline, scenes }) {
  let call = 0;
  return async () => {
    const index = call++;
    if (index === 0) return JSON.stringify(outline ?? { scenes: [] });
    const scene = scenes[(index - 1) % scenes.length];
    if (scene instanceof Error) throw scene;
    return typeof scene === "string" ? scene : JSON.stringify(scene);
  };
}

const OUTLINE = { scenes: [{ title: "Open", intent: "establish the roof" }] };

test("a written board carries beats, prompts, moves and holds", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "the roof", sketchPrompt: "a wet rooftop at first light", camera: "push-in", holdSeconds: 3 },
      { beat: "the city", sketchPrompt: "the city below, low cloud", camera: "tilt-up", holdSeconds: 4.5 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels.length, 2);
  assert.equal(result.panels[0].camera, "push-in");
  assert.equal(result.panels[1].holdSeconds, 4.5);
  assert.deepEqual(result.panels.map((p) => p.sceneNumber), [1, 1]);
  for (const panel of result.panels) {
    assert.equal(panel.art, null, "writing a board renders nothing");
    assert.equal(panel.artRunId, null, "and queues no Run");
  }
});

test("a camera the board does not offer becomes static, and is REPORTED", async () => {
  /*
   * Coercion is right for model output and wrong for a producer's typing: a
   * producer meant something and can be told, a model meant the nearest legal
   * thing and there is nobody to ask. But silent coercion would leave the
   * producer wondering why their board is locked off, so it is reported.
   */
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "b", sketchPrompt: "a rooftop", camera: "slow zoom", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels[0].camera, "static");
  assert.ok(
    result.notes.some((note) => /slow zoom/.test(note)),
    "the producer must be told which move was not real",
  );
});

test("an unrenderable hold is brought into range, and is REPORTED", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "long", sketchPrompt: "a rooftop", camera: "static", holdSeconds: 45 },
      { beat: "short", sketchPrompt: "the city", camera: "static", holdSeconds: 0.1 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels[0].holdSeconds, 16, "clamped to what a take can render");
  assert.equal(result.panels[1].holdSeconds, T.STORYBOARD_MIN_HOLD_SECONDS);
  assert.equal(result.notes.filter((n) => /hold/.test(n)).length, 2);
});

test("a scene that returns nothing usable is SKIPPED, not fatal", async () => {
  /*
   * The whole reason scenes are separate calls. One bad reply costs one scene.
   */
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 2, panelsPerScene: 1 },
    { chat: (() => {
      let call = 0;
      return async () => {
        const index = call++;
        if (index === 0) return JSON.stringify(OUTLINE);
        if (index === 1) return "this is not json at all";
        return JSON.stringify({ panels: [
          { beat: "ok", sketchPrompt: "a rooftop", camera: "static", holdSeconds: 3 },
        ] });
      };
    })() },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels.length, 1, "the good scene survives");
  assert.ok(result.notes.some((note) => /skipped/i.test(note)));
});

test("every scene failing is reported, and writes nothing", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 2, panelsPerScene: 1 },
    { chat: async () => "not json" },
  );
  assert.equal(result.outcome, "nothing-usable");
  const board = await store.getStoryboardBoard(project.id);
  assert.equal(board.panels.length, 0, "a total failure must leave an empty board");
});

test("a failed OUTLINE still writes panels, with a note about repetition", async () => {
  /*
   * The outline is a quality guard, not a dependency. Losing it costs the
   * defence against scenes repeating each other, which is worth saying, but the
   * panels are still worth writing.
   */
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: (() => {
      let call = 0;
      return async () => {
        if (call++ === 0) throw new Error("outline exploded");
        return JSON.stringify({ panels: [
          { beat: "ok", sketchPrompt: "a rooftop", camera: "static", holdSeconds: 3 },
        ] });
      };
    })() },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels.length, 1);
  assert.ok(result.notes.some((note) => /repeat/i.test(note)));
});

test("a board that already has panels is refused rather than doubled", async () => {
  const project = await boardProject();
  await store.addStoryboardPanel(project.id, { beat: "mine", sketchPrompt: "my own panel" });
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "b", sketchPrompt: "a rooftop", camera: "static", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.outcome, "board-not-empty");
  assert.equal(result.panelCount, 1);
  const board = await store.getStoryboardBoard(project.id);
  assert.equal(board.panels.length, 1, "the producer's own panel is untouched");
});

test("append writes behind the panels already there, and the story card keeps its place at the front (#118)", async () => {
  const project = await boardProject();
  const card = await store.addStoryboardPanel(project.id, { beat: "The piece in one frame", sketchPrompt: "two signals in a black field", sceneNumber: 1 });
  const refused = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "two signals", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "a", sketchPrompt: "a frame", camera: "static", holdSeconds: 3 },
      { beat: "b", sketchPrompt: "another frame", camera: "static", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(refused.outcome, "board-not-empty", "without append, the refusal stands");
  const appended = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "two signals", sceneCount: 1, panelsPerScene: 2, append: true },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "a", sketchPrompt: "a frame", camera: "static", holdSeconds: 3 },
      { beat: "b", sketchPrompt: "another frame", camera: "static", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(appended.outcome, "generated");
  const board = (await store.getProject(project.id)).storyboardBoard;
  const ordered = [...board.panels].sort((a, b) => a.order - b.order);
  assert.deepEqual(ordered.map((panel) => panel.beat), ["The piece in one frame", "a", "b"], "the story card stays first; the new panels follow");
  assert.equal(ordered[0].id, card.id);
  assert.deepEqual(ordered.map((panel) => panel.order), [0, 1, 2], "orders stay dense");
});

test("a panel with no prompt is dropped rather than stored empty", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "empty", sketchPrompt: "   ", camera: "static", holdSeconds: 3 },
      { beat: "real", sketchPrompt: "a rooftop", camera: "static", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels.length, 1);
  assert.equal(result.panels[0].beat, "real");
});

test("camera language the model leaked into the prose is reported", async () => {
  /*
   * The prompt forbids it and a real generation on 2026-08-27 did it anyway:
   * "the same rail junction, now with a subtle descent-push-in on the synth
   * rig". It matters because a panel's words become the KEYFRAME prompt, and
   * naming the camera there is the trap AGENTS.md section 9 records moving a
   * shot far enough to lose a performer out of frame.
   *
   * REPORTED, not stripped. Cutting the phrase would mangle the sentence around
   * it, and the move is already carried by the `camera` field.
   */
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{
      beat: "the junction",
      sketchPrompt: "the same rail junction, now with a subtle descent-push-in on the synth rig",
      camera: "static",
      holdSeconds: 3,
    }] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.ok(
    result.notes.some((note) => /names the camera/i.test(note)),
    "the producer must be told the prose carries a camera word",
  );
  assert.equal(
    result.panels[0].sketchPrompt,
    "the same rail junction, now with a subtle descent-push-in on the synth rig",
    "the prose is left intact; a mechanical strip would mangle the sentence",
  );
});

test("a hue the model wrote into the prose of a MONOCHROME board is reported, and left intact", async () => {
  /*
   * The brief forbids colour words and a real generation on 2026-09-04 wrote
   * "cyan hands", "gold and violet particles" and "deep indigo" into every
   * panel anyway, copied off the character sheet in the treatment card. The
   * z-image lane reads each one; on one panel and one seed the sketch went
   * from a neon CGI figure to a pencil drawing when they came out. Reported
   * like the camera note, never stripped.
   */
  const project = await boardProject();
  await store.updateStoryboardBoardStyleContract(project.id, LOCKED, undefined, "storyboard-pencil");
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{
      beat: "reaching",
      sketchPrompt: "his cyan hands glow over gold and violet particles",
      camera: "static",
      holdSeconds: 3,
    }] }] }) },
  );
  assert.equal(result.outcome, "generated");
  const note = result.notes.find((entry) => /names a hue/i.test(entry));
  assert.ok(note, "the producer must be told the prose carries a hue on a monochrome board");
  assert.match(note, /violet, cyan, gold/, "and which ones");
  assert.equal(result.panels[0].sketchPrompt, "his cyan hands glow over gold and violet particles", "the prose is left intact");
});

test("on a COLOUR board the same prose raises no hue note: there the hue renders", async () => {
  const project = await boardProject();
  await store.updateStoryboardBoardStyleContract(project.id, LOCKED, undefined, "luminous-line");
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{
      beat: "reaching",
      sketchPrompt: "his cyan hands glow over gold and violet particles",
      camera: "static",
      holdSeconds: 3,
    }] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.notes.filter((entry) => /names a hue/i.test(entry)).length, 0);
});

test("prose with no camera language raises no such note", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "x", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{
      beat: "the rails",
      sketchPrompt: "wet steel rails stretch into darkness, fog sliding between the joints",
      camera: "push-in",
      holdSeconds: 3,
    }] }] }) },
  );
  assert.equal(
    result.notes.filter((note) => /names the camera/i.test(note)).length,
    0,
    "the camera FIELD carrying push-in must not be mistaken for prose",
  );
});

test("a board where the cast barely appears is reported, not silently accepted", async () => {
  /*
   * MEASURED across four generations of one concept explicitly about a single
   * performer: 5, 5, 2 and 7 panels of 9 named him. The prompt asks for most
   * panels to feature him and the 4B honours that between 22% and 78% of the
   * time. That is the model, not a tuning problem with a next attempt in it.
   *
   * So the ratio is shown to the person who can tell a deliberate choice from an
   * accident. This asserts the report, NOT some threshold the model must hit --
   * pinning the latter would be pinning a coin flip.
   */
  const project = await boardProject();
  const characters = await import("@/lib/projects/character-store");
  await characters.createCharacter({ name: "Zero", description: "the performer" });

  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "Zero alone in a depot", sceneCount: 1, panelsPerScene: 3 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "the rails", sketchPrompt: "wet rails stretching away", camera: "static", holdSeconds: 3 },
      { beat: "the lamp", sketchPrompt: "a lamp over the yard", camera: "static", holdSeconds: 3 },
      { beat: "him", sketchPrompt: "Zero at the console, waist-up", camera: "push-in", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.ok(
    result.notes.some((note) => /1 of 3 panels name a character/.test(note)),
    "the producer must be told how often the cast actually appears",
  );
});

test("a board where the cast appears throughout raises no such note", async () => {
  const project = await boardProject();
  const characters = await import("@/lib/projects/character-store");
  await characters.createCharacter({ name: "Zero", description: "the performer" });

  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "Zero alone in a depot", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "him", sketchPrompt: "Zero at the console", camera: "static", holdSeconds: 3 },
      { beat: "him again", sketchPrompt: "Zero turns to the rails", camera: "push-in", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.notes.filter((n) => /name a character/.test(n)).length, 0);
});

/**
 * A GENERATED PANEL CARRIES ITS SHOT SIZE, AND A PANEL WITHOUT ONE IS INVISIBLE
 * TO THE FRAMING WARNING.
 *
 * `cast-staged-too-wide` reads `panel.shotSize` first and falls back to a regex
 * over the board's staging prose. No shipped catalog look contains occupancy
 * language and a test now forbids adding any, because occupancy is this field's
 * job. So on a board seeded from a catalog look -- which is every board created
 * through the wizard -- the fallback matches nothing.
 *
 * This module wrote five fields per panel and `shotSize` was not among them, so
 * every generated panel reached the board with no size and the warning could not
 * see any of them. Verified by execution before the fix: a cast panel staged
 * wide produced an empty warnings array against all eight catalog seeds.
 *
 * Measured cost of missing it once: a 46px face at identity 0.2695, under the
 * 82px floor where a score cannot be read at all, for a 186-second render.
 */
test("a written panel carries the shot size the brain chose", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 2 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "the roof", sketchPrompt: "a wet rooftop at first light", camera: "push-in", shotSize: "wide", holdSeconds: 3 },
      { beat: "the face", sketchPrompt: "the singer turns to the camera", camera: "static", shotSize: "close", holdSeconds: 4 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(result.panels[0].shotSize, "wide");
  assert.equal(result.panels[1].shotSize, "close");

  /* And it is on the STORED panel, not only the returned one. */
  const stored = (await store.getProject(project.id)).storyboardBoard.panels;
  assert.equal(stored[0].shotSize, "wide");
  assert.equal(stored[1].shotSize, "close");
});

test("a shot size the board does not offer is DROPPED and reported, never guessed", async () => {
  /*
   * The opposite discipline to `camera`, which coerces to "static". A
   * fabricated size would put the framing warning on a panel nobody staged
   * wide, or take it off one somebody did. Absent keeps the prose fallback
   * live and is honest about what the model failed to say -- the same rule the
   * setup proposal follows for an invented look.
   */
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "the roof", sketchPrompt: "a wet rooftop at first light", camera: "static", shotSize: "extreme-wide-shot", holdSeconds: 3 },
    ] }] }) },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(Object.hasOwn(result.panels[0], "shotSize"), false, "an unknown size must not be stored");
  assert.ok(
    result.notes.some((note) => /extreme-wide-shot/.test(note) && /not a shot size/.test(note)),
    `expected a note naming the rejected size, got: ${JSON.stringify(result.notes)}`,
  );
});

test("a panel the brain gave no size stays absent, so the prose fallback still applies", async () => {
  const project = await boardProject();
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 1 },
    { chat: scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [
      { beat: "the roof", sketchPrompt: "a wet rooftop at first light", camera: "static", holdSeconds: 3 },
    ] }] }) },
  );
  const stored = (await store.getProject(project.id)).storyboardBoard.panels[0];
  assert.equal(Object.hasOwn(stored, "shotSize"), false);
  assert.equal(
    result.notes.some((note) => /shot size/.test(note)), false,
    "saying nothing is not an error and must not be reported as one",
  );
});

test("the panel prompt offers every real shot size and never the unset sentinel", async () => {
  /*
   * The prompt lists the ids the parser will accept. If it drifts, the brain is
   * being told to choose values that get dropped -- which surfaces to a
   * producer as "the Director keeps picking sizes that vanish". "unset" is
   * excluded because it is absence, not a choice.
   */
  const { storyboardPanelsMessages } = await import("@/lib/brain/prompts");
  const ids = T.STORYBOARD_SHOT_SIZES.map((entry) => entry.id).filter((id) => id !== "unset");
  const system = storyboardPanelsMessages({
    concept: "a rooftop", sharedStyle: "", sceneNumber: 1, sceneCount: 1, panelCount: 2,
    outline: [], castNames: ["Zero"], cameraMoveIds: ["static"], shotSizeIds: ids,
    minHoldSeconds: 1, maxHoldSeconds: 16,
  })[0].content;

  for (const id of ids) assert.ok(system.includes(id), `the prompt must offer ${id}`);
  assert.match(system, /"shotSize": string/, "and the JSON schema must ask for it");
  assert.doesNotMatch(system, /from: [^\n]*\bunset\b/, "unset is absence, not a choice");
  assert.match(system, /Distant named subjects are allowed/, "cast identity advice must not prohibit the intended scale");

  /* Without cast, the planner must not invent a subject to satisfy framing advice. */
  const noCast = storyboardPanelsMessages({
    concept: "a rooftop", sharedStyle: "", sceneNumber: 1, sceneCount: 1, panelCount: 2,
    outline: [], castNames: [], cameraMoveIds: ["static"], shotSizeIds: ids,
    minHoldSeconds: 1, maxHoldSeconds: 16,
  })[0].content;
  assert.match(noCast, /There are NO characters/);
});

test("a treatment card on the board reaches the outline AND every scene writer; a board without one reads the concept alone (2026-09-02)", async () => {
  const project = await boardProject();
  await store.setStoryboardTreatmentCard(project.id, {
    logline: "A hidden signal learns it can be seen.",
    frames: [
      { title: "Flicker", picture: "A single pale point of light pulses in a vast darkness, dust forming a hand." },
      { title: "Archive", picture: "Glass sheets of memory hang in a black hall, each lit from within, a figure among them." },
      { title: "Held", picture: "The figure stands fully lit at the centre of the hall, every sheet turned to face it." },
      { title: "Whole", picture: "The hall is bright and empty of walls, the figure walking out into open light." },
    ],
    arc: [
      { movement: "The hidden signal", emotion: "a held breath", seconds: 0 },
      { movement: "Held in the light", emotion: "a loosening", seconds: 96 },
      { movement: "Nothing had to disappear", emotion: "a long exhale", seconds: 168 },
    ],
    palette: [{ hex: "#05060a", role: "the void" }, { hex: "#e9d8a6", role: "the light that arrives" }, { hex: "#5aa9e6", role: "memory through glass" }],
    thinking: "one figure, one hall",
    sourceSha256: "b".repeat(64),
  });
  const seen = [];
  const brain = scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{ beat: "a", sketchPrompt: "a wet rooftop at first light", camera: "static", holdSeconds: 3 }] }] });
  const result = await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 2, panelsPerScene: 1 },
    { chat: async (messages, options) => { seen.push(messages); return brain(messages, options); } },
  );
  assert.equal(result.outcome, "generated");
  assert.equal(seen.length, 3, "one outline call, two scene calls");
  const [outline, ...scenes] = seen;
  assert.match(outline[0].content, /follow its emotional arc IN ORDER/, "the outline is told the scenes are the movements");
  assert.match(outline[1].content, /Logline: A hidden signal learns it can be seen/);
  assert.match(outline[1].content, /#e9d8a6 -- the light that arrives/, "the outline gets the palette with hex");
  for (const scene of scenes) {
    assert.match(scene[1].content, /Logline: A hidden signal/, "every scene writer reads the card");
    assert.match(scene[1].content, /owns one of the key frames/, "and is told a key frame is its panel");
    assert.match(scene[1].content, /#e9d8a6 -- the light that arrives/, "the panel writer receives the approved colour with its role");
  }

  const bare = await boardProject();
  const plain = [];
  const brain2 = scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{ beat: "a", sketchPrompt: "a wet rooftop at first light", camera: "static", holdSeconds: 3 }] }] });
  await gen.generateStoryboardBoard(
    { projectId: bare.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 1 },
    { chat: async (messages, options) => { plain.push(messages); return brain2(messages, options); } },
  );
  assert.doesNotMatch(plain[0][1].content, /TREATMENT CARD/, "no card, no card text");
  assert.match(plain[0][0].content, /Follow the concept's own progression/, "without a card the outline follows the artist's concept");
});

test("official people are the only names a panel may carry, and official places reach every scene writer (#130, step 5)", async () => {
  const project = await boardProject();
  const chars = await import("@/lib/projects/character-store");
  await chars.createCharacter({ name: "Somebody Else", description: "in the library, not in this piece" });
  const set = await store.setStoryboardCasting(project.id, [
    { kind: "character", name: "Zero", role: "the one the piece is about", description: "d", picture: "p" },
    { kind: "place", name: "The hall", role: "where the shield forms", description: "a hall of black glass", picture: "p" },
    { kind: "place", name: "Never made", role: "r", description: "d", picture: "p" },
  ], "");
  await store.markStoryboardCastingCardOfficial(project.id, set.casting[0].id, "char-zero");
  await store.markStoryboardCastingCardOfficial(project.id, set.casting[1].id, "loc-hall");
  const seen = [];
  const brain = scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{ beat: "a", sketchPrompt: "Zero in the hall of black glass", camera: "static", holdSeconds: 3 }] }] });
  await gen.generateStoryboardBoard(
    { projectId: project.id, concept: "a rooftop at dawn", sceneCount: 1, panelsPerScene: 1 },
    { chat: async (messages, options) => { seen.push(messages); return brain(messages, options); } },
  );
  const scene = seen[1];
  assert.match(scene[0].content, /Characters you may name, and ONLY these: Zero\./, "the official cast, not the whole library");
  assert.doesNotMatch(scene[0].content, /Somebody Else/);
  assert.match(scene[1].content, /THE PLACES, official and already made/);
  assert.match(scene[1].content, /The hall: where the shield forms a hall of black glass/);
  assert.doesNotMatch(scene[1].content, /Never made/, "a proposed place that was not made official is not a room the piece has");

  const bare = await boardProject();
  const plain = [];
  const brain2 = scriptedBrain({ outline: OUTLINE, scenes: [{ panels: [{ beat: "a", sketchPrompt: "a wet rooftop", camera: "static", holdSeconds: 3 }] }] });
  await gen.generateStoryboardBoard({ projectId: bare.id, concept: "a rooftop", sceneCount: 1, panelsPerScene: 1 }, { chat: async (m, o) => { plain.push(m); return brain2(m, o); } });
  assert.match(plain[1][0].content, /Somebody Else/, "no official cast: the library's names, as before");
  assert.doesNotMatch(plain[1][1].content, /THE PLACES/);
});
