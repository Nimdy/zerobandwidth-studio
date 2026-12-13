import { test } from "node:test";
import assert from "node:assert/strict";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";

import {
  assembleSceneBuilderStudioExtraction,
  parseSceneBuilderSourceArtJson,
  parseSceneBuilderTimingJson,
  parseSceneBuilderShotSemantics,
  parseSceneBuilderStudioVisionJson,
  planSceneBuilderShotSlots,
  sceneBuilderSourceSetSha256,
} from "@/lib/projects/scene-builder-studio";
import { sceneBuilderTakeBudget } from "@/lib/projects/scene-builder-take-budget";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";

const artifact = (id, declaredRole) => ({
  role: "planning-board",
  artifactId: id.repeat(64),
  sha256: id.repeat(64),
  byteLength: 100,
  mediaType: "image/png",
  originalName: `${id}.png`,
  width: 1000,
  height: 2000,
  declaredRole,
});

const raw = JSON.stringify({
  concept: "Signals become physical reality.",
  references: [
    { sourceIndex: 1, suggestedRole: "series-style-bible", summary: "Global art direction", confidence: 0.96 },
    { sourceIndex: 2, suggestedRole: "project-storyboard", summary: "Timed track board", confidence: 0.94 },
  ],
  artDirection: {
    renderingMedium: "cinematic digital surrealism with volumetric bloom",
    palette: ["deep indigo", "electric cyan", "violet-magenta"],
    lighting: "luminous signal cores in deep shadow",
    composition: "monumental symmetry and layered depth",
    scale: "human silhouettes against vast spaces",
    materials: ["reflective liquid", "particles"],
    characterLanguage: "cyan and violet energy identities",
    environmentLanguage: "dark signal spaces opening into physical dawn",
    motionLanguage: "data streams and expanding pulses",
    motifs: ["signal core", "portal", "memory fragments"],
    temporalEvolution: "cold digital darkness evolves toward warm dawn",
    exclusions: ["storyboard typography", "panel borders", "logos"],
    evidence: [
      { sourceIndex: 1, region: "center panels", observation: "Cyan and magenta figures face a luminous core.", confidence: 0.94 },
      { sourceIndex: 2, region: "lower row", observation: "The palette warms as the signal becomes physical.", confidence: 0.9 },
    ],
  },
  styleConcepts: [
    { id: "original-signal", title: "Original Signal", description: "Faithful baseline", palette: ["indigo", "cyan", "magenta"], lighting: "core bloom", composition: "symmetric depth", materials: ["particles"], motifs: ["signal core"], characterTreatment: "energy-coded silhouettes", environmentTreatment: "vast signal space", variationFromFaithful: "None", styleContract: "Cinematic digital surrealism, monumental indigo space, electric cyan and violet signal light, volumetric bloom, reflective particles, deep layered perspective" },
    { id: "memory-cathedral", title: "Memory Cathedral", description: "Architectural emphasis", palette: ["indigo", "cyan"], lighting: "vaulted bloom", composition: "cathedral symmetry", materials: ["glass"], motifs: ["portal"], characterTreatment: "small silhouettes", environmentTreatment: "monumental chambers", variationFromFaithful: "More architecture", styleContract: "Monumental digital cathedral spaces, indigo shadow, cyan signal light, violet accents, reflective glass, volumetric depth" },
    { id: "living-runtime", title: "Living Runtime", description: "Organic signal emphasis", palette: ["violet", "cyan", "warm dawn"], lighting: "fluid glow", composition: "flowing depth", materials: ["liquid light"], motifs: ["data stream"], characterTreatment: "signals becoming human", environmentTreatment: "digital matter becoming physical", variationFromFaithful: "More organic", styleContract: "Living streams of cyan and violet light becoming physical matter, cinematic surrealism, fluid reflective surfaces, warm dawn emerging through indigo" },
  ],
  scenes: [{ sceneNumber: 1, start: "0:00", end: "0:48", title: "The Void", description: "A hidden pulse wakes in a dark signal field.", camera: "slow approach", mood: "anticipation", color: "black and cyan", confidence: 0.92 }],
});

const sourceArtRaw = JSON.stringify({
  suggestedRole: "series-style-bible",
  summary: "A dense visual bible with luminous signal figures and deep spatial layers.",
  confidence: 0.95,
  artDirection: {
    renderingMedium: "cinematic digital surrealism",
    palette: ["deep indigo", "electric cyan", "violet-magenta"],
    lighting: "volumetric signal bloom in deep shadow",
    composition: "layered monumental depth with centered figures",
    scale: "human figures against vast signal spaces",
    materials: ["particles", "reflective liquid light"],
    characterLanguage: "energy-coded human silhouettes",
    environmentLanguage: "abstract signal chambers",
    motionLanguage: "flowing data streams and expanding pulses",
    motifs: ["signal core", "portal"],
    temporalEvolution: "digital darkness resolves toward physical light",
    exclusions: ["board typography", "panel borders"],
    evidence: [
      { region: "center panel", observation: "A cyan figure faces a violet luminous core.", confidence: 0.94 },
    ],
  },
});

const timingRaw = JSON.stringify({
  scenes: [
    { sceneNumber: 1, start: "0:00", end: "0:48", title: "The Void", description: "A hidden pulse wakes in a dark signal field.", camera: "slow approach", mood: "anticipation", color: "black and cyan", confidence: 0.92 },
    { sceneNumber: 2, start: "0:48", end: "1:36", title: "First Distinction", description: "Two signal forms separate and begin to perceive each other.", camera: "paired medium frames", mood: "recognition", color: "cyan and violet", confidence: 0.9 },
  ],
});

const synthesisRaw = JSON.stringify({
  concept: "Signals become physical reality.",
  artDirection: {
    renderingMedium: "cinematic digital surrealism with volumetric bloom",
    palette: ["deep indigo", "electric cyan", "violet-magenta"],
    lighting: "luminous signal cores in deep shadow",
    composition: "monumental symmetry and layered depth",
    scale: "human silhouettes against vast spaces",
    materials: ["reflective liquid", "particles"],
    characterLanguage: "cyan and violet energy identities",
    environmentLanguage: "dark signal spaces opening into physical dawn",
    motionLanguage: "data streams and expanding pulses",
    motifs: ["signal core", "portal", "memory fragments"],
    temporalEvolution: "cold digital darkness evolves toward warm dawn",
    exclusions: ["storyboard typography", "panel borders"],
  },
  styleConcepts: JSON.parse(raw).styleConcepts,
});

test("phased analysis binds source evidence before text-only synthesis and keeps timing separate", () => {
  const sourceAnalysis = parseSceneBuilderSourceArtJson(sourceArtRaw, {
    sourceIndex: 1,
    artifact: artifact("a", "series-style-bible"),
  });
  const timing = parseSceneBuilderTimingJson(timingRaw, { kind: "project" });
  const extraction = assembleSceneBuilderStudioExtraction(synthesisRaw, {
    sourceAnalyses: [sourceAnalysis],
    timing,
    scope: { kind: "project" },
  });

  assert.equal(extraction.sources[0].suggestedRole, "series-style-bible");
  assert.equal(extraction.artDirection.evidence[0].sourceArtifactId, "a".repeat(64));
  assert.equal(extraction.scenes.length, 2);
  assert.equal(extraction.scenes[1].start, 48);
  assert.equal(extraction.styleConcepts.length, 3);
});

test("each phase fails at its own contract instead of surfacing one generic combined-response error", () => {
  assert.throws(() => parseSceneBuilderSourceArtJson("{}", {
    sourceIndex: 1,
    artifact: artifact("a", "visual-style-reference"),
  }), /source 1 art analysis is incomplete/i);
  assert.throws(() => parseSceneBuilderTimingJson('{"scenes":[]}', { kind: "project" }), /timing analysis produced no usable timed Scenes/i);
  assert.throws(() => assembleSceneBuilderStudioExtraction('{"concept":"empty"}', {
    sourceAnalyses: [parseSceneBuilderSourceArtJson(sourceArtRaw, {
      sourceIndex: 1,
      artifact: artifact("a", "series-style-bible"),
    })],
    timing: parseSceneBuilderTimingJson(timingRaw, { kind: "project" }),
    scope: { kind: "project" },
  }), /style synthesis is incomplete/i);
});

test("multi-reference analysis keeps source roles, evidence, and 3–6 controlled style concepts", () => {
  const extraction = parseSceneBuilderStudioVisionJson(raw, {
    sources: [
      { artifact: artifact("a", "series-style-bible") },
      { artifact: artifact("b", "project-storyboard") },
    ],
    scope: { kind: "project" },
  });
  assert.equal(extraction.sources[0].declaredRole, "series-style-bible");
  assert.equal(extraction.sources[1].suggestedRole, "project-storyboard");
  assert.equal(extraction.artDirection.evidence[0].sourceArtifactId, "a".repeat(64));
  assert.equal(extraction.styleConcepts.length, 3);
  assert.ok(extraction.styleConcepts.every((concept) => /^[a-f0-9]{64}$/.test(concept.sha256)));
  assert.equal(extraction.scenes[0].end, 48);
});

test("reference-pack hash is stable across upload order but changes with declared role", () => {
  const parsed = parseSceneBuilderStudioVisionJson(raw, {
    sources: [
      { artifact: artifact("a", "series-style-bible") },
      { artifact: artifact("b", "project-storyboard") },
    ],
    scope: { kind: "project" },
  });
  assert.equal(
    sceneBuilderSourceSetSha256(parsed.sources),
    sceneBuilderSourceSetSha256([...parsed.sources].reverse()),
  );
  assert.notEqual(
    sceneBuilderSourceSetSha256(parsed.sources),
    sceneBuilderSourceSetSha256(parsed.sources.map((source, index) => index === 0 ? { ...source, declaredRole: "visual-style-reference" } : source)),
  );
});

test("style contracts are sanitized when document or negative language could leak into pixels", () => {
  const unsafe = JSON.parse(raw);
  unsafe.styleConcepts[0].styleContract += ", no captions or logos";
  const extraction = parseSceneBuilderStudioVisionJson(JSON.stringify(unsafe), {
    sources: [
      { artifact: artifact("a", "series-style-bible") },
      { artifact: artifact("b", "project-storyboard") },
    ],
    scope: { kind: "project" },
  });
  assert.doesNotMatch(extraction.styleConcepts[0].styleContract, /no captions|logos/i);
  assert.match(extraction.styleConcepts[0].styleContract, /Cinematic digital surrealism/);
  /*
   * NO WARNING FOR THE ROUTINE CASE. The unsafe clause was removed and the rest
   * of the concept survived, which is the norm rather than an anomaly:
   * describing a look naturally produces "no visible text" and "no facial
   * features". Measured against a real board on 2026-08-29 this fired on 6
   * concepts out of 6 -- six identical lines, which is exactly what teaches a
   * producer to stop reading warnings. The stripping is still right; it is just
   * not news.
   */
  assert.equal(
    extraction.warnings.some((warning) => /style contract was entirely/i.test(warning)), false,
    "a concept that survived sanitization must not be reported",
  );
});

test("a style contract that was ENTIRELY negative wording IS reported, because it was rebuilt", () => {
  /*
   * The case that changes what renders: nothing of the concept's own style
   * contract survived, so the executable text came from its other fields
   * instead. That is worth a line where the routine strip is not.
   */
  const unsafe = JSON.parse(raw);
  unsafe.styleConcepts[0].styleContract = "no captions, no logos, without any watermark";
  const extraction = parseSceneBuilderStudioVisionJson(JSON.stringify(unsafe), {
    sources: [
      { artifact: artifact("a", "series-style-bible") },
      { artifact: artifact("b", "project-storyboard") },
    ],
    scope: { kind: "project" },
  });
  assert.ok(
    extraction.warnings.some((warning) => /style contract was entirely document or negative wording/i.test(warning)),
    `expected a rebuild warning, got: ${JSON.stringify(extraction.warnings)}`,
  );
  assert.doesNotMatch(extraction.styleConcepts[0].styleContract, /\bno\b|logos|watermark/i);
  assert.ok(extraction.styleConcepts[0].styleContract.length > 0, "and it must still be executable");
});

test("a 48-second Scene is cut ONLY because the horizon forces it, into the fewest legal takes", () => {
  const parsed = parseSceneBuilderStudioVisionJson(raw, {
    sources: [{ artifact: artifact("b", "project-storyboard") }],
    scope: { kind: "project" },
  });
  const budget = sceneBuilderTakeBudget("ltx25-i2v");
  const slots = planSceneBuilderShotSlots(parsed.scenes, budget, null);

  /*
   * This test used to demand `slots.length >= 5` while its own title objected to
   * "five generic 9.6-second Shots" -- it was pinning the chop it complained
   * about. The 8s planning target that produced those slots was 2.3 debt wearing
   * an editorial label (#61): its stated job was leaving headroom to snap a cut
   * onto a beat, and the analysis grid it snapped against has been empty since
   * the project song lane was deleted.
   *
   * The property now asserted is the one that survives a model change: the
   * planner emits the FEWEST takes that cover the scene without exceeding what
   * has actually been measured. 48s over a 16.04s measured-safe take is three,
   * not six, and a producer who wants six cuts makes them for a reason.
   */
  assert.equal(slots.length, Math.ceil(48 / budget.target), "the split must be forced, not chosen");
  assert.equal(slots.length, 3);
  assert.equal(slots[0].start, 0);
  assert.equal(slots.at(-1).end, 48);
  assert.ok(
    slots.every((slot) => slot.end - slot.start <= budget.target + 0.001),
    "no planned slot may exceed the measured-safe take -- the planner must not choose an unmeasured length for the producer",
  );
  // ...and the legality bound still holds, which is the looser 20s horizon a
  // producer may reach by hand.
  assert.ok(slots.every((slot) => slot.end - slot.start <= LTX25_MAX_SECONDS + 0.001));
});

test("semantic Shot compiler separates opening-frame visuals from exact LTX motion", () => {
  const parsed = parseSceneBuilderStudioVisionJson(raw, {
    sources: [{ artifact: artifact("b", "project-storyboard") }],
    scope: { kind: "project" },
  });
  const slots = planSceneBuilderShotSlots(parsed.scenes, sceneBuilderTakeBudget("ltx25-i2v"), null);
  const semantics = JSON.stringify({
    shots: slots.map((slot, index) => ({
      slotId: slot.id,
      label: `Beat ${index + 1}`,
      purpose: index === 0 ? "establish" : "develop",
      transitionIntent: index === 0 ? "scene-start" : "direct-continuation",
      continuityIn: index === 0 ? "The Scene begins in a dark signal field." : "The prior pulse leaves reflections moving across the floor.",
      openingState: index === 0 ? "A dark signal field holds one small cyan center point." : "The reflected cyan pulse is already visible across the floor.",
      visual: "A small cyan signal rests at the center of a deep indigo hall.",
      action: "A luminous signal expands through the dark field.",
      motionBeats: [
        "The cyan signal expands in one smooth pulse.",
        "Reflections travel outward across the floor.",
      ],
      framing: "wide cinematic frame",
      camera: "The camera slowly pushes toward the signal, ending on a medium-wide view.",
      mood: "anticipation",
      endState: "the expanded signal fills the center third while the reflections settle",
      continuityOut: "The next shot inherits the expanded cyan center and settled floor reflections.",
      audio: "silence",
      atmosphere: "Faint suspended particles brighten as the pulse passes.",
      featuresCharacter: false,
    })),
  });
  const plan = parseSceneBuilderShotSemantics({
    raw: semantics,
    slots,
    scenes: parsed.scenes,
    style: parsed.styleConcepts[0],
    projectKind: "visual",
  });
  assert.equal(plan.length, slots.length);
  assert.match(plan[0].prompt, /Cinematic digital surrealism/);
  assert.match(plan[0].prompt, /cinematic short film frame/);
  assert.match(plan[0].prompt, /small cyan signal rests/);
  assert.match(plan[0].prompt, /dark signal field holds one small cyan center point/);
  assert.doesNotMatch(plan[0].prompt, /slowly pushes|reflections travel|silence/);
  assert.match(plan[0].motionPrompt, /cyan signal expands/);
  assert.match(plan[0].motionPrompt, /camera slowly pushes/);
  assert.match(plan[0].motionPrompt, /shot remains silent/);
  assert.doesNotMatch(plan[0].motionPrompt, /Cinematic digital surrealism/);
  assert.equal(plan[0].keyframePrompt, plan[0].prompt);
  assert.equal(plan[0].transitionIntent, "scene-start");
  assert.equal(plan[1].transitionIntent, "direct-continuation");
  assert.match(plan[0].continuityIn, /Scene begins/);
  assert.match(plan[0].continuityOut, /next shot inherits/);
  assert.equal(plan[0].motionBeats.length, 2);
});

test("semantic Shot compiler safely normalizes a single motion beat string", () => {
  const parsed = parseSceneBuilderStudioVisionJson(raw, {
    sources: [{ artifact: artifact("b", "project-storyboard") }],
    scope: { kind: "project" },
  });
  const [slot] = planSceneBuilderShotSlots(parsed.scenes, sceneBuilderTakeBudget("ltx25-i2v"), null);
  const semantics = JSON.stringify({
    shots: [{
      slotId: slot.id,
      label: "Opening pulse",
      purpose: "establish",
      transitionIntent: "scene-start",
      continuityIn: "The Scene opens in a dark field before the first pulse.",
      openingState: "One cyan pulse is centered in the dark field.",
      visual: "A single cyan pulse rests in the center of a dark signal field.",
      action: "The first pulse wakes inside the void.",
      motionBeats: "The cyan pulse brightens once and sends a faint ripple outward.",
      framing: "wide cinematic frame",
      camera: "The camera remains static.",
      mood: "quiet",
      endState: "the cyan pulse remains brighter at the center of the void",
      continuityOut: "The next shot inherits the brighter cyan pulse at the center of the void.",
      audio: "silence",
      atmosphere: "Tiny particles become visible around the pulse.",
      featuresCharacter: false,
    }],
  });
  const plan = parseSceneBuilderShotSemantics({
    raw: semantics,
    slots: [slot],
    scenes: parsed.scenes,
    style: parsed.styleConcepts[0],
    projectKind: "visual",
  });
  assert.deepEqual(plan[0].motionBeats, ["The cyan pulse brightens once and sends a faint ripple outward."]);
  assert.match(plan[0].motionPrompt, /cyan pulse brightens once/);
});

test("semantic Shot compiler rejects hidden controls and non-exact slot sets", () => {
  const parsed = parseSceneBuilderStudioVisionJson(raw, {
    sources: [{ artifact: artifact("b", "project-storyboard") }],
    scope: { kind: "project" },
  });
  const slots = planSceneBuilderShotSlots(parsed.scenes, sceneBuilderTakeBudget("ltx25-i2v"), null);
  const shots = slots.map((slot) => ({
    slotId: slot.id,
    label: "Beat",
    purpose: "develop",
    transitionIntent: "direct-continuation",
    continuityIn: "The prior shot leaves a centered signal.",
    openingState: "A signal is already centered in the frame.",
    visual: "A signal rests at the center of the frame.",
    action: "A signal expands.",
    motionBeats: ["The signal expands in one smooth pulse."],
    framing: "wide frame",
    camera: "The camera remains static.",
    mood: "quiet",
    endState: "the expanded signal rests at the center of the frame",
    continuityOut: "The next shot inherits the expanded centered signal.",
    audio: "silence",
    atmosphere: "source-owned",
    featuresCharacter: false,
  }));
  assert.throws(() => parseSceneBuilderShotSemantics({
    raw: JSON.stringify({ shots: shots.map((shot, index) => index === 0 ? { ...shot, seed: 42 } : shot) }),
    slots,
    scenes: parsed.scenes,
    style: parsed.styleConcepts[0],
  }), /undeclared controls/i);
  assert.throws(() => parseSceneBuilderShotSemantics({
    raw: JSON.stringify({ shots: shots.slice(1) }),
    slots,
    scenes: parsed.scenes,
    style: parsed.styleConcepts[0],
  }), /received \d+, expected \d+/i);
  assert.throws(() => parseSceneBuilderShotSemantics({
    raw: JSON.stringify({ shots: shots.map((shot, index) => index === 0 ? { ...shot, motionBeats: ["one", "two", "three", "four"] } : shot) }),
    slots,
    scenes: parsed.scenes,
    style: parsed.styleConcepts[0],
  }), /received array\(4\)/i);
});

test("the take budget is the 2.5 horizon, with 2.3's fixed 5.04s deleted", async () => {
  const { SCENE_BUILDER_TAKE_BUDGETS } = await import("@/lib/projects/scene-builder-take-budget");
  const { LTX25_MAX_SECONDS } = await import("@/lib/comfy/ltx-timing");

  /*
   * This test used to prove the budget FOLLOWED the package, because there were
   * two: `ltx-i2v` at 5.04s and `ltx25-i2v` at the model horizon. 5.04s was never
   * an editorial choice — it is 121 frames, 2.3's fixed take — and applying it to
   * a 2.5 project cut scenes to satisfy a limit that package does not have.
   *
   * 2.3 is deleted, and so is its row. What must not come back is a hard-coded
   * take ceiling below the horizon: that is the residue this whole purge is about.
   */
  assert.equal(sceneBuilderTakeBudget("ltx25-i2v").max, LTX25_MAX_SECONDS);
  // An unknown or unpinned package follows the one real lane, not a smaller guess.
  assert.equal(sceneBuilderTakeBudget(null).max, LTX25_MAX_SECONDS);
  assert.equal(sceneBuilderTakeBudget(undefined).max, LTX25_MAX_SECONDS);
  assert.equal(sceneBuilderTakeBudget("ltx-i2v").max, LTX25_MAX_SECONDS);

  assert.deepEqual(
    Object.keys(SCENE_BUILDER_TAKE_BUDGETS),
    ["ltx25-i2v"],
    "one clip lane, one budget — a second row is how 5.04s came back last time",
  );
  for (const [id, budget] of Object.entries(SCENE_BUILDER_TAKE_BUDGETS)) {
    /*
     * `target` bounds what the MACHINE chooses; `max` bounds what a producer may
     * set by hand. The gap between them is the band this rig has not rendered in,
     * which the producer may enter deliberately and the planner may not enter
     * silently. It is not "headroom to snap onto a beat" -- that was the old
     * rationale for an 8s target, and the grid it snapped against is gone.
     */
    assert.ok(budget.target < budget.max, `${id}: the planner must stop short of the legality bound`);
    assert.equal(
      budget.target,
      LTX25_MEASURED_SAFE_SECONDS,
      `${id}: the planner's ceiling must BE the measured-safe take, not a number near it`,
    );
    assert.ok(budget.max > 5.04, `${id}: no budget may sit at or below 2.3's fixed take`);
  }

  // An 8s scene is ONE continuous take now. Under the deleted 2.3 budget the same
  // scene was cut in two and joined — a real editorial cost paid for a ceiling
  // that no longer exists.
  const scene = (end) => [
    { id: "s1", sceneNumber: 1, start: 0, end, summary: "x", energy: "mid", intent: "x" },
  ];
  const plan = (end) => planSceneBuilderShotSlots(scene(end), sceneBuilderTakeBudget("ltx25-i2v"), null);
  assert.equal(plan(8).length, 1, "an 8s scene fits one 2.5 take");
  // And so does a 16s one, which the 8s planning target used to cut in half for
  // no reason a producer had asked for.
  assert.equal(plan(16).length, 1, "a 16s scene is one measured take, not two");
  assert.equal(plan(17).length, 2, "past the measured-safe take the split is forced");
});

test("A BOARD'S TIMECODE MAY BE HH:MM:SS, and rejecting it discarded a real analysis", () => {
  /*
   * Measured on the first Scene Builder analysis this rig has ever run
   * (2026-08-28, n=1 before it). Both vision phases SUCCEEDED and were
   * accurate; the timing phase returned nine well-formed scenes reading
   * `"start": "00:00:00", "end": "00:00:05"`. Every one was dropped for an
   * unreadable time, and 537 seconds of VLM work died with the message "The
   * timing analysis produced no usable timed Scenes" -- which reads as "the
   * model failed" and meant "the parser could not read two colons".
   *
   * The prompt's own instruction is "preserve visible clock text exactly", and
   * visible clock text on a board is very often HH:MM:SS. The instruction and
   * the parser disagreed about the commonest way a timecode is written.
   */
  const hms = parseSceneBuilderTimingJson(JSON.stringify({
    scenes: [
      { sceneNumber: 1, start: "00:00:00", end: "00:00:05", title: "One", description: "A city at night.", confidence: 1 },
      { sceneNumber: 2, start: "00:01:30", end: "00:02:00", title: "Two", description: "A plaza, empty.", confidence: 1 },
    ],
  }), { kind: "project" });
  assert.equal(hms.scenes.length, 2, "HH:MM:SS scenes must survive");
  assert.equal(hms.scenes[0].start, 0);
  assert.equal(hms.scenes[0].end, 5);
  assert.equal(hms.scenes[1].start, 90, "an hour field must carry minutes correctly");
  assert.equal(hms.scenes[1].end, 120);

  /* The forms that already worked must keep working, including bare seconds. */
  const mixed = parseSceneBuilderTimingJson(JSON.stringify({
    scenes: [
      { sceneNumber: 1, start: "0:00", end: "0:10", title: "a", description: "d", confidence: 1 },
      { sceneNumber: 2, start: 10, end: 20.5, title: "b", description: "d", confidence: 1 },
      { sceneNumber: 3, start: "1:00.5", end: "1:30", title: "c", description: "d", confidence: 1 },
    ],
  }), { kind: "project" });
  assert.deepEqual(mixed.scenes.map((s) => s.start), [0, 10, 60.5]);
  assert.deepEqual(mixed.scenes.map((s) => s.end), [10, 20.5, 90]);

  /* And genuine nonsense is still refused rather than guessed at. */
  assert.throws(
    () => parseSceneBuilderTimingJson(JSON.stringify({
      scenes: [{ sceneNumber: 1, start: "later", end: "the end", title: "x", description: "d", confidence: 1 }],
    }), { kind: "project" }),
    /no usable timed Scenes/i,
  );
});

/**
 * THE REASON MUST SURVIVE THE THROW.
 *
 * A board that answered in HH:MM:SS failed with "The timing analysis produced
 * no usable timed Scenes." -- true, and unactionable. The parser had computed
 * the actual reason for every rejected scene and then discarded it on the way
 * out, so diagnosing it meant reading the stored raw VLM response by hand. That
 * cost 537s of VLM time on a run whose timecodes were correct the whole time.
 *
 * Contract rule 1 in its cheapest form: name the field that carries the answer.
 */
test("a rejected Scene names the field that failed, and the failure carries it", () => {
  const noStart = '{"scenes":[{"sceneNumber":1,"start":"soon","end":"00:00:05","description":"A rooftop."}]}';
  assert.throws(
    () => parseSceneBuilderTimingJson(noStart, { kind: "project" }),
    (error) => {
      assert.match(error.message, /Scene 1 was omitted/, "must name the scene");
      assert.match(error.message, /start/, "must name the field");
      assert.match(error.message, /soon/, "must quote the value it could not read");
      return true;
    },
  );

  const backwards = '{"scenes":[{"sceneNumber":2,"start":"00:00:10","end":"00:00:04","description":"A hallway."}]}';
  assert.throws(
    () => parseSceneBuilderTimingJson(backwards, { kind: "project" }),
    /Scene 2 was omitted: end 4s does not follow start 10s/,
  );

  const noDescription = '{"scenes":[{"sceneNumber":3,"start":"00:00:00","end":"00:00:05"}]}';
  assert.throws(() => parseSceneBuilderTimingJson(noDescription, { kind: "project" }), /no description/);

  /*
   * An EMPTY array has no per-scene reason to report, so it must say that
   * rather than falling silent -- "no scenes were returned" and "six scenes
   * were returned and all six were rejected" are different diagnoses.
   */
  assert.throws(
    () => parseSceneBuilderTimingJson('{"scenes":[]}', { kind: "project" }),
    /carried 0 scene entries/,
  );
});

/**
 * And the timecode format that caused all of the above still parses. Pinned
 * here beside the reporting fix so a future narrowing of `clock` fails on the
 * behaviour rather than only on the message.
 */
test("HH:MM:SS, MM:SS and bare seconds all read as timing", () => {
  for (const [start, end, expectStart, expectEnd] of [
    ["00:00:00", "00:00:05", 0, 5],
    ["01:30", "01:35", 90, 95],
    [12, 18, 12, 18],
    ["00:01:00.5", "00:01:04", 60.5, 64],
  ]) {
    const raw = JSON.stringify({ scenes: [{ sceneNumber: 1, start, end, description: "A rooftop at night." }] });
    const parsed = parseSceneBuilderTimingJson(raw, { kind: "project" });
    assert.equal(parsed.scenes[0].start, expectStart, `start ${start}`);
    assert.equal(parsed.scenes[0].end, expectEnd, `end ${end}`);
  }
});
