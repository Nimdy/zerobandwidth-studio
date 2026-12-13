import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V1,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_MANAGED_REFERENCE_CANVAS,
  CHARACTER_MANAGED_REFERENCE_RECIPES,
  CHARACTER_MANAGED_REFERENCE_RECIPE_REGISTRY_VERSION,
  CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V3,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V1,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V2,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V1,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V2,
  assertCharacterManagedReferenceRecipeForTarget,
  assertCharacterManagedReferenceRecipeIdentity,
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeForIdentity,
  characterManagedReferenceRecipeForTarget,
  characterManagedReferenceSourceIsAllowed,
  composeCharacterManagedReferencePrompt,
  isCharacterManagedReferenceTargetView,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256,
  CHARACTER_SIDE_PROFILE_FIXED_SEED,
  CHARACTER_SIDE_PROFILE_RECIPE_ID,
  CHARACTER_SIDE_PROFILE_RECIPE_VERSION,
  CHARACTER_SIDE_PROFILE_TARGET_VIEW,
} from "@/lib/projects/character-side-profile-candidate";
import {
  CHARACTER_SIDE_PROFILE_HUMAN_REVIEW_VERSION,
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS,
  CHARACTER_SIDE_PROFILE_REVIEW_RESPONSES,
} from "@/lib/projects/character-side-profile-review-contract";
import {
  CHARACTER_SIDE_PROFILE_EVIDENCE_EPOCH,
  CHARACTER_SIDE_PROFILE_OUTPUT_ROLE,
  CHARACTER_SIDE_PROFILE_RESOURCE_TYPE,
  characterSideProfileOutputPrefix,
} from "@/lib/projects/character-side-profile-workflow-package-contract";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true);
  for (const nested of Object.values(value)) assertDeepFrozen(nested, seen);
}

/** The one lead every composing Recipe (registry 12 onward) writes before the artist's description. */
const SUBJECT_PROMPT_LEAD = "The subject, in the artist's words: ";

test("the registry is closed to six explicit managed roles and is deeply immutable", () => {
  // 12 since 2026-09-05: every live Recipe composes the artist's description
  // behind its exact prompt (`subjectPrompt`) and asks its questions of a
  // subject rather than a person. 13 the same day: Side and Back take the
  // identity image and the words alone, with no Full Body handed in as a pose
  // to copy. 14 the same day: the adopted Full Body may BE that identity
  // image for Side and Back, the one picture that has the look, while the
  // portrait Recipes still take the headshot or the front only. 15 the same
  // day: every live Recipe declares THE canvas (1216x1632) and runs on the
  // project-keyframe fork, which sizes the latent from it instead of from
  // Image 1's bucket; the prompts, seeds, questions and source rules did not
  // move. 16 on 2026-09-06: the Full Body alone moved to v7, taking the
  // turns' source rule so a re-draw binds the adopted Full Body as Image 1
  // and inherits wardrobe, pose and feet instead of inventing them from the
  // shoulders down, with new words; the other five are unchanged. The six
  // roles and their order are unchanged.
  assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPE_REGISTRY_VERSION, 16);
  assert.deepEqual(CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS, [
    "side",
    "headshot",
    "3q-left",
    "3q-right",
    "body",
    "back",
  ]);
  assert.deepEqual(
    CHARACTER_MANAGED_REFERENCE_RECIPES.map(({ targetView }) => targetView),
    ["side", "headshot", "3q-left", "3q-right", "body", "back"],
  );
  assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.length, 6);
  // Registry 14's one moved fact, stated over the closed set: the two turns
  // admit the adopted Full Body as the selected source, and the helper the
  // store and the candidate server refuse through is the one asked. Registry
  // 16 added the Full Body itself (a re-draw from the adopted body); the
  // three portrait Recipes still refuse it.
  assert.deepEqual(
    CHARACTER_MANAGED_REFERENCE_RECIPES
      .filter((definition) => characterManagedReferenceSourceIsAllowed(definition, "body"))
      .map(({ targetView }) => targetView),
    ["side", "body", "back"],
  );
  for (const definition of CHARACTER_MANAGED_REFERENCE_RECIPES) {
    assert.deepEqual(
      definition.subjectPrompt,
      { lead: SUBJECT_PROMPT_LEAD },
      definition.targetView,
    );
    // A composing Recipe with no description to compose binds its exact
    // prompt alone, byte for byte; the lead is never written on its own.
    assert.equal(
      composeCharacterManagedReferencePrompt(definition, null),
      definition.exactPrompt,
      definition.targetView,
    );
    // Registry 15's one added fact, over the closed set: every live Recipe
    // declares THE canvas, by identity and by value, so a definition that
    // spread an older version without it, or declared a size of its own, is
    // caught. 1216x1632 is the portrait bucket's aspect on the /32 grid at
    // 1.98 MP, the pixel count the keyframe fork already renders at.
    assert.equal(definition.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS, definition.targetView);
    assert.deepEqual(definition.canvas, { width: 1216, height: 1632 }, definition.targetView);
  }
  assertDeepFrozen(CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS);
  assertDeepFrozen(CHARACTER_MANAGED_REFERENCE_CANVAS);
  assertDeepFrozen(CHARACTER_MANAGED_REFERENCE_RECIPES);
});

test("the Side v8 definition turns the selected identity alone on the declared canvas, and the adopted Full Body may be that identity; v7's bucket-sized output, v6's portrait-only source and v5's Full Body authority are retired with it", () => {
  const side = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const runId = "00000000-0000-4000-8000-000000000001";

  assert.equal(side.recipe.id, CHARACTER_SIDE_PROFILE_RECIPE_ID);
  assert.equal(side.recipe.version, CHARACTER_SIDE_PROFILE_RECIPE_VERSION);
  assert.equal(side.targetView, CHARACTER_SIDE_PROFILE_TARGET_VIEW);
  assert.equal(side.resourceType, CHARACTER_SIDE_PROFILE_RESOURCE_TYPE);
  assert.equal(side.scope, "qwen-character-side-profile");
  assert.equal(side.evidenceEpoch, CHARACTER_SIDE_PROFILE_EVIDENCE_EPOCH);
  assert.equal(side.exactPrompt, CHARACTER_SIDE_PROFILE_FIXED_PROMPT);
  assert.equal(side.exactPromptSha256, CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(sha256(side.exactPrompt), CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(side.seed, CHARACTER_SIDE_PROFILE_FIXED_SEED);
  assert.equal(side.artifacts.input.role, "source-image");
  assert.equal(side.artifacts.input.ordinal, 0);
  assert.equal(side.artifacts.output.role, CHARACTER_SIDE_PROFILE_OUTPUT_ROLE);
  assert.equal(side.artifacts.output.ordinal, 0);
  assert.equal(
    characterSideProfileOutputPrefix(runId),
    `${side.outputNamespace}/${runId}`,
  );
  assert.equal(side.review.contractId, "character-side-profile-human-review");
  assert.equal(side.review.version, CHARACTER_SIDE_PROFILE_HUMAN_REVIEW_VERSION);
  assert.deepEqual(side.review.responses, CHARACTER_SIDE_PROFILE_REVIEW_RESPONSES);
  assert.deepEqual(side.review.questions, CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS);
  // Bumped to "3" on 2026-08-19 by the profile-ANGLE correction, to "4" on
  // 2026-09-05 by registry 12, which made the prompt subject-neutral and hung
  // the artist's description behind it, to "5" the same evening when v4
  // turned only the head, to "6" by registry 13, which took Image 2 away:
  // measured three times on a being of light (runs fc1eed32, 575a060e,
  // 1f02f608), a front-facing Full Body handed in as Image 2 was a pose Qwen
  // copied, and the single-input Full Body v5 built the whole body correctly;
  // and to "7" by registry 14, the same day, which let the adopted Full Body
  // be the selected identity source: from a headshot alone v6 turned the body
  // but invented it in its own style (run a096479a), and the Full Body is the
  // picture that has the look; and to "8" by registry 15, the same day, which
  // declared the canvas (1216x1632) and moved the views to the
  // project-keyframe fork, because the official-full package sized every
  // view from Image 1's bucket (880x1184 for a portrait, a face of ~90 px on
  // the Full Body drawn from it). Everything else asserted around this line
  // is deliberately unchanged: same review contract, same question ids, same
  // seed, and under 14 and 15 the same prompt and the same hash; the source
  // rule is the one fact 14 moved, the canvas the one fact 15 added. That is
  // what makes each new version a bounded retry of the authored words rather
  // than a new Recipe wearing the old name. The lead a candidate's composed
  // prompt writes before the description stays; a record with no description
  // binds `exactPrompt` alone.
  assert.equal(side.recipe.version, "8");
  assert.equal(side.evidenceEpoch, "generation-receipt-v8:qwen-character-side-profile:2026-09-05");
  assert.deepEqual(side.canvas, { width: 1216, height: 1632 });
  assert.deepEqual(side.subjectPrompt, { lead: SUBJECT_PROMPT_LEAD });
  // The TURN source rule (registry 14): the adopted Full Body first, then the
  // headshot and the front the portrait rule allows. The helper the store and
  // the candidate server refuse through must say yes to all three, and the
  // label the refusal is worded with must name the Full Body.
  assert.deepEqual(side.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  for (const view of ["body", "headshot", "front"]) {
    assert.equal(characterManagedReferenceSourceIsAllowed(side, view), true, view);
  }
  assert.equal(characterManagedReferenceSourceIsAllowed(side, "back"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(side), "Full Body or Headshot or Front");
  // Single input (registry 13): no wardrobe authority, no supporting artifact,
  // exactly the Full Body v5 shape. The keys are pinned, not only the values,
  // so a definition that still declares an empty supporting list is caught.
  assert.equal(side.supportingSourceRules, undefined);
  assert.equal(side.artifacts.supportingInputs, undefined);
  assert.deepEqual(Object.keys(side.artifacts), ["input", "output"]);
  /*
   * These lines used to pin v2's exact phrases — "true left-facing
   * side-profile full-body portrait" and "exact same clothing shown in image 2".
   * v3 rewrote the angle clause because that phrasing did not produce a profile,
   * so the assertions move to the PROPERTIES the prompt must carry rather than
   * the wording it happened to use:
   *
   *   1. the angle is stated as checkable geometry, not as a label;
   *   2. the three-quarter failure mode is named as excluded;
   *   3. the body below the head has one authority and is not restyled.
   *
   * v4 (registry 12) kept 1 and 2 word for word and reworded 3 for a subject
   * that may have no clothing at all: "shown in image 2 without restyling"
   * became "everything Image 2 shows of the body ... without restyling". v6
   * (registry 13) kept 1 and 2 again and moved 3 off Image 2 entirely: the
   * body is CONTINUED from what Image 1 shows, in the same construction, and
   * the prompt never names a second image. The property is the same; the
   * authority moved with the version.
   */
  assert.match(side.exactPrompt, /ninety-degree side profile/i);
  assert.match(side.exactPrompt, /rather than a three-quarter or front view/i);
  assert.match(
    side.exactPrompt,
    /Continue every part of the body that Image 1 does not show in the same construction, materials, surface, and style as the parts it does show/i,
  );
  assert.match(side.exactPrompt, /turned a quarter turn into an exact ninety-degree side profile/i);
  assert.doesNotMatch(side.exactPrompt, /Image 2/);
  assert.match(side.exactPrompt, /Add nothing that Image 1 does not show/i);
  // The wardrobe question asks about Image 1 and the continued body now; no
  // question on the live Side names an Image 2.
  assert.match(
    side.review.questions.find(({ id }) => id === "canonical-wardrobe-preserved")
      ?.question ?? "",
    /everything Image 1 shows of the subject preserved, and the rest of the body continued in the same construction, seen from the side/i,
  );
  for (const { id, question } of side.review.questions) {
    assert.doesNotMatch(question, /Image 2|Full Body authority/, id);
  }
  assert.equal(side.targetRule.managedView, "side");
  assert.equal(side.targetRule.sourceArtifactSelection, "unchanged");

  // The two-input facts this test carried while v5 was live, kept against the
  // RETIRED constant: the side candidates already on disk (fc1eed32 and its
  // siblings) were issued under v5 and must keep parsing to the wardrobe
  // authority and the supporting artifact they were issued with.
  const retiredV5 = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5;
  assert.equal(retiredV5.recipe.version, "5");
  assert.notEqual(retiredV5, side);
  assert.deepEqual(retiredV5.supportingSourceRules, [
    {
      role: "wardrobe-image",
      managedView: "body",
      purpose: "side-full-body-wardrobe-and-silhouette-authority",
      requireContentAddressedBytes: true,
      requireCurrentByteMatch: true,
    },
  ]);
  assert.deepEqual(retiredV5.artifacts.supportingInputs, [
    {
      role: "wardrobe-image",
      ordinal: 0,
      mediaKind: "image",
      cardinality: "one",
    },
  ]);
  assert.match(
    retiredV5.exactPrompt,
    /Preserve everything Image 2 shows of the body, seen from the side, without restyling/i,
  );

  // The portrait-only source rule this test carried while v6 was live, kept
  // against the RETIRED constant: a side candidate issued under v6 (run
  // a096479a and its siblings) was issued from a headshot or a front, binds
  // the same prompt and hash v7 binds, and must keep parsing to the rule it
  // was issued with.
  const retiredV6 = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retiredV6.recipe.version, "6");
  assert.notEqual(retiredV6, side);
  assert.equal(retiredV6.evidenceEpoch, "generation-receipt-v6:qwen-character-side-profile:2026-09-05");
  assert.equal(retiredV6.exactPrompt, side.exactPrompt);
  assert.equal(retiredV6.exactPromptSha256, side.exactPromptSha256);
  assert.deepEqual(retiredV6.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.equal(characterManagedReferenceSourceIsAllowed(retiredV6, "body"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(retiredV6), "Headshot or Front");
  assert.equal(retiredV6.supportingSourceRules, undefined);

  // The bucket-sized output this test carried while v7 was live, kept
  // against the RETIRED constant: a side candidate issued under v7 was
  // issued with no canvas (the official-full package sized it from Image 1's
  // bucket, and its evidence names no width or height), binds the same
  // prompt, hash, seed and TURN source rule v8 binds, and must keep parsing
  // to a definition that declares no canvas.
  const retiredV7 = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7;
  assert.equal(retiredV7.recipe.version, "7");
  assert.notEqual(retiredV7, side);
  assert.equal(retiredV7.evidenceEpoch, "generation-receipt-v7:qwen-character-side-profile:2026-09-05");
  assert.equal(retiredV7.exactPrompt, side.exactPrompt);
  assert.equal(retiredV7.exactPromptSha256, side.exactPromptSha256);
  assert.equal(retiredV7.seed, side.seed);
  assert.deepEqual(retiredV7.sourceRule, side.sourceRule);
  assert.deepEqual(retiredV7.review, side.review);
  assert.equal(retiredV7.canvas, undefined);
  assert.equal(retiredV7.supportingSourceRules, undefined);
});

test("the Headshot Candidate definition pins every audited Recipe fact", () => {
  const headshot = CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE;

  assert.deepEqual(
    {
      recipe: headshot.recipe,
      targetView: headshot.targetView,
      resourceType: headshot.resourceType,
      scope: headshot.scope,
      evidenceEpoch: headshot.evidenceEpoch,
      exactPrompt: headshot.exactPrompt,
      exactPromptSha256: headshot.exactPromptSha256,
      subjectPrompt: headshot.subjectPrompt,
      canvas: headshot.canvas,
      seed: headshot.seed,
      artifacts: headshot.artifacts,
      outputNamespace: headshot.outputNamespace,
    },
    {
      // v2 since 2026-09-05 (registry 12): the prompt names the subject and
      // what Image 1 shows, never a person, and the artist's description is
      // composed behind it at issue. v3 since the same day (registry 15): the
      // same words on the declared canvas, 1216x1632, instead of Image 1's
      // bucket. v1 and v2 are pinned below, in the retired catalog.
      recipe: { id: "character-headshot", version: "3" },
      targetView: "headshot",
      resourceType: "character-headshot",
      scope: "qwen-character-headshot",
      evidenceEpoch: "generation-receipt-v3:qwen-character-headshot:2026-09-05",
      exactPrompt:
        "Image 1 is the subject. Keep exactly its identity, face, head, construction, materials, surface, colors, light, and style. Show the same subject facing the camera in a front-facing head-and-shoulders portrait with the whole head visible and the face in sharp focus, on a plain even background of the same kind as Image 1's. Add nothing that Image 1 does not show.",
      exactPromptSha256:
        "85f69876a246b8cfa719135568694dee10edddffd0a69e0c63e2b16274a3f2fc",
      subjectPrompt: { lead: SUBJECT_PROMPT_LEAD },
      canvas: { width: 1216, height: 1632 },
      seed: 424242,
      artifacts: {
        input: {
          role: "source-image",
          ordinal: 0,
          mediaKind: "image",
          cardinality: "one",
        },
        output: {
          role: "generated-image",
          ordinal: 0,
          mediaKind: "image",
          cardinality: "one",
        },
      },
      outputNamespace: "character-library/headshot-candidates",
    },
  );
  assert.equal(sha256(headshot.exactPrompt), headshot.exactPromptSha256);
  // 363 under v2 and v3; v1's prompt was 206 characters.
  assert.equal(headshot.exactPrompt.length, 363);
});

test("the Headshot review contract pins six bounded candidate questions", () => {
  assert.equal(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.contractId, "character-headshot-human-review");
  assert.equal(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.version, 1);
  assert.deepEqual(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.responses, [
    "yes",
    "no",
    "unable",
  ]);
  // Registry 12 (2026-09-05) reworded three of the six for a subject that may
  // not be a person; the ids, the order and the other three are untouched, so
  // stored review answers keep their keys.
  assert.deepEqual(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.questions, [
    {
      id: "same-person",
      question: "Does the output depict the same subject as the selected Front Source Artifact?",
    },
    {
      id: "front-facing-head-and-shoulders",
      question: "Is the output genuinely front-facing and framed as a head-and-shoulders portrait?",
    },
    {
      id: "identity-bearing-traits-preserved",
      question: "Are the subject's identity-bearing traits preserved?",
    },
    {
      id: "full-head-and-shoulders-visible-and-usable",
      question: "Are the full head and shoulders visible and usable without crop, occlusion, or softness?",
    },
    {
      id: "detail-anatomy-and-photorealism-usable",
      question: "Are facial detail, construction, and finish usable for this managed reference?",
    },
    {
      id: "acceptable-for-managed-headshot-role",
      question: "Is the output acceptable for the managed Headshot reference role?",
    },
  ]);
  assert.deepEqual(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.deterministicRule,
    {
      pass: "all answers are yes",
      fail: "at least one answer is no",
      partial: "no answer is no and at least one answer is unable",
    },
  );
});

test("the historic Headshot Recipe still requires exact selected Front bytes", () => {
  const recipe = CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(recipe.sourceRule, {
    authority: "selected-source-artifact",
    selectedFromKind: "managed-view",
    allowedManagedViews: ["front"],
    requireContentAddressedBytes: true,
    requireCurrentByteMatch: true,
  });
  // Registry 14 widened the turns only: a selected Headshot or Full Body is
  // still refused here, and the refusal is worded from this label.
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "body"), false);
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "headshot"), false);
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "front"), true);
  assert.equal(characterManagedReferenceAllowedSourceLabel(recipe), "Front");
  assert.deepEqual(recipe.targetRule, {
    managedView: recipe.targetView,
    adoption: "explicit-reviewed-output-only",
    archivePreviousReference: true,
    sourceArtifactSelection: "unchanged",
  });
});

test("the ¾ Left Recipe is pinned and accepts only selected Headshot or Front authority", () => {
  const recipe = CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(
    {
      recipe: recipe.recipe,
      targetView: recipe.targetView,
      resourceType: recipe.resourceType,
      scope: recipe.scope,
      evidenceEpoch: recipe.evidenceEpoch,
      exactPrompt: recipe.exactPrompt,
      exactPromptSha256: recipe.exactPromptSha256,
      subjectPrompt: recipe.subjectPrompt,
      canvas: recipe.canvas,
      seed: recipe.seed,
      outputNamespace: recipe.outputNamespace,
    },
    {
      // v2 since 2026-09-05 (registry 12); v3 since the same day (registry
      // 15), the same words on the declared canvas; v1 and v2 are pinned in
      // the retired catalog.
      recipe: { id: "character-three-quarter-left", version: "3" },
      targetView: "3q-left",
      resourceType: "character-three-quarter-left",
      scope: "qwen-character-three-quarter-left",
      evidenceEpoch:
        "generation-receipt-v3:qwen-character-three-quarter-left:2026-09-05",
      exactPrompt:
        "Image 1 is the subject. Keep exactly its identity, face, head, construction, materials, surface, colors, light, and style. Show the same subject in a front-left three-quarter head-and-shoulders portrait, turned toward the left, with both eyes visible, the whole head visible, and the face in sharp focus, on a plain even background of the same kind as Image 1's. Add nothing that Image 1 does not show.",
      exactPromptSha256:
        "f980178e991b4820ddbbf96cb6d28dcfae515d34c834ad457f11f8dbf9eac18d",
      subjectPrompt: { lead: SUBJECT_PROMPT_LEAD },
      canvas: { width: 1216, height: 1632 },
      seed: 424242,
      outputNamespace: "character-library/three-quarter-left-candidates",
    },
  );
  assert.equal(sha256(recipe.exactPrompt), recipe.exactPromptSha256);
  assert.deepEqual(recipe.sourceRule.allowedManagedViews, ["headshot", "front"]);
  // Not a turn: registry 14 left the portrait rule alone, so a selected Full
  // Body is still refused here ("requires a selected Headshot or Front Source
  // Artifact") while Side and Back accept it.
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "body"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(recipe), "Headshot or Front");
  assert.deepEqual(recipe.targetRule, {
    managedView: "3q-left",
    adoption: "explicit-reviewed-output-only",
    archivePreviousReference: true,
    sourceArtifactSelection: "unchanged",
  });
});

test("the ¾ Right Recipe is independently pinned and accepts only selected Headshot or Front authority", () => {
  const recipe = CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(
    {
      recipe: recipe.recipe,
      targetView: recipe.targetView,
      resourceType: recipe.resourceType,
      scope: recipe.scope,
      evidenceEpoch: recipe.evidenceEpoch,
      exactPrompt: recipe.exactPrompt,
      exactPromptSha256: recipe.exactPromptSha256,
      subjectPrompt: recipe.subjectPrompt,
      canvas: recipe.canvas,
      seed: recipe.seed,
      outputNamespace: recipe.outputNamespace,
    },
    {
      // v2 since 2026-09-05 (registry 12); v3 since the same day (registry
      // 15), the same words on the declared canvas; v1 and v2 are pinned in
      // the retired catalog.
      recipe: { id: "character-three-quarter-right", version: "3" },
      targetView: "3q-right",
      resourceType: "character-three-quarter-right",
      scope: "qwen-character-three-quarter-right",
      evidenceEpoch:
        "generation-receipt-v3:qwen-character-three-quarter-right:2026-09-05",
      exactPrompt:
        "Image 1 is the subject. Keep exactly its identity, face, head, construction, materials, surface, colors, light, and style. Show the same subject in a front-right three-quarter head-and-shoulders portrait, turned toward the right, with both eyes visible, the whole head visible, and the face in sharp focus, on a plain even background of the same kind as Image 1's. Add nothing that Image 1 does not show.",
      exactPromptSha256:
        "fa1be4b9a8aa3eb1a65c9a38c5cc417d624e3ee44f0b8f87d750b885c59a4682",
      subjectPrompt: { lead: SUBJECT_PROMPT_LEAD },
      canvas: { width: 1216, height: 1632 },
      seed: 424242,
      outputNamespace: "character-library/three-quarter-right-candidates",
    },
  );
  assert.equal(sha256(recipe.exactPrompt), recipe.exactPromptSha256);
  assert.deepEqual(recipe.sourceRule.allowedManagedViews, ["headshot", "front"]);
  // Not a turn either: a selected Full Body stays refused for the ¾ Right.
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "body"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(recipe), "Headshot or Front");
  assert.deepEqual(recipe.targetRule, {
    managedView: "3q-right",
    adoption: "explicit-reviewed-output-only",
    archivePreviousReference: true,
    sourceArtifactSelection: "unchanged",
  });
});

test("the Full Body Recipe pins a complete head-to-feet managed role, and since registry 16 re-draws from its own adopted body; v6's headshot-only source and v5's words are retired with it", () => {
  const recipe = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(
    {
      recipe: recipe.recipe,
      targetView: recipe.targetView,
      resourceType: recipe.resourceType,
      scope: recipe.scope,
      evidenceEpoch: recipe.evidenceEpoch,
      exactPrompt: recipe.exactPrompt,
      exactPromptSha256: recipe.exactPromptSha256,
      subjectPrompt: recipe.subjectPrompt,
      canvas: recipe.canvas,
      seed: recipe.seed,
      outputNamespace: recipe.outputNamespace,
    },
    {
      // v5 since 2026-09-05 (registry 12). v4 described a person ("face, hair,
      // skin tone ... both complete feet ... sharp realistic detail") and from
      // an anime headshot of a being of light drew a blue-skinned man in jeans
      // and boots, twice: below the shoulders the image was silent and only the
      // words remained. v5 keeps what Image 1 shows, continues the body in the
      // same construction, and adds nothing the image does not show. v6 since
      // the same day (registry 15): v5's words on the declared canvas, because
      // at Image 1's bucket the face on a Full Body drawn from a 429 px
      // headshot measured 90 px. v7 since 2026-09-06 (registry 16): measured
      // on Bandwidth, her v6 from the headshot came back in a top and jeans
      // and cropped at the shins, because a headshot ends at the shoulders
      // and v5's words had dropped "both complete feet". v7 takes the
      // adopted Full Body as Image 1 when the record has one (the turns'
      // rule), asks for the whole subject inside the frame with nothing cut
      // off at any edge, and, when Image 1 already shows the whole subject,
      // for nothing to change but the rendering; never "feet" (a being of
      // light has a tail). v4, v5 and v6 are pinned in the retired catalog.
      recipe: { id: "character-full-body", version: "7" },
      targetView: "body",
      resourceType: "character-full-body",
      scope: "qwen-character-full-body",
      evidenceEpoch:
        "generation-receipt-v7:qwen-character-full-body:2026-09-06",
      exactPrompt:
        "Image 1 is the subject, and the only authority for what the subject is. Keep exactly the face, head, construction, materials, surface, colors, light, and style that Image 1 shows. Create a centered, front-facing, full-length portrait of the same subject from the top of the head to the lowest point of the body, the whole of the subject inside the frame with nothing cut off at any edge, in a neutral upright posture, at no more than 80 percent of the canvas height, with clearly visible plain background margin above and below, on a plain even background of the same kind as Image 1's. If Image 1 already shows the whole subject, keep its pose, proportions, and every visible part exactly as they are, and change nothing but the rendering. Continue every part of the body that Image 1 does not show in the same construction, materials, surface, and style as the parts it does show. Add nothing that Image 1 does not show; every part of the subject is made of what Image 1 shows it is made of. Do not crop, cut off, restyle, or recolor anything from Image 1.",
      exactPromptSha256:
        "0f4542146d768b5b3577278af70e1c34623b901cc23ba911b0f8f26d2c7cb5ad",
      subjectPrompt: { lead: SUBJECT_PROMPT_LEAD },
      canvas: { width: 1216, height: 1632 },
      seed: 424242,
      outputNamespace: "character-library/full-body-candidates",
    },
  );
  assert.equal(sha256(recipe.exactPrompt), recipe.exactPromptSha256);
  // The words v7 added, and the words it must never say: the whole subject
  // inside the frame, a whole Image 1 kept as it is, and no "feet", no
  // wardrobe, no person (the recipes speak of a SUBJECT since registry 12).
  assert.match(recipe.exactPrompt, /the whole of the subject inside the frame with nothing cut off at any edge/);
  assert.match(recipe.exactPrompt, /If Image 1 already shows the whole subject, keep its pose, proportions, and every visible part exactly as they are, and change nothing but the rendering/);
  assert.match(recipe.exactPrompt, /Continue every part of the body that Image 1 does not show in the same construction, materials, surface, and style as the parts it does show/);
  assert.doesNotMatch(recipe.exactPrompt, /\bfeet\b|wardrobe|\bperson\b|Image 2/i);
  // The TURN source rule (registry 16, the same object the turns read): the
  // adopted Full Body first, then the headshot and the front. The Full Body
  // was the turns' source only from registry 14 to 15; now it re-draws from
  // itself too, and the label the refusal is worded with names the Full Body.
  assert.deepEqual(recipe.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  for (const view of ["body", "headshot", "front"]) {
    assert.equal(characterManagedReferenceSourceIsAllowed(recipe, view), true, view);
  }
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "back"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(recipe), "Full Body or Headshot or Front");
  assert.deepEqual(recipe.sourceRule, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule);
  assert.equal(recipe.supportingSourceRules, undefined);
  assert.equal(recipe.artifacts.supportingInputs, undefined);
  assert.deepEqual(Object.keys(recipe.artifacts), ["input", "output"]);
  assert.equal(recipe.review.questions.length, 7);
  // The wardrobe question still names the selected Source (Image 1) as the one
  // authority for what is preserved; v5 reworded it so a subject with no
  // clothing is asked about its construction rather than its footwear.
  assert.match(
    recipe.review.questions.find(({ id }) => id === "canonical-wardrobe-preserved")
      ?.question ?? "",
    /everything Image 1 shows of the subject preserved, and the rest of the body continued in the same construction/i,
  );
  assert.deepEqual(recipe.targetRule, {
    managedView: "body",
    adoption: "explicit-reviewed-output-only",
    archivePreviousReference: true,
    sourceArtifactSelection: "unchanged",
  });

  // The headshot-only source rule and v5's words this test carried while v6
  // was live, kept against the RETIRED constant: a Full Body candidate issued
  // under v6 (Bandwidth's, the evening of 2026-09-05) was issued from a
  // headshot or a front on the declared canvas, binds v5's prompt and hash,
  // and must keep parsing to the rule it was issued with. Its questions are
  // the ones v7 asks.
  const retiredV6 = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retiredV6.recipe.version, "6");
  assert.notEqual(retiredV6, recipe);
  assert.equal(retiredV6.evidenceEpoch, "generation-receipt-v6:qwen-character-full-body:2026-09-05");
  assert.equal(retiredV6.exactPrompt, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.exactPrompt);
  assert.equal(retiredV6.exactPromptSha256, "bf9d341c685d9a840017927c9dbca7e4fa7e105677bcef5879ba239c88b032b7");
  assert.equal(sha256(retiredV6.exactPrompt), retiredV6.exactPromptSha256);
  assert.notEqual(retiredV6.exactPromptSha256, recipe.exactPromptSha256);
  assert.equal(retiredV6.seed, recipe.seed);
  assert.deepEqual(retiredV6.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.equal(characterManagedReferenceSourceIsAllowed(retiredV6, "body"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(retiredV6), "Headshot or Front");
  assert.equal(retiredV6.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS);
  assert.deepEqual(retiredV6.review, recipe.review);
  assert.equal(retiredV6.supportingSourceRules, undefined);
});

test("Full Body bootstrap no longer self-blocks and preserves the retired Back-dependent Recipe", () => {
  const current = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(current.recipe, { id: "character-full-body", version: "7" });
  assert.equal(current.supportingSourceRules, undefined);

  const retired = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-full-body",
    version: "2",
  });
  assert.equal(retired.supportingSourceRules[0].managedView, "back");
  assert.notEqual(retired, current);
});

test("the Back Recipe turns the selected identity alone on the declared canvas, and the adopted Full Body may be that identity; v8's bucket-sized output, v7's portrait-only source and v6's Full Body wardrobe authority are retired with it", () => {
  const recipe = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  assert.deepEqual(
    {
      recipe: recipe.recipe,
      targetView: recipe.targetView,
      resourceType: recipe.resourceType,
      scope: recipe.scope,
      evidenceEpoch: recipe.evidenceEpoch,
      exactPromptSha256: recipe.exactPromptSha256,
      subjectPrompt: recipe.subjectPrompt,
      canvas: recipe.canvas,
      seed: recipe.seed,
      outputNamespace: recipe.outputNamespace,
    },
    {
      // v7 since 2026-09-05 (registry 13): one input, the selected identity,
      // and the words; v6 (registry 12, the last two-input Back) and v5 are
      // pinned in the retired catalog. Measured three times (runs fc1eed32,
      // 575a060e, 1f02f608): with the front-facing Full Body as Image 2 the
      // Back did not turn at all, because Image 2 was a pose to copy. v8
      // since the same day (registry 14): the same prompt, hash, seed and
      // questions, and the adopted Full Body allowed as the one input, so the
      // whole figure is the picture that turns; v7 is pinned in the retired
      // catalog with its portrait-only rule. v9 since the same day (registry
      // 15): v8 byte for byte, on the declared canvas, 1216x1632, instead of
      // Image 1's bucket; v8 is pinned in the retired catalog with no canvas.
      recipe: { id: "character-back", version: "9" },
      targetView: "back",
      resourceType: "character-back",
      scope: "qwen-character-back",
      evidenceEpoch: "generation-receipt-v9:qwen-character-back:2026-09-05",
      exactPromptSha256:
        "b4d89c8d112837d024836479c2f43af6f34f536194aae4dcde87ba99825785ab",
      subjectPrompt: { lead: SUBJECT_PROMPT_LEAD },
      canvas: { width: 1216, height: 1632 },
      seed: 424242,
      outputNamespace: "character-library/back-candidates",
    },
  );
  assert.equal(sha256(recipe.exactPrompt), recipe.exactPromptSha256);
  /*
   * The v5 framing properties, each moved to v6's subject-neutral phrase
   * (2026-09-05): zoomed-out and straight-on; the 80 percent height bound;
   * explicit margin above and below (v5 said "above the highest hair and below
   * the lowest footwear", which assumes hair and shoes); nothing outside the
   * frame; every part enumerated as facing away (v5 counted heels and toes);
   * the face and front not visible. "True square" stays excluded. v7
   * (registry 13) keeps every one of those and replaces the two Image 2
   * properties (Image 2 named as the body authority; Image 2 preserved without
   * restyling) with their single-input form: the subject is turned all the
   * way around from Image 1, the body is continued in the same construction,
   * and the prompt never names a second image. v8 (registry 14) binds those
   * words byte for byte; only the source rule moved. v9 (registry 15) binds
   * them again; only the canvas was added.
   */
  assert.match(recipe.exactPrompt, /zoomed-out, straight-on rear-view full-length portrait/i);
  assert.match(recipe.exactPrompt, /no more than 80 percent of the canvas height/i);
  assert.match(recipe.exactPrompt, /clearly visible plain background margin above and below/i);
  assert.match(recipe.exactPrompt, /Do not crop, cut off, or place any part of the subject outside the frame/i);
  assert.doesNotMatch(recipe.exactPrompt, /true square/i);
  assert.match(recipe.exactPrompt, /every part faces away, the back of the head, the shoulders, the back, the arms, and the whole lower body down to its lowest point/i);
  assert.match(recipe.exactPrompt, /the face and the front of the body are not visible/i);
  assert.match(recipe.exactPrompt, /Image 1 is the subject, facing the camera, and the only authority for what the subject is/i);
  assert.match(recipe.exactPrompt, /turned all the way around, its back squarely toward the camera/i);
  assert.match(
    recipe.exactPrompt,
    /Continue every part of the body that Image 1 does not show in the same construction, materials, surface, and style as the parts it does show/i,
  );
  assert.match(recipe.exactPrompt, /Add nothing that Image 1 does not show/i);
  assert.doesNotMatch(recipe.exactPrompt, /Image 2/);
  // The TURN source rule (registry 14), the Side's own: the adopted Full Body
  // first, then the headshot and the front. The helper the store and the
  // candidate server refuse through says yes to all three, and the refusal's
  // label names the Full Body.
  assert.deepEqual(recipe.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  for (const view of ["body", "headshot", "front"]) {
    assert.equal(characterManagedReferenceSourceIsAllowed(recipe, view), true, view);
  }
  assert.equal(characterManagedReferenceSourceIsAllowed(recipe, "back"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(recipe), "Full Body or Headshot or Front");
  assert.deepEqual(recipe.sourceRule, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule);
  // Single input (registry 13, kept by 14), the Full Body v5 shape: no supporting rule,
  // no supporting artifact, and the artifact keys pinned so an empty list
  // cannot pass for an absent one.
  assert.equal(recipe.supportingSourceRules, undefined);
  assert.equal(recipe.artifacts.supportingInputs, undefined);
  assert.deepEqual(Object.keys(recipe.artifacts), ["input", "output"]);
  assert.equal(recipe.review.questions.length, 7);
  assert.equal(
    recipe.review.questions.some(({ id }) => id === "canonical-footwear-preserved"),
    false,
  );
  // v7 reworded two questions off the Full Body: `same-person` no longer
  // names the managed Full Body authority, and the wardrobe question asks
  // about Image 1 and the continued body. The other five are v6's, verbatim.
  assert.equal(
    recipe.review.questions.find(({ id }) => id === "same-person")?.question,
    "Does the output depict the same subject as the selected Source Artifact?",
  );
  assert.match(
    recipe.review.questions.find(({ id }) => id === "canonical-wardrobe-preserved")
      ?.question ?? "",
    /everything Image 1 shows of the subject preserved, and the rest of the body continued in the same construction, seen from behind/i,
  );
  for (const { id, question } of recipe.review.questions) {
    assert.doesNotMatch(question, /Image 2|Full Body authority/, id);
  }
  assert.deepEqual(
    recipe.review.questions
      .filter(({ id }) => id !== "same-person" && id !== "canonical-wardrobe-preserved"),
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6.review.questions
      .filter(({ id }) => id !== "same-person" && id !== "canonical-wardrobe-preserved"),
  );
  // v8 asked v7's seven questions verbatim, and v9 asks them again.
  assert.deepEqual(recipe.review.questions, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7.review.questions);
  assert.deepEqual(recipe.review.questions, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8.review.questions);
  assert.deepEqual(recipe.targetRule, {
    managedView: "back",
    adoption: "explicit-reviewed-output-only",
    archivePreviousReference: true,
    sourceArtifactSelection: "unchanged",
  });

  // The two-input facts this test carried while v6 was live, kept against the
  // RETIRED constant: a back candidate issued under v6 must keep parsing to
  // the wardrobe authority, the supporting artifact and the Image 2 words it
  // was issued with.
  const retiredV6 = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retiredV6.recipe.version, "6");
  assert.notEqual(retiredV6, recipe);
  assert.match(retiredV6.exactPrompt, /Image 2 shows the same subject full length, facing the camera; it is the authority for the body's shape, proportions, surface, and everything below the head/i);
  assert.match(retiredV6.exactPrompt, /Preserve everything Image 2 shows of the body, seen from behind, without restyling/i);
  assert.deepEqual(retiredV6.supportingSourceRules, [
    {
      role: "wardrobe-image",
      managedView: "body",
      purpose: "full-body-wardrobe-footwear-and-silhouette-authority",
      requireContentAddressedBytes: true,
      requireCurrentByteMatch: true,
    },
  ]);
  assert.deepEqual(retiredV6.artifacts.supportingInputs, [
    {
      role: "wardrobe-image",
      ordinal: 0,
      mediaKind: "image",
      cardinality: "one",
    },
  ]);
  assert.equal(
    retiredV6.review.questions.find(({ id }) => id === "same-person")?.question,
    "Does the output depict the same subject as the selected Source Artifact and managed Full Body authority?",
  );

  // The portrait-only source rule this test carried while v7 was live, kept
  // against the RETIRED constant: a back candidate issued under v7 was issued
  // from a headshot or a front, binds the same prompt and hash v8 and v9
  // bind, and must keep parsing to the rule it was issued with.
  const retiredV7 = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7;
  assert.equal(retiredV7.recipe.version, "7");
  assert.notEqual(retiredV7, recipe);
  assert.equal(retiredV7.evidenceEpoch, "generation-receipt-v7:qwen-character-back:2026-09-05");
  assert.equal(retiredV7.exactPrompt, recipe.exactPrompt);
  assert.equal(retiredV7.exactPromptSha256, recipe.exactPromptSha256);
  assert.deepEqual(retiredV7.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.equal(characterManagedReferenceSourceIsAllowed(retiredV7, "body"), false);
  assert.equal(characterManagedReferenceAllowedSourceLabel(retiredV7), "Headshot or Front");
  assert.equal(retiredV7.supportingSourceRules, undefined);

  // The bucket-sized output this test carried while v8 was live, kept
  // against the RETIRED constant: a back candidate issued under v8 was
  // issued with no canvas (the official-full package sized it from Image 1's
  // bucket, and its evidence names no width or height), binds the same
  // prompt, hash, seed and TURN source rule v9 binds, and must keep parsing
  // to a definition that declares no canvas.
  const retiredV8 = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8;
  assert.equal(retiredV8.recipe.version, "8");
  assert.notEqual(retiredV8, recipe);
  assert.equal(retiredV8.evidenceEpoch, "generation-receipt-v8:qwen-character-back:2026-09-05");
  assert.equal(retiredV8.exactPrompt, recipe.exactPrompt);
  assert.equal(retiredV8.exactPromptSha256, recipe.exactPromptSha256);
  assert.equal(retiredV8.seed, recipe.seed);
  assert.deepEqual(retiredV8.sourceRule, recipe.sourceRule);
  assert.deepEqual(retiredV8.review, recipe.review);
  assert.equal(retiredV8.canvas, undefined);
  assert.equal(retiredV8.supportingSourceRules, undefined);
});

test("identity-bearing fields and question ids are unique where uniqueness is required", () => {
  const unique = (values) => new Set(values).size === values.length;
  const recipes = CHARACTER_MANAGED_REFERENCE_RECIPES;

  assert.equal(unique(recipes.map(({ targetView }) => targetView)), true);
  assert.equal(unique(recipes.map(({ resourceType }) => resourceType)), true);
  assert.equal(unique(recipes.map(({ scope }) => scope)), true);
  assert.equal(unique(recipes.map(({ evidenceEpoch }) => evidenceEpoch)), true);
  assert.equal(unique(recipes.map(({ outputNamespace }) => outputNamespace)), true);
  assert.equal(unique(recipes.map(({ exactPromptSha256 }) => exactPromptSha256)), true);
  assert.equal(
    unique(recipes.map(({ recipe }) => `${recipe.id}@${recipe.version}`)),
    true,
  );
  for (const recipe of recipes) {
    assert.equal(
      unique(recipe.review.questions.map(({ id }) => id)),
      true,
      recipe.targetView,
    );
  }
});

test("the complete ordered registry has one pinned structural byte identity", () => {
  assert.equal(
    sha256(JSON.stringify(CHARACTER_MANAGED_REFERENCE_RECIPES)),
    // Moved 2026-09-06 with registry 16: the Full Body alone bumped to v7
    // with its epoch, took the TURN source rule (the adopted Full Body
    // allowed beside the headshot and the front, so a re-draw binds the body
    // as Image 1) and new words (the whole subject inside the frame, a whole
    // Image 1 kept as it is); the other five are unchanged, and the
    // registryVersion field on all six moved with them. Was
    // 7f9e51a9b5cd39dcd0a2cde48b3e9e85f47a35712b24e4fbf9b2a5bccbc75454 under
    // registry 15, moved 2026-09-05: all six live versions bumped
    // (Headshot 3, ¾ Left 3, ¾ Right 3, Full Body 6, Side 8, Back 9) with
    // their epochs and each gained `canvas` { width: 1216, height: 1632 },
    // THE canvas the views now render on through the project-keyframe fork
    // instead of Image 1's bucket; prompts, hashes, seeds, questions and
    // source rules unchanged. Was
    // 6b301384a44a382a378532a2b6e79feeae1df2406101cdac28180001db65660d under
    // registry 14 (Side v7 and Back v8 took the TURN source rule, the adopted
    // Full Body allowed beside the headshot and the front, with their version
    // and epoch, prompts unchanged, so two serialised definitions changed and
    // the registryVersion field on all six moved with them),
    // 48987e95d25deecdd1d6c6ff3091d00407dbad26e46fb4d72487bd3e2f345676 under
    // registry 13 (Side v6 and Back v7 dropped their supporting artifact and
    // wardrobe rule and took single-input prompts),
    // c5a6cf7c56f48efeb6a27074030cb077d10a34ab98bd15a9af54a6b142a20955 under
    // registry 12 (all six live versions bumped to subject-neutral prompts
    // and gained `subjectPrompt`; it moved twice more that evening, when the
    // Full Body v5 closing clause was settled and when Side v5 put the
    // enumerable profile geometry back after run fc1eed32),
    // 1b09ae4e57952b2a8027401922928e4ec68b78d53a0f5a28688d85a484e9dea1 under
    // registry 11 (Side v3, 2026-08-19, the profile-angle correction) and
    // cc1a2848f03a29c480f7add9613a0a039f8670fc207783fbd03fc83d9e6c87e3 when Side
    // was pinned at v2. This pin exists so a registry edit can never be silent —
    // update it deliberately with the version bump that caused it, never to make
    // a red test green.
    "1aa6c390bcbd4180fe953d108dc18208331485d5ca7a84de7463988e0d50df7e",
  );
});

test("registry 12 retired six definitions into the history catalog with their prompts and hashes unchanged", () => {
  // The registry-11 pins that the live tests above used to carry, kept alive
  // here against the retired exports: a candidate on disk issued under one of
  // these must parse to the same prompt and hash it was issued with, and a
  // retired version never composes a description (it has no `subjectPrompt`),
  // so its 3-key intent binds `exactPrompt` verbatim.
  const retired = [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V3, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, "3",
      "00b77a6afab1be71114e451a58ff72063332bdfa25fa504c692900c2f0c4bc0a",
      "generation-receipt-v3:qwen-character-side-profile:2026-08-19"],
    [CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V1, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, "1",
      "02989c62cf4a83d83a184db5a18c28a39664e3dcf7c17f1529732a386f1fab5a",
      "generation-receipt-v1:qwen-character-headshot:2026-07-15"],
    [CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V1, CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE, "1",
      "d0ca6e2b31900f090970e14cf3e06b05272514a538d8f213e204f9f285d2fcef",
      "generation-receipt-v1:qwen-character-three-quarter-left:2026-07-17"],
    [CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V1, CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE, "1",
      "ec15bec2694c1f65de04ab5c2ac177104b78de4fc4d04c61cf5f760df3effbd6",
      "generation-receipt-v1:qwen-character-three-quarter-right:2026-07-17"],
    [CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE, "4",
      "cf7cfee814e30d1064586f6289a6293ea073d0ad98438c7340cef56152260433",
      "generation-receipt-v4:qwen-character-full-body:2026-07-28"],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V5, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, "5",
      "d4b836ac0e2defb4cbb20042a868ab3109d0ae126c51d66a7251d33470f44c39",
      "generation-receipt-v5:qwen-character-back:2026-07-28"],
  ];
  for (const [definition, live, version, exactPromptSha256, evidenceEpoch] of retired) {
    const label = `${definition.recipe.id}@${version}`;
    assert.equal(definition.recipe.id, live.recipe.id, label);
    assert.equal(definition.recipe.version, version, label);
    assert.notEqual(definition.recipe.version, live.recipe.version, label);
    assert.equal(definition.targetView, live.targetView, label);
    assert.equal(definition.evidenceEpoch, evidenceEpoch, label);
    assert.equal(definition.exactPromptSha256, exactPromptSha256, label);
    assert.equal(sha256(definition.exactPrompt), exactPromptSha256, label);
    assert.equal(definition.subjectPrompt, undefined, label);
    assert.equal(
      composeCharacterManagedReferencePrompt(definition, "a being of light"),
      definition.exactPrompt,
      label,
    );
    // Same question ids in the same order: the review contract kept its shape.
    assert.deepEqual(
      definition.review.questions.map(({ id }) => id),
      live.review.questions.map(({ id }) => id),
      label,
    );
    assert.equal(
      assertCharacterManagedReferenceRecipeIdentity(definition.recipe),
      definition,
      label,
    );
    assert.notEqual(characterManagedReferenceRecipeForTarget(definition.targetView), definition, label);
    assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(definition), false, label);
  }
  // Retired versions never share a prompt hash with the live registry.
  const liveHashes = new Set(CHARACTER_MANAGED_REFERENCE_RECIPES.map(({ exactPromptSha256 }) => exactPromptSha256));
  for (const [definition] of retired) {
    assert.equal(liveHashes.has(definition.exactPromptSha256), false, definition.recipe.id);
  }
});

test("registry 13 retired the two-input Side v5 and Back v6 into the history catalog with their inputs, prompts and hashes unchanged", () => {
  // The registry-12 pins the Side and Back tests above used to carry, kept
  // alive here against the retired exports. Unlike the registry-11 retirees
  // these two COMPOSE: they were issued with `subjectPrompt`, so a candidate on
  // disk under them recomposes to its exact prompt plus the lead plus the
  // artist's words, exactly as the live definitions do. What they keep that
  // the live ones lost is the second input: the wardrobe rule on the managed
  // Full Body and the `wardrobe-image` supporting artifact, which stored
  // evidence still names.
  const retired = [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, "5",
      "42946d9b0d4ddcebaaaedc9a804508468ee8e2c742cee6df1bd9b4964f193008",
      "generation-receipt-v5:qwen-character-side-profile:2026-09-05",
      "side-full-body-wardrobe-and-silhouette-authority"],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, "6",
      "08a98910c421cef02ee535ec54a229e5e6443f0e02b7d5466ad7cabfa82ebdfa",
      "generation-receipt-v6:qwen-character-back:2026-09-05",
      "full-body-wardrobe-footwear-and-silhouette-authority"],
  ];
  for (const [definition, live, version, exactPromptSha256, evidenceEpoch, purpose] of retired) {
    const label = `${definition.recipe.id}@${version}`;
    assert.equal(definition.recipe.id, live.recipe.id, label);
    assert.equal(definition.recipe.version, version, label);
    assert.notEqual(definition.recipe.version, live.recipe.version, label);
    assert.equal(definition.targetView, live.targetView, label);
    assert.equal(definition.evidenceEpoch, evidenceEpoch, label);
    assert.notEqual(definition.evidenceEpoch, live.evidenceEpoch, label);
    assert.equal(definition.exactPromptSha256, exactPromptSha256, label);
    assert.equal(sha256(definition.exactPrompt), exactPromptSha256, label);
    assert.notEqual(definition.exactPromptSha256, live.exactPromptSha256, label);
    assert.deepEqual(definition.subjectPrompt, { lead: SUBJECT_PROMPT_LEAD }, label);
    assert.equal(
      composeCharacterManagedReferencePrompt(definition, "a being of light"),
      `${definition.exactPrompt} ${SUBJECT_PROMPT_LEAD}a being of light`,
      label,
    );
    // The second input, intact: one wardrobe rule on the managed Full Body and
    // one `wardrobe-image` supporting artifact.
    assert.deepEqual(definition.supportingSourceRules, [
      {
        role: "wardrobe-image",
        managedView: "body",
        purpose,
        requireContentAddressedBytes: true,
        requireCurrentByteMatch: true,
      },
    ], label);
    assert.deepEqual(definition.artifacts.supportingInputs, [
      { role: "wardrobe-image", ordinal: 0, mediaKind: "image", cardinality: "one" },
    ], label);
    assert.match(definition.exactPrompt, /Image 2/, label);
    // Same question ids in the same order: the review contract kept its shape.
    assert.deepEqual(
      definition.review.questions.map(({ id }) => id),
      live.review.questions.map(({ id }) => id),
      label,
    );
    assert.equal(
      assertCharacterManagedReferenceRecipeIdentity(definition.recipe),
      definition,
      label,
    );
    assert.notEqual(characterManagedReferenceRecipeForTarget(definition.targetView), definition, label);
    assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(definition), false, label);
  }
});

test("registry 14 retired the portrait-sourced Side v6 and Back v7 into the history catalog with their prompts and hashes unchanged", () => {
  // The registry-13 pins the Side and Back tests above used to carry, kept
  // alive here against the retired exports. These two are the first retirees
  // whose PROMPT did not move: v7 and v8 bind the same words and the same
  // hash, and what the retired ones keep is the portrait-only source rule a
  // candidate on disk under them was issued with (headshot or front, never
  // the Full Body). A record under v6 or v7 must parse to that rule and to
  // its own epoch, and must never be what a new Run resolves to.
  const retired = [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, "6",
      "f1808aee5a7457016bafe615842cc030c530778ac72b4feac90d4ab9b9de1c71",
      "generation-receipt-v6:qwen-character-side-profile:2026-09-05"],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, "7",
      "b4d89c8d112837d024836479c2f43af6f34f536194aae4dcde87ba99825785ab",
      "generation-receipt-v7:qwen-character-back:2026-09-05"],
  ];
  for (const [definition, live, version, exactPromptSha256, evidenceEpoch] of retired) {
    const label = `${definition.recipe.id}@${version}`;
    assert.equal(definition.recipe.id, live.recipe.id, label);
    assert.equal(definition.recipe.version, version, label);
    assert.notEqual(definition.recipe.version, live.recipe.version, label);
    assert.equal(definition.targetView, live.targetView, label);
    assert.equal(definition.evidenceEpoch, evidenceEpoch, label);
    assert.notEqual(definition.evidenceEpoch, live.evidenceEpoch, label);
    assert.equal(definition.exactPromptSha256, exactPromptSha256, label);
    assert.equal(sha256(definition.exactPrompt), exactPromptSha256, label);
    // The words did not move with the version: same prompt, same hash.
    assert.equal(definition.exactPrompt, live.exactPrompt, label);
    assert.equal(definition.exactPromptSha256, live.exactPromptSha256, label);
    assert.deepEqual(definition.subjectPrompt, { lead: SUBJECT_PROMPT_LEAD }, label);
    assert.equal(
      composeCharacterManagedReferencePrompt(definition, "a being of light"),
      `${definition.exactPrompt} ${SUBJECT_PROMPT_LEAD}a being of light`,
      label,
    );
    // Single input on both sides of the retirement.
    assert.equal(definition.supportingSourceRules, undefined, label);
    assert.equal(definition.artifacts.supportingInputs, undefined, label);
    assert.deepEqual(Object.keys(definition.artifacts), ["input", "output"], label);
    // The one fact that moved: the retired rule refuses the Full Body the live
    // one accepts.
    assert.deepEqual(definition.sourceRule.allowedManagedViews, ["headshot", "front"], label);
    assert.deepEqual(live.sourceRule.allowedManagedViews, ["body", "headshot", "front"], label);
    assert.equal(characterManagedReferenceSourceIsAllowed(definition, "body"), false, label);
    assert.equal(characterManagedReferenceSourceIsAllowed(live, "body"), true, label);
    assert.equal(characterManagedReferenceAllowedSourceLabel(definition), "Headshot or Front", label);
    // Same questions, verbatim: the review contract did not move at all.
    assert.deepEqual(definition.review, live.review, label);
    assert.equal(
      assertCharacterManagedReferenceRecipeIdentity(definition.recipe),
      definition,
      label,
    );
    assert.notEqual(characterManagedReferenceRecipeForTarget(definition.targetView), definition, label);
    assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(definition), false, label);
  }
});

test("registry 15 retired the bucket-sized Headshot v2, ¾ Left v2, ¾ Right v2, Full Body v5, Side v7 and Back v8 into the history catalog with their prompts, hashes and source rules unchanged", () => {
  // The registry-14 pins the six live tests above used to carry, kept alive
  // here against the retired exports. Registry 15 moved no words and no
  // rule: what every live version gained is THE canvas (1216x1632), which
  // the contract binds as `width` and `height` and the project-keyframe fork
  // renders at; what the retired ones keep is its absence, because a
  // candidate on disk under them was sized by Image 1's bucket and its
  // evidence names no width or height. A record under one of these must
  // parse to the same prompt, hash, seed, source rule and questions its live
  // successor binds, with no canvas, and must never be what a new Run
  // resolves to. The successor is registry 15's, which for the Full Body is
  // v6: registry 16 retired it in turn (v7 moved the words and the source
  // rule), so the Full Body row compares against the catalogued v6 and the
  // live-Recipe assertion below names v7 for that row alone.
  const retired = [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, "7", "8",
      "f1808aee5a7457016bafe615842cc030c530778ac72b4feac90d4ab9b9de1c71",
      "generation-receipt-v7:qwen-character-side-profile:2026-09-05"],
    [CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, "2", "3",
      "85f69876a246b8cfa719135568694dee10edddffd0a69e0c63e2b16274a3f2fc",
      "generation-receipt-v2:qwen-character-headshot:2026-09-05"],
    [CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V2, CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE, "2", "3",
      "f980178e991b4820ddbbf96cb6d28dcfae515d34c834ad457f11f8dbf9eac18d",
      "generation-receipt-v2:qwen-character-three-quarter-left:2026-09-05"],
    [CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V2, CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE, "2", "3",
      "fa1be4b9a8aa3eb1a65c9a38c5cc417d624e3ee44f0b8f87d750b885c59a4682",
      "generation-receipt-v2:qwen-character-three-quarter-right:2026-09-05"],
    [CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6, "5", "6",
      "bf9d341c685d9a840017927c9dbca7e4fa7e105677bcef5879ba239c88b032b7",
      "generation-receipt-v5:qwen-character-full-body:2026-09-05"],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, "8", "9",
      "b4d89c8d112837d024836479c2f43af6f34f536194aae4dcde87ba99825785ab",
      "generation-receipt-v8:qwen-character-back:2026-09-05"],
  ];
  assert.equal(retired.length, CHARACTER_MANAGED_REFERENCE_RECIPES.length);
  for (const [definition, live, version, liveVersion, exactPromptSha256, evidenceEpoch] of retired) {
    const label = `${definition.recipe.id}@${version}`;
    // Registry 15's successor is the live Recipe for five of the six; the
    // Full Body's successor v6 was retired by registry 16 and the live Full
    // Body is v7. Pinned so the row cannot quietly compare against a stale
    // definition for any other target.
    if (definition === CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5) {
      assert.equal(live, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6, label);
      assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(live), false, label);
      assert.equal(characterManagedReferenceRecipeForTarget(definition.targetView), CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE, label);
      assert.equal(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.recipe.version, "7", label);
    } else {
      assert.equal(characterManagedReferenceRecipeForTarget(definition.targetView), live, label);
      assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(live), true, label);
    }
    assert.equal(definition.recipe.id, live.recipe.id, label);
    assert.equal(definition.recipe.version, version, label);
    assert.equal(live.recipe.version, liveVersion, label);
    assert.equal(definition.targetView, live.targetView, label);
    assert.equal(definition.evidenceEpoch, evidenceEpoch, label);
    assert.notEqual(definition.evidenceEpoch, live.evidenceEpoch, label);
    assert.equal(definition.exactPromptSha256, exactPromptSha256, label);
    assert.equal(sha256(definition.exactPrompt), exactPromptSha256, label);
    // The words did not move with the version: same prompt, same hash, same
    // seed, and the same composition of the artist's description behind it.
    assert.equal(definition.exactPrompt, live.exactPrompt, label);
    assert.equal(definition.exactPromptSha256, live.exactPromptSha256, label);
    assert.equal(definition.seed, live.seed, label);
    assert.deepEqual(definition.subjectPrompt, { lead: SUBJECT_PROMPT_LEAD }, label);
    assert.equal(
      composeCharacterManagedReferencePrompt(definition, "a being of light"),
      `${definition.exactPrompt} ${SUBJECT_PROMPT_LEAD}a being of light`,
      label,
    );
    // Neither the source rule nor the inputs moved: single input on both
    // sides of the retirement, the same allowed sources, the same label.
    assert.deepEqual(definition.sourceRule, live.sourceRule, label);
    assert.deepEqual(definition.artifacts, live.artifacts, label);
    assert.equal(definition.supportingSourceRules, undefined, label);
    assert.equal(live.supportingSourceRules, undefined, label);
    assert.equal(
      characterManagedReferenceAllowedSourceLabel(definition),
      characterManagedReferenceAllowedSourceLabel(live),
      label,
    );
    // The one fact that moved: the retired version declares no canvas, so a
    // record under it parses with no width or height, and the live one
    // declares THE canvas.
    assert.equal(definition.canvas, undefined, label);
    assert.equal(live.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS, label);
    assert.deepEqual(live.canvas, { width: 1216, height: 1632 }, label);
    // Same questions, verbatim: the review contract did not move at all.
    assert.deepEqual(definition.review, live.review, label);
    assert.equal(
      assertCharacterManagedReferenceRecipeIdentity(definition.recipe),
      definition,
      label,
    );
    assert.equal(characterManagedReferenceRecipeForIdentity(live.recipe), live, label);
    assert.notEqual(characterManagedReferenceRecipeForTarget(definition.targetView), definition, label);
    assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(definition), false, label);
  }
});

test("registry 16 retired the headshot-sourced Full Body v6 into the history catalog with its prompt, hash, source rule and canvas unchanged", () => {
  // The registry-15 pins the Full Body test above used to carry, kept alive
  // here against the retired export. Registry 16 moved the Full Body alone:
  // v7 takes the TURN source rule (the adopted Full Body first, so a re-draw
  // inherits wardrobe, pose and feet) and new words (the whole subject
  // inside the frame; a whole Image 1 kept as it is); what v6 keeps is the
  // headshot-or-front rule and v5's words a candidate on disk under it
  // (Bandwidth's, the evening of 2026-09-05) was issued with, on the declared
  // canvas, with the questions v7 still asks. A record under v6 must parse to
  // exactly that and must never be what a new Run resolves to.
  const definition = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  const live = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const label = "character-full-body@6";
  assert.equal(definition.recipe.id, live.recipe.id, label);
  assert.equal(definition.recipe.version, "6", label);
  assert.equal(live.recipe.version, "7", label);
  assert.equal(definition.targetView, live.targetView, label);
  assert.equal(definition.evidenceEpoch, "generation-receipt-v6:qwen-character-full-body:2026-09-05", label);
  assert.equal(live.evidenceEpoch, "generation-receipt-v7:qwen-character-full-body:2026-09-06", label);
  assert.notEqual(definition.evidenceEpoch, live.evidenceEpoch, label);
  // The words v6 binds are v5's, byte for byte; v7's are new.
  assert.equal(definition.exactPromptSha256, "bf9d341c685d9a840017927c9dbca7e4fa7e105677bcef5879ba239c88b032b7", label);
  assert.equal(sha256(definition.exactPrompt), definition.exactPromptSha256, label);
  assert.equal(definition.exactPrompt, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.exactPrompt, label);
  assert.notEqual(definition.exactPrompt, live.exactPrompt, label);
  assert.notEqual(definition.exactPromptSha256, live.exactPromptSha256, label);
  assert.equal(live.exactPromptSha256, "0f4542146d768b5b3577278af70e1c34623b901cc23ba911b0f8f26d2c7cb5ad", label);
  assert.equal(definition.seed, live.seed, label);
  assert.deepEqual(definition.subjectPrompt, { lead: SUBJECT_PROMPT_LEAD }, label);
  assert.equal(
    composeCharacterManagedReferencePrompt(definition, "a being of light"),
    `${definition.exactPrompt} ${SUBJECT_PROMPT_LEAD}a being of light`,
    label,
  );
  // The one rule that moved: the retired version refuses the Full Body the
  // live one re-draws from; the retired rule is v5's, the live rule is the
  // turns'.
  assert.deepEqual(definition.sourceRule, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.sourceRule, label);
  assert.deepEqual(definition.sourceRule.allowedManagedViews, ["headshot", "front"], label);
  assert.deepEqual(live.sourceRule.allowedManagedViews, ["body", "headshot", "front"], label);
  assert.equal(characterManagedReferenceSourceIsAllowed(definition, "body"), false, label);
  assert.equal(characterManagedReferenceSourceIsAllowed(live, "body"), true, label);
  assert.equal(characterManagedReferenceAllowedSourceLabel(definition), "Headshot or Front", label);
  assert.equal(characterManagedReferenceAllowedSourceLabel(live), "Full Body or Headshot or Front", label);
  // Single input on both sides; the canvas, declared by registry 15, stays on
  // both sides too, by identity.
  assert.equal(definition.supportingSourceRules, undefined, label);
  assert.equal(live.supportingSourceRules, undefined, label);
  assert.deepEqual(definition.artifacts, live.artifacts, label);
  assert.deepEqual(Object.keys(definition.artifacts), ["input", "output"], label);
  assert.equal(definition.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS, label);
  assert.equal(live.canvas, CHARACTER_MANAGED_REFERENCE_CANVAS, label);
  assert.deepEqual(definition.canvas, { width: 1216, height: 1632 }, label);
  // Same questions, verbatim: the review contract did not move at all.
  assert.deepEqual(definition.review, live.review, label);
  assert.deepEqual(definition.review, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.review, label);
  assert.deepEqual(definition.targetRule, live.targetRule, label);
  assert.equal(assertCharacterManagedReferenceRecipeIdentity(definition.recipe), definition, label);
  assert.equal(characterManagedReferenceRecipeForIdentity(live.recipe), live, label);
  assert.notEqual(characterManagedReferenceRecipeForTarget(definition.targetView), definition, label);
  assert.equal(characterManagedReferenceRecipeForTarget(definition.targetView), live, label);
  assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(definition), false, label);
  assert.equal(CHARACTER_MANAGED_REFERENCE_RECIPES.includes(live), true, label);
});

test("lookup helpers are exact and fail closed for unknown targets or identities", () => {
  assert.equal(isCharacterManagedReferenceTargetView("side"), true);
  assert.equal(isCharacterManagedReferenceTargetView("headshot"), true);
  assert.equal(isCharacterManagedReferenceTargetView("3q-left"), true);
  assert.equal(isCharacterManagedReferenceTargetView("3q-right"), true);
  assert.equal(isCharacterManagedReferenceTargetView("body"), true);
  assert.equal(isCharacterManagedReferenceTargetView("back"), true);
  for (const value of ["front", "Side", "", null, 1]) {
    assert.equal(isCharacterManagedReferenceTargetView(value), false);
    assert.equal(characterManagedReferenceRecipeForTarget(value), null);
    assert.throws(
      () => assertCharacterManagedReferenceRecipeForTarget(value),
      /exactly side, headshot, 3q-left, 3q-right, body, or back/i,
    );
  }

  assert.equal(
    characterManagedReferenceRecipeForTarget("side"),
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  );
  assert.equal(
    assertCharacterManagedReferenceRecipeForTarget("headshot"),
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  );
  assert.equal(
    assertCharacterManagedReferenceRecipeForTarget("3q-left"),
    CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  );
  assert.equal(
    assertCharacterManagedReferenceRecipeForTarget("3q-right"),
    CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  );
  assert.equal(
    assertCharacterManagedReferenceRecipeForTarget("body"),
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  );
  assert.equal(
    assertCharacterManagedReferenceRecipeForTarget("back"),
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  );
  const retiredBack = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "1",
  });
  assert.equal(retiredBack.targetView, "back");
  assert.equal(retiredBack.supportingSourceRules[0].managedView, "body");
  assert.notEqual(retiredBack, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  const retiredBackV2 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "2",
  });
  assert.equal(retiredBackV2.supportingSourceRules[0].managedView, "back");
  assert.equal(retiredBackV2.supportingSourceRules.length, 1);
  assert.notEqual(retiredBackV2, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  const retiredBackV3 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "3",
  });
  assert.equal(retiredBackV3.supportingSourceRules.length, 2);
  assert.notEqual(retiredBackV3, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  // Back v6 (registry 12, the last two-input Back) retired on 2026-09-05 when
  // registry 13's v7 took Image 2 away; it stays parseable with its wardrobe
  // rule and is not what a new Run resolves to.
  const retiredBackV6 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "6",
  });
  assert.equal(retiredBackV6.targetView, "back");
  assert.equal(retiredBackV6.supportingSourceRules[0].managedView, "body");
  assert.notEqual(retiredBackV6, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  // Back v7 (registry 13, the first single-input Back) retired the same day
  // when registry 14's v8 let the adopted Full Body be the source; it stays
  // parseable with its portrait-only rule and is not what a new Run resolves
  // to. This assertion used to read `assert.equal(...v7...,
  // CHARACTER_BACK_MANAGED_REFERENCE_RECIPE)`, true only while v7 was live.
  const retiredBackV7 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "7",
  });
  assert.equal(retiredBackV7, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7);
  assert.equal(retiredBackV7.targetView, "back");
  assert.equal(retiredBackV7.supportingSourceRules, undefined);
  assert.deepEqual(retiredBackV7.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.notEqual(retiredBackV7, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  // Back v8 (registry 14, the first Back sourced from the adopted Full Body)
  // retired the same day when registry 15's v9 declared the canvas; it stays
  // parseable with no canvas, so a record under it binds no width or height,
  // and is not what a new Run resolves to. This assertion used to read
  // `assert.equal(...v8..., CHARACTER_BACK_MANAGED_REFERENCE_RECIPE)`, true
  // only while v8 was live.
  const retiredBackV8 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "8",
  });
  assert.equal(retiredBackV8, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8);
  assert.equal(retiredBackV8.targetView, "back");
  assert.equal(retiredBackV8.canvas, undefined);
  assert.deepEqual(retiredBackV8.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.notEqual(retiredBackV8, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  assert.equal(
    assertCharacterManagedReferenceRecipeIdentity({ id: "character-back", version: "9" }),
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  );
  assert.deepEqual(CHARACTER_BACK_MANAGED_REFERENCE_RECIPE.canvas, { width: 1216, height: 1632 });
  assert.equal(CHARACTER_BACK_MANAGED_REFERENCE_RECIPE.supportingSourceRules, undefined);
  assert.equal(
    characterManagedReferenceRecipeForTarget("back"),
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  );
  // Headshot v1 was RETIRED on 2026-09-05 by registry 12, and v2 the same day
  // by registry 15, which declared the canvas; v3 is what a new Run resolves
  // to, and v1 and v2 stay parseable for the headshots already on disk. The
  // v2 assertion used to read `assert.equal(...v2...,
  // CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE)`, true only while v2 was live.
  const retiredHeadshot = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-headshot",
    version: "1",
  });
  assert.equal(retiredHeadshot.targetView, "headshot");
  assert.notEqual(retiredHeadshot, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);
  const retiredHeadshotV2 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-headshot",
    version: "2",
  });
  assert.equal(retiredHeadshotV2, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2);
  assert.equal(retiredHeadshotV2.targetView, "headshot");
  assert.equal(retiredHeadshotV2.canvas, undefined);
  assert.notEqual(retiredHeadshotV2, CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);
  assert.equal(
    characterManagedReferenceRecipeForIdentity({ id: "character-headshot", version: "3" }),
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  );
  // Full Body v6 (registry 15, the canvas on v5's words) retired on
  // 2026-09-06 when registry 16's v7 took the turns' source rule and new
  // words; it stays parseable with its headshot-or-front rule and its canvas,
  // and is not what a new Run resolves to. This assertion used to hold only
  // implicitly, through `assertCharacterManagedReferenceRecipeForTarget("body")`
  // above, while v6 was live.
  const retiredFullBodyV6 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-full-body",
    version: "6",
  });
  assert.equal(retiredFullBodyV6, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6);
  assert.equal(retiredFullBodyV6.targetView, "body");
  assert.equal(retiredFullBodyV6.supportingSourceRules, undefined);
  assert.deepEqual(retiredFullBodyV6.canvas, { width: 1216, height: 1632 });
  assert.deepEqual(retiredFullBodyV6.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.notEqual(retiredFullBodyV6, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE);
  assert.equal(
    assertCharacterManagedReferenceRecipeIdentity({ id: "character-full-body", version: "7" }),
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  );
  assert.deepEqual(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  // Side v2 was RETIRED on 2026-08-19, when v3 corrected the profile angle: v2
  // reliably produced a three-quarter view with the head turned back to camera.
  // It must stay PARSEABLE — the side candidate already on disk was issued under
  // it — while no longer being what a new Run resolves to. This assertion used to
  // read `assert.equal(...v2..., CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE)`, which
  // was only true while v2 was the active version; it now mirrors the retired
  // Back versions above. On 2026-09-05 v3 joined it, when registry 12's v4 made
  // the prompt subject-neutral; the v3 assertion moved the same way.
  const retiredSide = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "2",
  });
  assert.equal(retiredSide.targetView, "side");
  assert.equal(retiredSide.supportingSourceRules[0].managedView, "body");
  assert.notEqual(retiredSide, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  const retiredSideV3 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "3",
  });
  assert.equal(retiredSideV3.targetView, "side");
  assert.equal(retiredSideV3.supportingSourceRules[0].managedView, "body");
  assert.notEqual(retiredSideV3, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  // Side v4 (2026-09-05, the first registry-12 wording) retired the same evening:
  // measured on run fc1eed32 it turned only the head, so v5 put the enumerable
  // profile geometry back. v4 stays parseable and is not the live definition.
  const retiredSideV4 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "4",
  });
  assert.equal(retiredSideV4.targetView, "side");
  assert.deepEqual(retiredSideV4.subjectPrompt, { lead: "The subject, in the artist's words: " });
  assert.notEqual(retiredSideV4, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  // Side v5 (the last two-input Side) retired the same day when registry 13's
  // v6 took Image 2 away. This assertion used to read `assert.equal(...v5...,
  // CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE)`, true only while v5 was live; it
  // now mirrors the retired versions above. v6 followed it into the catalog
  // under registry 14, v7 under registry 15, and v8 is what resolves.
  const retiredSideV5 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "5",
  });
  assert.equal(retiredSideV5.targetView, "side");
  assert.equal(retiredSideV5.supportingSourceRules[0].managedView, "body");
  assert.notEqual(retiredSideV5, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  // Side v6 (registry 13, the first single-input Side) retired the same day
  // when registry 14's v7 let the adopted Full Body be the source; it stays
  // parseable with its portrait-only rule and is not what a new Run resolves
  // to. This assertion used to read `assert.equal(...v6...,
  // CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE)`, true only while v6 was live.
  const retiredSideV6 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "6",
  });
  assert.equal(retiredSideV6, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6);
  assert.equal(retiredSideV6.targetView, "side");
  assert.equal(retiredSideV6.supportingSourceRules, undefined);
  assert.deepEqual(retiredSideV6.sourceRule.allowedManagedViews, ["headshot", "front"]);
  assert.notEqual(retiredSideV6, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  // Side v7 (registry 14, the first Side sourced from the adopted Full Body)
  // retired the same day when registry 15's v8 declared the canvas; it stays
  // parseable with no canvas, so a record under it binds no width or height,
  // and is not what a new Run resolves to. This assertion used to read
  // `assert.equal(...v7..., CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE)`, true
  // only while v7 was live.
  const retiredSideV7 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-side-profile",
    version: "7",
  });
  assert.equal(retiredSideV7, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7);
  assert.equal(retiredSideV7.targetView, "side");
  assert.equal(retiredSideV7.canvas, undefined);
  assert.deepEqual(retiredSideV7.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.notEqual(retiredSideV7, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  assert.equal(
    assertCharacterManagedReferenceRecipeIdentity({ id: "character-side-profile", version: "8" }),
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  );
  assert.deepEqual(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.canvas, { width: 1216, height: 1632 });
  assert.equal(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.supportingSourceRules, undefined);
  // `character-headshot@2` left this list on 2026-09-05: it is the live version
  // now, so the never-issued probe moved one up. `character-side-profile@6`
  // left it the same day for the same reason (registry 13), and Back gained a
  // probe of its own at @8; registry 14 moved both one up again, to @8 and @9;
  // registry 15 moved all three, to headshot @4, side @9 and back @10;
  // registry 16 moved the Full Body alone, so its never-issued probe is @8.
  for (const identity of [
    { id: "character-headshot@1", version: "" },
    { id: "character-headshot", version: "4" },
    { id: "character-side-profile", version: "1" },
    { id: "character-side-profile", version: "9" },
    { id: "character-side-profile", version: 1 },
    { id: "character-full-body", version: "8" },
    { id: "character-back", version: "10" },
  ]) {
    assert.equal(characterManagedReferenceRecipeForIdentity(identity), null);
    assert.throws(
      () => assertCharacterManagedReferenceRecipeIdentity(identity),
      /id and version are unsupported/i,
    );
  }
});

test("the registry stays client-safe and has no execution or mutation authority", () => {
  const source = readFileSync(
    new URL("../lib/projects/character-managed-reference-recipe.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /from\s+["'](?:node:|server-only)/);
  assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|node:fs/);
  assert.doesNotMatch(source, /prepareEngine|compileWorkflow|queuePrompt|adoptCharacter/);
});
