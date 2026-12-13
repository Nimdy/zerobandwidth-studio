import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  characterManagedReferenceCandidateSha256,
  createCharacterManagedReferenceCandidate,
  parseStoredCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2,
  CHARACTER_MANAGED_REFERENCE_CANVAS,
  CHARACTER_MANAGED_REFERENCE_RECIPES,
  CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V2,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V2,
  characterManagedReferenceSubjectDescription,
  composeCharacterManagedReferencePrompt,
} from "@/lib/projects/character-managed-reference-recipe";

/*
 * THE SUBJECT IS WHAT IMAGE 1 SHOWS, AND WHAT THE ARTIST WROTE (registry 12,
 * 2026-09-05).
 *
 * Up to registry 11 every view Recipe bound one fixed sentence about a PERSON
 * ("the exact person's face, hair, skin tone, wardrobe cues... both complete
 * feet... sharp realistic detail") and never read the character. From an
 * anime headshot of a being of light the Full Body drew a blue-skinned
 * shirtless man in jeans and boots, twice; from a human photograph the same
 * Recipe drew the same woman, because the words agreed with her picture. Now
 * a candidate's prompt is COMPOSED at issue from the Recipe's image-led text
 * and the record's own description, carried on the candidate, and recomposed
 * by the contract before a Run. Every rule below was broken on purpose and
 * watched fail.
 */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const ZERO = "A man's broad shoulders, flat masculine chest, and straight hips; body made of translucent particle-filament in electric cyan #00F0FF and deep blue #0A1BFF.   Below the hips, the body dissolves into a tail of cyan ribbons, no feet.\n\nFace: two eyes of white light, no expression.";
const ZERO_NORMALISED = "A man's broad shoulders, flat masculine chest, and straight hips; body made of translucent particle-filament in electric cyan #00F0FF and deep blue #0A1BFF. Below the hips, the body dissolves into a tail of cyan ribbons, no feet. Face: two eyes of white light, no expression.";
const LIVE = [
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
];

test("every live Recipe composes; every retired one binds its fixed text; the words name no person, skin, wardrobe, footwear, feet, studio or realism", () => {
  assert.deepEqual(CHARACTER_MANAGED_REFERENCE_RECIPES.map((r) => r.recipe.version), ["8", "3", "3", "3", "7", "9"]);
  /*
   * REGISTRY 15 (2026-09-05): the same six recipes bumped once each (Side 7
   * to 8, Headshot and both three-quarters 2 to 3, Full Body 5 to 6, Back 8
   * to 9) to declare the 1216x1632 canvas and run on the project-keyframe
   * fork. The words, their hashes, the lead, the seeds and the source rules
   * did not move; the version each replaced is retired and still parses.
   * Registry 16 (2026-09-06) retired the canvas Full Body v6 in its turn, so
   * that pair reads [v6, v5] here, both retired, and the live v7 is held
   * against v6 below.
   */
  for (const [canvas, retired, live] of [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7, true],
    [CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2, true],
    [CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE, CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V2, true],
    [CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE, CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V2, true],
    [CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5, false],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8, true],
  ]) {
    assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(canvas), live, `${canvas.recipe.id} v${canvas.recipe.version} ${live ? "is" : "is no longer"} the live version`);
    assert.equal(canvas.recipe.id, retired.recipe.id);
    assert.equal(Number(canvas.recipe.version), Number(retired.recipe.version) + 1, `${canvas.recipe.id} bumped once`);
    assert.equal(canvas.exactPrompt, retired.exactPrompt, `${canvas.recipe.id}: the canvas moved no word`);
    assert.equal(canvas.exactPromptSha256, retired.exactPromptSha256);
    assert.equal(canvas.seed, retired.seed);
    assert.deepEqual(canvas.subjectPrompt, retired.subjectPrompt);
    assert.deepEqual(canvas.sourceRule, retired.sourceRule);
    assert.deepEqual(canvas.canvas, { width: 1216, height: 1632 }, `${canvas.recipe.id} declares the canvas`);
    assert.equal(canvas.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS);
    assert.equal(retired.canvas, undefined, `${retired.recipe.id} v${retired.recipe.version} declared none`);
  }
  /*
   * REGISTRY 16 (2026-09-06): the Full Body alone moves, 6 to 7, to re-draw
   * from the adopted Full Body with the whole subject inside the frame. New
   * words with their own hash, the turns' source rule, its own epoch; the
   * seed, the lead, the canvas and the review questions are v6's. The retired
   * v6 keeps v5's words, its identity-only rule and its canvas, and parses.
   */
  const fullBody = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const fullBodyV6 = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(fullBody.recipe.id, fullBodyV6.recipe.id);
  assert.equal(fullBody.recipe.version, "7");
  assert.equal(fullBodyV6.recipe.version, "6");
  assert.equal(fullBody.evidenceEpoch, "generation-receipt-v7:qwen-character-full-body:2026-09-06");
  assert.equal(fullBodyV6.evidenceEpoch, "generation-receipt-v6:qwen-character-full-body:2026-09-05");
  assert.notEqual(fullBody.exactPrompt, fullBodyV6.exactPrompt, "v7 speaks new words");
  assert.equal(fullBody.exactPromptSha256, "0f4542146d768b5b3577278af70e1c34623b901cc23ba911b0f8f26d2c7cb5ad");
  assert.equal(fullBodyV6.exactPromptSha256, "bf9d341c685d9a840017927c9dbca7e4fa7e105677bcef5879ba239c88b032b7");
  assert.equal(fullBodyV6.exactPromptSha256, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.exactPromptSha256, "v6 bound v5's words");
  assert.match(fullBody.exactPrompt, /from the top of the head to the lowest point of the body, the whole of the subject inside the frame with nothing cut off at any edge/, "v7 asks for the whole subject, never for feet");
  assert.match(fullBody.exactPrompt, /If Image 1 already shows the whole subject, keep its pose, proportions, and every visible part exactly as they are, and change nothing but the rendering\./, "and a re-draw from a whole body changes only the rendering");
  assert.doesNotMatch(fullBodyV6.exactPrompt, /nothing cut off at any edge|already shows the whole subject/, "words v6 never spoke (v5's words already reached the lowest point of the body; the frame and the re-draw are v7's)");
  assert.equal(fullBody.seed, fullBodyV6.seed);
  assert.deepEqual(fullBody.subjectPrompt, fullBodyV6.subjectPrompt);
  assert.deepEqual(fullBody.review.questions, fullBodyV6.review.questions, "the review questions are v6's");
  assert.equal(fullBody.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS);
  assert.equal(fullBodyV6.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS, "v6 declared the canvas too");
  assert.deepEqual(fullBodyV6.sourceRule.allowedManagedViews, ["headshot", "front"], "v6 bootstrapped from the identity alone");
  /*
   * REGISTRY 14: a turn may take the adopted Full Body as its one input. From
   * a headshot alone the single-input Side turned the body but invented it in
   * its own style (run a096479a); the Full Body is the picture that has the
   * look, so the artist may select it as the identity source for Side and Back.
   * REGISTRY 16: the Full Body re-draws from the adopted Full Body under the
   * same rule, byte for byte the turns' rule. The portrait recipes still take
   * the headshot or the front only.
   */
  assert.deepEqual(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.deepEqual(CHARACTER_BACK_MANAGED_REFERENCE_RECIPE.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.deepEqual(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.deepEqual(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.sourceRule, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule, "the Full Body's rule is the turns' rule");
  for (const recipe of [CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE, CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE]) {
    assert.ok(!recipe.sourceRule.allowedManagedViews.includes("body"), `${recipe.recipe.id} is a portrait; a body source stays refused`);
  }
  /*
   * REGISTRY 13: Side and Back take the identity image and the words alone.
   * Measured three times (runs fc1eed32, 575a060e, 1f02f608): a front-facing
   * Full Body handed in as Image 2 is a pose the model copies; the Side turned
   * only the head, the Back did not turn. The single-input Full Body built
   * the whole body from the headshot and the description (run 2ca65669).
   */
  for (const recipe of [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE]) {
    assert.equal(recipe.supportingSourceRules, undefined, `${recipe.recipe.id} hands the model no pose to copy`);
    assert.deepEqual(Object.keys(recipe.artifacts), ["input", "output"]);
    assert.doesNotMatch(recipe.exactPrompt, /Image 2/, `${recipe.recipe.id} speaks of Image 1 only`);
    assert.match(recipe.exactPrompt, /Continue every part of the body that Image 1 does not show in the same construction/);
    assert.match(recipe.exactPrompt, /turned (a quarter turn|all the way around)/);
    for (const question of recipe.review.questions) assert.doesNotMatch(question.question, /Image 2|Full Body authority/, `${recipe.recipe.id} asks about Image 1 only: ${question.id}`);
  }
  for (const recipe of LIVE) {
    assert.deepEqual(recipe.subjectPrompt, { lead: "The subject, in the artist's words: " }, recipe.recipe.id);
    assert.equal(sha256(recipe.exactPrompt), recipe.exactPromptSha256, `${recipe.recipe.id}: the pinned hash is the prompt's own`);
    assert.doesNotMatch(recipe.exactPrompt, /\bperson\b|skin tone|wardrobe|footwear|\bfeet\b|studio|realistic|photoreal/i, `${recipe.recipe.id} describes no human`);
    assert.match(recipe.exactPrompt, /Image 1/, `${recipe.recipe.id} is image-led`);
    assert.match(recipe.exactPrompt, /Add nothing that (Image 1|the images) do(es)? not show/, `${recipe.recipe.id} adds nothing the image does not show`);
    for (const question of recipe.review.questions) assert.doesNotMatch(question.question, /\bperson\b|photorealism|both feet|clothing shown in Image 2, without/, `${recipe.recipe.id} asks about a subject: ${question.id}`);
  }
  assert.equal(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4.subjectPrompt, undefined, "the retired version composes nothing");
  assert.match(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4.exactPrompt, /exact person's face, hair, skin tone/, "and still parses the evidence issued under its own words");
});

test("the artist's description is carried as the compose reads it: trimmed, one space between words, capped, or null", () => {
  assert.equal(characterManagedReferenceSubjectDescription(ZERO), ZERO_NORMALISED);
  assert.equal(characterManagedReferenceSubjectDescription("   "), null);
  assert.equal(characterManagedReferenceSubjectDescription(""), null);
  assert.equal(characterManagedReferenceSubjectDescription(null), null);
  assert.equal(characterManagedReferenceSubjectDescription(undefined), null);
  assert.equal(characterManagedReferenceSubjectDescription(42), null);
  const long = "x".repeat(CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH + 50);
  assert.equal(characterManagedReferenceSubjectDescription(long).length, CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH);
  assert.equal(CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH, 2000, "the same cap as the character route");
});

test("the composed prompt is the Recipe's text, the lead, and the description; without a description it is the Recipe's text alone; a retired version ignores the description", () => {
  const body = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.equal(composeCharacterManagedReferencePrompt(body, ZERO), `${body.exactPrompt} The subject, in the artist's words: ${ZERO_NORMALISED}`);
  assert.equal(composeCharacterManagedReferencePrompt(body, null), body.exactPrompt, "a human photographed in a studio, with no description, reads as the image-led text alone");
  assert.equal(composeCharacterManagedReferencePrompt(body, "  \n "), body.exactPrompt);
  assert.equal(composeCharacterManagedReferencePrompt(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4, ZERO), CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4.exactPrompt, "registry 11 never read the character, and its stored evidence must compose to what it bound");
});

/*
 * REGISTRY 15: a live view declares a canvas, so its package is the
 * project-keyframe fork, resolved through the adapter from the Recipe itself
 * (a literal here would be a second copy of the rule). The retired Full Body
 * v4 declared none and issued under official-full; its fixture keeps those
 * literals, because parsing that evidence is what the retired version is for.
 */
const LIVE_FULL_BODY_PACKAGE = qwenImageEdit2511ManagedReferencePackage(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE);
const LIVE_PACKAGE_EVIDENCE = {
  artifactId: LIVE_FULL_BODY_PACKAGE.packageId,
  revisionId: LIVE_FULL_BODY_PACKAGE.packageRevision,
  rawSourceSha256: LIVE_FULL_BODY_PACKAGE.rawSourceSha256,
  sourceGraphSha256: LIVE_FULL_BODY_PACKAGE.sourceGraphSha256,
  modelManifestSha256: LIVE_FULL_BODY_PACKAGE.modelManifestSha256,
  operationalStatusAtIssue: "sovereign",
};
const OFFICIAL_FULL_PACKAGE_EVIDENCE = {
  artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  operationalStatusAtIssue: "sovereign",
};
function bodyInput(overrides = {}) {
  const sha = "a".repeat(64);
  return {
    id: "00000000-0000-4000-8000-000000000011",
    issuedAt: "2026-09-05T01:00:00.000Z",
    characterId: "zero",
    characterRevision: "2026-09-05T00:44:20.565Z",
    sourceArtifact: {
      ref: { filename: "upload-headshot.png", subfolder: "character-library/zero", type: "output" },
      artifactId: `sha256:${sha}`,
      artifactSha256: sha,
      byteLength: 123,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-09-05T00:32:33.999Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: { ...LIVE_PACKAGE_EVIDENCE },
    ...overrides,
  };
}

test("a Full Body candidate for a described being carries the description and binds the composed prompt, hashed by its own bytes, and round-trips through the parser", () => {
  const recipe = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const candidate = createCharacterManagedReferenceCandidate(recipe, bodyInput({ subjectDescription: ZERO }));
  assert.deepEqual(Object.keys(candidate.intent).sort(), ["exactPrompt", "exactPromptSha256", "seed", "subjectDescription"]);
  assert.equal(candidate.intent.subjectDescription, ZERO_NORMALISED);
  assert.equal(candidate.intent.exactPrompt, composeCharacterManagedReferencePrompt(recipe, ZERO));
  assert.match(candidate.intent.exactPrompt, /tail of cyan ribbons, no feet/, "the words Image 1 cannot show are in the prompt");
  assert.equal(candidate.intent.exactPromptSha256, sha256(candidate.intent.exactPrompt));
  assert.notEqual(candidate.intent.exactPromptSha256, recipe.exactPromptSha256, "a composed prompt is not the Recipe's fixed hash");
  assert.equal(candidate.intent.seed, 424242);
  assert.equal(candidate.recipe.version, "7");
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, "registry 15: a live view runs on the project-keyframe fork");
  assert.notEqual(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(candidate.package.modelManifestSha256, QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256, "on the same weights as official-full");
  const parsed = parseStoredCharacterManagedReferenceCandidate(recipe, structuredClone(candidate));
  assert.deepEqual(parsed, candidate);
});

test("a Full Body candidate for a character with no description binds the Recipe's text alone, so a human photograph reads as before", () => {
  const recipe = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  for (const subjectDescription of [null, undefined, "", "   "]) {
    const candidate = createCharacterManagedReferenceCandidate(recipe, bodyInput({ subjectDescription }));
    assert.equal(candidate.intent.subjectDescription, null);
    assert.equal(candidate.intent.exactPrompt, recipe.exactPrompt);
    assert.equal(candidate.intent.exactPromptSha256, recipe.exactPromptSha256);
    assert.deepEqual(parseStoredCharacterManagedReferenceCandidate(recipe, structuredClone(candidate)), candidate);
  }
});

test("the parser refuses a stored candidate whose description, prompt and hash disagree, and the wrong intent shape for the version", () => {
  const recipe = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const candidate = createCharacterManagedReferenceCandidate(recipe, bodyInput({ subjectDescription: ZERO }));
  const tampered = (mutate) => { const copy = structuredClone(candidate); mutate(copy); return parseStoredCharacterManagedReferenceCandidate(recipe, copy); };
  assert.equal(tampered((c) => { c.intent.subjectDescription = "a tan man in his late thirties"; }), null, "a description swapped after issue no longer composes to the bound prompt");
  assert.equal(tampered((c) => { c.intent.exactPrompt = recipe.exactPrompt; }), null, "the Recipe's bare text is not this candidate's prompt");
  assert.equal(tampered((c) => { c.intent.exactPrompt = `${c.intent.exactPrompt} and jeans`; }), null, "a word added to the prompt");
  assert.equal(tampered((c) => { c.intent.exactPromptSha256 = recipe.exactPromptSha256; }), null, "the Recipe's fixed hash on a composed prompt");
  assert.equal(tampered((c) => { c.intent.subjectDescription = `  ${ZERO_NORMALISED}`; }), null, "a description stored other than as the compose reads it");
  assert.equal(tampered((c) => { delete c.intent.subjectDescription; }), null, "a registry-12 candidate without its description key");
  assert.equal(tampered((c) => { c.intent.seed = 7; }), null);
  /*
   * The one that matters: a record rewritten CONSISTENTLY, its prompt, the
   * prompt's own hash, the intent digest and the candidate digest all
   * agreeing with each other, but whose prompt is not what the Recipe
   * composes from the stored description. Only the recompose refuses it; a
   * parser that trusted a self-consistent record would let a hand-written
   * prompt ride a Recipe's name into a Run.
   */
  const consistent = structuredClone(candidate);
  consistent.intent = { ...consistent.intent, exactPrompt: `${recipe.exactPrompt} A tan man in his late thirties, blue eyes, black jeans.` };
  consistent.intent.exactPromptSha256 = sha256(consistent.intent.exactPrompt);
  consistent.intentSha256 = stableJsonSha256(consistent.intent);
  const { candidateSha256: _drop, ...material } = consistent;
  consistent.candidateSha256 = characterManagedReferenceCandidateSha256(material);
  assert.equal(parseStoredCharacterManagedReferenceCandidate(recipe, consistent), null, "a self-consistent record whose prompt is not the compose of its own description is refused");
  assert.throws(
    () => createCharacterManagedReferenceCandidate(recipe, bodyInput({ subjectDescription: ZERO, packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE } })),
    /outside the fixed Recipe/,
    "registry 15: official-full evidence cannot issue a canvas Recipe's candidate",
  );
  /*
   * The stored record's package, with its digests rewritten to agree, so the
   * package check is the only thing left to refuse it; the fork's own
   * evidence through the same rewrite is the control.
   */
  const repackaged = (packageEvidence) => {
    const copy = structuredClone(candidate);
    copy.package = { ...packageEvidence };
    const { candidateSha256: _digest, ...rest } = copy;
    copy.candidateSha256 = characterManagedReferenceCandidateSha256(rest);
    return parseStoredCharacterManagedReferenceCandidate(recipe, copy);
  };
  assert.deepEqual(repackaged(LIVE_PACKAGE_EVIDENCE), candidate, "the rewrite is sound: the fork's own evidence still parses");
  assert.equal(repackaged(OFFICIAL_FULL_PACKAGE_EVIDENCE), null, "official-full evidence, digests agreeing, is refused by the package check alone");
  const retired = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4;
  assert.throws(
    () => createCharacterManagedReferenceCandidate(retired, bodyInput({ subjectDescription: ZERO })),
    /outside the fixed Recipe/,
    "and the fork's evidence cannot issue a retired version's candidate",
  );
  const old = createCharacterManagedReferenceCandidate(retired, bodyInput({ subjectDescription: ZERO, packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE } }));
  assert.deepEqual(Object.keys(old.intent).sort(), ["exactPrompt", "exactPromptSha256", "seed"], "a retired version keeps the three-key intent and ignores the description");
  assert.equal(old.intent.exactPrompt, retired.exactPrompt);
  assert.equal(old.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID, "a retired version's evidence is official-full");
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidate(retired, structuredClone(old)), old, "and still parses under registry 15");
  const widened = structuredClone(old); widened.intent.subjectDescription = null;
  assert.equal(parseStoredCharacterManagedReferenceCandidate(retired, widened), null, "a description key on a retired version's candidate is refused");
});

test("the contract binds the candidate's composed prompt and recomposes it before a Run (source)", () => {
  const contract = readFileSync(new URL("../lib/projects/character-managed-reference-workflow-package-contract.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(contract, /\{ slotId: "prompt", value: source\.candidate\.intent\.exactPrompt \}/, "the prompt slot carries the candidate's own prompt");
  assert.match(contract, /composeCharacterManagedReferencePrompt\(\s*definition,\s*source\.candidate\.intent\.subjectDescription \?\? null,?\s*\)/, "recomposed from the Recipe and the candidate's stored description");
  assert.match(contract, /source\.candidate\.intent\.exactPromptSha256 !== sha256Hex\(expectedPrompt\)/, "and hashed by the same function");
  assert.doesNotMatch(contract, /bindings\.get\("prompt"\) !== definition\.exactPrompt/, "the registry-11 compare against the fixed text is gone");
  const server = readFileSync(new URL("../lib/projects/character-managed-reference-candidate-server.ts", import.meta.url), "utf8");
  assert.match(server, /subjectDescription: observed\.character\.description,/, "the server hands the record's description to the candidate at issue");
});
