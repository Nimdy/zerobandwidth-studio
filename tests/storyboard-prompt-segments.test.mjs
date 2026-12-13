import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * THE SEGMENTED COMPOSERS ARE THE COMPOSERS (design §8.0).
 *
 * Board lint attributes every finding to the field that contributed the words
 * -- the panel's own words, the scene setting, a contract field, a picture
 * clause, the figure clause, the medium, the fidelity -- so an artist is told
 * WHICH box to edit. That attribution is only honest if the segments ARE the
 * prompt: joined, they must be the composer's output byte for byte, on every
 * branch the composer has.
 *
 * And the composers now return the join of their segments, so a second
 * property is load-bearing: NO STORED HASH MAY MOVE. Every panel's sketch
 * source sha, every sketch CAS token, every keyframe snapshot and every
 * approval content sha is computed from these strings. The golden digests
 * below were captured from the composers as they stood at 58ed5482, BEFORE the
 * segmented form existed, over the same deterministic matrix. If a digest
 * moves, a stored hash moved with it: do not re-pin it, find the byte.
 */

const types = await import("@/lib/projects/storyboard-board-types");
const style = await import("@/lib/projects/storyboard-style-contract");

/* A small deterministic PRNG, so the sampled half of the matrix is the same on every run. */
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROMPTS = [
  "",
  "   ",
  "Zero stands at a rail junction",
  "A wet platform at dawn, the lamps still lit.",
  "An empty road at night . .  ",
  "The man turns toward the window. His coat is black.",
  " ... ",
];

function contract(fields) {
  return { ...style.emptyStoryboardStyleContract(), ...fields };
}

const CONTRACTS = [
  undefined,
  null,
  contract({}),
  contract({ world: "A drowned city.", staging: "Wide and patient.", light: "Low sun.  ", filmLook: "Teal and amber." }),
  contract({ filmLook: "  Dual tone purple and cyan.  " }),
  contract({ light: "Deep shadow" }),
  contract({ world: "Real places", styleTags: "loose ink wash, dry brush." }),
  contract({ world: "Real places", staging: "One subject", filmLook: "Warm gold", tags: "neon", styleTags: "scratchboard" }),
  /* A trailing run that spans a seam: the strip eats ". ..." whole, and the join must too. */
  contract({ world: "A pier", filmLook: " ... " }),
  contract({ world: " . ", staging: "Low and wide.", light: "", filmLook: "" }),
];

const SETTINGS = ["", "A night market under tarps.", "  The same room, later . ", " . "];

const ARROWS = [
  [],
  [{ from: { x: 0.2, y: 0.5 }, to: { x: 0.8, y: 0.5 } }],
  [{ from: { x: 0.2, y: 0.2 }, to: { x: 0.8, y: 0.8 } }, { from: { x: 0.5, y: 0.9 }, to: { x: 0.5, y: 0.1 } }],
];

const CASTS = [[], ["Zero"], ["Zero", "Bandwidth"], ["  "]];

function pictureOf(r) {
  const pick = (table) => table[Math.floor(r() * table.length)].id;
  return {
    shotSize: pick(types.STORYBOARD_SHOT_SIZES),
    subjectPlacement: pick(types.STORYBOARD_SUBJECT_PLACEMENTS),
    subjectPosture: pick(types.STORYBOARD_SUBJECT_POSTURES),
  };
}

/*
 * THE MATRIX: every value of every dimension at least once against defaults
 * (so each branch is reached on its own), then a seeded sample of the cross
 * product (so branches are reached in combination).
 */
function sketchCases() {
  const cases = [];
  const base = {
    prompt: PROMPTS[2], contract: CONTRACTS[3], fidelity: "drawn", picture: {}, medium: "graphite",
    setting: "", nobody: false, figures: "people",
  };
  const add = (overrides) => cases.push({ ...base, ...overrides });
  for (const prompt of PROMPTS) add({ prompt });
  for (const c of CONTRACTS) add({ contract: c });
  for (const fidelity of types.STORYBOARD_SKETCH_FIDELITIES) add({ fidelity: fidelity.id });
  for (const medium of types.STORYBOARD_SKETCH_MEDIA) add({ medium: medium.id });
  for (const setting of SETTINGS) add({ setting });
  for (const figures of types.STORYBOARD_SKETCH_FIGURES) add({ figures: figures.id });
  for (const size of types.STORYBOARD_SHOT_SIZES) {
    for (const nobody of [false, true]) {
      for (const figures of types.STORYBOARD_SKETCH_FIGURES) add({ picture: { shotSize: size.id }, nobody, figures: figures.id });
    }
  }
  for (const placement of types.STORYBOARD_SUBJECT_PLACEMENTS) add({ picture: { subjectPlacement: placement.id } });
  for (const posture of types.STORYBOARD_SUBJECT_POSTURES) add({ picture: { subjectPosture: posture.id } });
  const r = rng(175);
  for (let i = 0; i < 1500; i += 1) {
    add({
      prompt: PROMPTS[Math.floor(r() * PROMPTS.length)],
      contract: CONTRACTS[Math.floor(r() * CONTRACTS.length)],
      fidelity: types.STORYBOARD_SKETCH_FIDELITIES[Math.floor(r() * types.STORYBOARD_SKETCH_FIDELITIES.length)].id,
      picture: pictureOf(r),
      medium: types.STORYBOARD_SKETCH_MEDIA[Math.floor(r() * types.STORYBOARD_SKETCH_MEDIA.length)].id,
      setting: SETTINGS[Math.floor(r() * SETTINGS.length)],
      nobody: r() < 0.3,
      figures: types.STORYBOARD_SKETCH_FIGURES[Math.floor(r() * types.STORYBOARD_SKETCH_FIGURES.length)].id,
    });
  }
  return cases;
}

function keyframeCases() {
  const cases = [];
  const base = { prompt: PROMPTS[2], contract: CONTRACTS[3], picture: {}, cast: [], setting: "", nobody: false, arrows: [] };
  const add = (overrides) => cases.push({ ...base, ...overrides });
  for (const prompt of PROMPTS) add({ prompt });
  for (const c of CONTRACTS) add({ contract: c });
  for (const setting of SETTINGS) add({ setting });
  for (const cast of CASTS) {
    for (const arrows of ARROWS) {
      for (const prompt of PROMPTS) add({ cast, arrows, prompt });
    }
  }
  for (const size of types.STORYBOARD_SHOT_SIZES) {
    for (const nobody of [false, true]) add({ picture: { shotSize: size.id }, nobody, cast: ["Zero"], arrows: ARROWS[1] });
  }
  const r = rng(214);
  for (let i = 0; i < 1500; i += 1) {
    add({
      prompt: PROMPTS[Math.floor(r() * PROMPTS.length)],
      contract: CONTRACTS[Math.floor(r() * CONTRACTS.length)],
      picture: pictureOf(r),
      cast: CASTS[Math.floor(r() * CASTS.length)],
      setting: SETTINGS[Math.floor(r() * SETTINGS.length)],
      nobody: r() < 0.3,
      arrows: ARROWS[Math.floor(r() * ARROWS.length)],
    });
  }
  return cases;
}

function composeSketch(c) {
  return types.composeStoryboardSketchPrompt(c.prompt, c.contract, c.fidelity, c.picture, c.medium, c.setting, c.nobody, c.figures);
}

function composeKeyframe(c) {
  return types.composeStoryboardKeyframePrompt(c.prompt, c.contract, c.picture, c.cast, c.setting, c.nobody, c.arrows);
}

function digest(outputs) {
  return createHash("sha256").update(JSON.stringify(outputs)).digest("hex");
}

/* Captured at 58ed5482 from the composers before they were segmented. See the header. */
const SKETCH_GOLDEN = "7829ab6cfe4694e860969188d3c0d2bed55e8c3dae8fb2aac5278c3e3bfb326d";
const KEYFRAME_GOLDEN = "ee572c9aa8c258bd6c0b0b4cadc6781333a71be6481a87e9b5c4bdfdf01bd610";

test("the sketch composer composes exactly what it composed before it was segmented", () => {
  assert.equal(digest(sketchCases().map(composeSketch)), SKETCH_GOLDEN);
});

test("the keyframe composer composes exactly what it composed before it was segmented", () => {
  assert.equal(digest(keyframeCases().map(composeKeyframe)), KEYFRAME_GOLDEN);
});

function composeSketchSegments(c) {
  return types.composeStoryboardSketchPromptSegments(c.prompt, c.contract, c.fidelity, c.picture, c.medium, c.setting, c.nobody, c.figures);
}

function composeKeyframeSegments(c) {
  return types.composeStoryboardKeyframePromptSegments(c.prompt, c.contract, c.picture, c.cast, c.setting, c.nobody, c.arrows);
}

test("joined, the segments are the prompt on every case, and no segment is empty", () => {
  for (const [cases, whole, parts] of [
    [sketchCases(), composeSketch, composeSketchSegments],
    [keyframeCases(), composeKeyframe, composeKeyframeSegments],
  ]) {
    for (const c of cases) {
      const segments = parts(c);
      assert.equal(types.joinStoryboardPromptSegments(segments), whole(c));
      /* An empty segment would be a source credited with words it did not contribute. */
      for (const segment of segments) assert.ok(segment.text.length > 0, `${segment.source} is empty`);
    }
  }
});

const DECDCC9D_CONTRACT = contract({
  world: "Real places in the humid tropics, each one lit only by the light sources standing inside it",
  staging: "Anamorphic widescreen framing, one sharp subject against a background that dissolves into large soft round bokeh",
  light: "Low key and high contrast, deep shadow across most of the frame, a strong rim of light separating the subject from the dark",
  filmLook: "Dual tone purple and cyan from practical neon, high saturation in the highlights, deep cool shadows",
});

test("each piece is credited to the field that wrote it, in the order the model reads them", () => {
  const segments = types.composeStoryboardSketchPromptSegments(
    "A wide shot from low on the road.", DECDCC9D_CONTRACT, "drawn", { shotSize: "wide", subjectPlacement: "left" },
    "graphite-spot-colour", "", false, "people",
  );
  assert.deepEqual(segments.map((s) => s.source), [
    "panel.words", "contract.world", "contract.staging", "contract.light", "contract.filmLook",
    "picture.shotSize", "picture.placement", "medium",
  ]);
  assert.equal(segments[0].text, "A wide shot from low on the road", "the authored words, seam stripped");
  assert.equal(segments[4].text, `. ${DECDCC9D_CONTRACT.filmLook}`, "each later piece carries the seam before it");
  assert.match(segments[5].text, /^\. The figure is small in the frame/);
});

test("graphite withholds the film look, so no piece is credited to it", () => {
  const sources = types.composeStoryboardSketchPromptSegments("A road", DECDCC9D_CONTRACT, "drawn", {}, "graphite").map((s) => s.source);
  assert.equal(sources.includes("contract.filmLook"), false);
  assert.equal(sources.at(-1), "medium");
});

test("the figure, a style's own treatment and the fidelity are each their own piece", () => {
  const segments = types.composeStoryboardSketchPromptSegments(
    "A road", contract({ styleTags: "loose ink wash" }), "loose", { shotSize: "medium" }, "graphite", "The pier.", false, "silhouettes",
  );
  assert.deepEqual(segments.map((s) => s.source), [
    "panel.words", "scene.setting", "picture.shotSize", "figure", "contract.styleTags", "fidelity",
  ]);
  assert.match(segments.find((s) => s.source === "contract.styleTags").text, /loose ink wash/);
  assert.match(segments.at(-1).text, /^ Drawn loosely/, "the fidelity follows the medium after a space, not a seam");
});

test("the keyframe names the cast its words lack, places the mover, and closes the sentence", () => {
  const segments = types.composeStoryboardKeyframePromptSegments(
    "An empty platform at dawn", null, { shotSize: "wide" }, ["Zero"], "", false,
    [{ from: { x: 0.2, y: 0.5 }, to: { x: 0.8, y: 0.5 } }],
  );
  assert.deepEqual(segments.map((s) => s.source), ["keyframe.cast", "panel.words", "keyframe.arrow", "picture.shotSize", "punctuation"]);
  assert.equal(segments[0].text, "Zero in frame. ");
  assert.equal(segments.at(-1).text, ".");
});

/*
 * THE STORED HASHES THEMSELVES, on a board of the approved board's shape: every
 * panel's sketch source sha (the CAS token's input) and the approval content
 * sha. Captured at 58ed5482. A plan written onto a panel (design §7.4) sits
 * outside both, so adding one moves neither.
 */
const approvalModule = await import("@/lib/projects/board-approval");
const contractModule = await import("@/lib/projects/storyboard-panel-contract");
const { approvedBoardShape } = await import("./fixtures/board-lint-fixtures.mjs");

function shapedProject(board) {
  return {
    id: "decdcc9d-shape", width: 1920, height: 1080, fps: 24, kind: "music-video", castPolicy: "single", shots: [],
    song: { ref: { filename: "song.mp3", subfolder: "songs/x", type: "output" }, durationSeconds: 214.75 },
    storyboardBoard: { version: 1, id: "board", title: "Shape", createdAt: "", updatedAt: "", ...board },
  };
}

function storedHashes(project) {
  const board = project.storyboardBoard;
  const panelShas = board.panels.map((panel) => contractModule.storyboardPanelSourceSha256(contractModule.storyboardPanelSourceSnapshot(
    project, panel, types.storyboardBoardStyleContract(board), types.storyboardBoardSketchFidelity(board),
    types.storyboardBoardSketchMedium(board), types.storyboardSceneSetting(board, panel.sceneNumber), false,
    types.storyboardBoardSketchFigures(board),
  )));
  return { content: approvalModule.storyboardBoardContentSha256(project), panels: digest(panelShas) };
}

const STORED_GOLDEN = {
  content: "7510aa79043578e2ec5d6ff00bcf23b0cbfcf2cbcbe24542247fd9f46fea0fa5",
  panels: "8895a60c89bf57735216ed2eab1f7d623fd10522a76d0ae846f89ec17b8a8d90",
};

test("no stored hash moves: panel source shas and the approval content sha are what they were", () => {
  assert.deepEqual(storedHashes(shapedProject(approvedBoardShape())), STORED_GOLDEN);
});

test("a plan on a panel moves no stored hash", () => {
  const board = approvedBoardShape();
  const planned = {
    ...board,
    panels: board.panels.map((panel) => ({
      ...panel,
      plan: {
        artifactId: "a", slot: panel.order, placeId: "p", facetId: null, presence: { kind: "none" },
        composerVersion: "v", timing: "bars", composedSha256: "0".repeat(64),
      },
    })),
  };
  assert.deepEqual(storedHashes(shapedProject(planned)), STORED_GOLDEN);
});
