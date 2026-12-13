import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  CHARACTER_MANAGED_REFERENCE_MAX_SEED,
  CharacterManagedReferenceCandidateContractError,
  isCharacterManagedReferenceSeed,
  parseCharacterManagedReferenceCandidateIssueRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  characterManagedReferenceCandidateSha256,
  createCharacterManagedReferenceCandidate,
  parseStoredCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

/*
 * THE SEED LANE (2026-09-05). Every view Recipe pins one seed so a Run is
 * reproducible, and the workbench refused a retry over unchanged inputs
 * because the same seed returns the same bytes. The owner, on a Side that
 * turned only the head: "there is no way to reject this and try again".
 * Now an issue may ask for ANOTHER seed: drawn once, recorded on the
 * candidate, hashed into it, bound as the Run's seed, so the variant replays
 * exactly. Only a composing Recipe (registry 12+) takes one; a retired
 * version binds its fixed seed. Every rule below was broken on purpose and
 * watched fail.
 */
test("an issue request is empty, another, or one exact seed; nothing else, and never a prompt", () => {
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest(""), {});
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest("{}"), {});
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest('{"seed":"another"}'), { seed: "another" });
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest('{"seed":424242}'), { seed: 424242 });
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest(`{"seed":${CHARACTER_MANAGED_REFERENCE_MAX_SEED}}`), { seed: CHARACTER_MANAGED_REFERENCE_MAX_SEED });
  for (const body of ['{"prompt":"rewrite"}', '{"seed":"random"}', '{"seed":-1}', '{"seed":1.5}', `{"seed":${CHARACTER_MANAGED_REFERENCE_MAX_SEED + 1}}`, '{"seed":"another","prompt":"x"}', "[]", "null", "{"]) {
    assert.throws(() => parseCharacterManagedReferenceCandidateIssueRequest(body, "Character Side"), CharacterManagedReferenceCandidateContractError, body);
  }
  assert.equal(isCharacterManagedReferenceSeed(0), true);
  assert.equal(isCharacterManagedReferenceSeed(CHARACTER_MANAGED_REFERENCE_MAX_SEED), true);
  assert.equal(isCharacterManagedReferenceSeed(CHARACTER_MANAGED_REFERENCE_MAX_SEED + 1), false);
  assert.equal(isCharacterManagedReferenceSeed("424242"), false);
});

/*
 * The package a candidate records is the Recipe's, resolved by the adapter:
 * since registry 15 (2026-09-05) a live view declares a canvas and runs on the
 * project-keyframe fork, while a retired version (no canvas) still records
 * official-full. Until then this fixture spelled official-full out by hand for
 * every recipe, and a live candidate was refused as "outside the fixed
 * Recipe" before the seed rule was ever reached. Derived, never copied; the
 * two package-id pins below keep the derivation honest.
 */
function packageEvidence(recipe) {
  const pkg = qwenImageEdit2511ManagedReferencePackage(recipe);
  return {
    artifactId: pkg.packageId,
    revisionId: pkg.packageRevision,
    rawSourceSha256: pkg.rawSourceSha256,
    sourceGraphSha256: pkg.sourceGraphSha256,
    modelManifestSha256: pkg.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  };
}
function input(recipe, overrides = {}) {
  const sha = "a".repeat(64);
  return {
    id: "00000000-0000-4000-8000-000000000021",
    issuedAt: "2026-09-05T03:30:00.000Z",
    characterId: "zero",
    characterRevision: "2026-09-05T03:00:00.000Z",
    subjectDescription: "A being of light with a tail of cyan ribbons, no feet.",
    sourceArtifact: {
      ref: { filename: "body.png", subfolder: "character-library/zero", type: "output" },
      artifactId: `sha256:${sha}`,
      artifactSha256: sha,
      byteLength: 123,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "body" },
      selectedAt: "2026-09-05T02:56:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidence(recipe),
    ...overrides,
  };
}

test("a variant seed is recorded on the candidate, hashed into it, and round-trips; the Recipe's seed is the default", () => {
  const recipe = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const fixed = createCharacterManagedReferenceCandidate(recipe, input(recipe));
  assert.equal(fixed.intent.seed, recipe.seed);
  assert.equal(fixed.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, "a live view (registry 15, a declared canvas) records the project-keyframe fork");
  const another = createCharacterManagedReferenceCandidate(recipe, input(recipe, { id: "00000000-0000-4000-8000-000000000022", seed: 777 }));
  assert.equal(another.intent.seed, 777);
  assert.equal(another.intent.exactPrompt, fixed.intent.exactPrompt, "the seed changes nothing else");
  assert.notEqual(another.intentSha256, fixed.intentSha256, "the intent digest carries the seed");
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidate(recipe, structuredClone(another)), another);
  const tampered = structuredClone(another); tampered.intent.seed = 778;
  assert.equal(parseStoredCharacterManagedReferenceCandidate(recipe, tampered), null, "a seed changed after issue breaks the digests");
  const bad = structuredClone(another); bad.intent.seed = "777";
  assert.equal(parseStoredCharacterManagedReferenceCandidate(recipe, bad), null);
});

test("a retired Recipe binds its fixed seed and refuses a variant, at issue and at parse", () => {
  const retired = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4;
  const fromHeadshot = (recipe, overrides = {}) => input(recipe, { sourceArtifact: { ...input(recipe).sourceArtifact, selectedFrom: { kind: "managed-view", view: "headshot" } }, ...overrides });
  assert.throws(() => createCharacterManagedReferenceCandidate(retired, fromHeadshot(retired, { seed: 777 })), /seed variant is malformed or outside the fixed Recipe/);
  const live = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.throws(() => createCharacterManagedReferenceCandidate(live, fromHeadshot(live, { seed: -5 })), /seed variant is malformed/);
  assert.throws(() => createCharacterManagedReferenceCandidate(live, fromHeadshot(live, { seed: 1.5 })), /seed variant is malformed/);
  /*
   * At parse: a record under the retired version rewritten CONSISTENTLY with a
   * variant seed (its digests recomputed) is still refused, because v4 binds
   * its fixed seed and nothing issued under it ever carried another.
   */
  const old = createCharacterManagedReferenceCandidate(retired, fromHeadshot(retired));
  assert.equal(old.intent.seed, retired.seed);
  assert.equal(old.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID, "a retired version (no canvas) still records official-full");
  const variant = structuredClone(old);
  variant.intent = { ...variant.intent, seed: 777 };
  variant.intentSha256 = stableJsonSha256(variant.intent);
  const { candidateSha256: _drop, ...material } = variant;
  variant.candidateSha256 = characterManagedReferenceCandidateSha256(material);
  assert.equal(parseStoredCharacterManagedReferenceCandidate(retired, variant), null, "a retired version's candidate with a self-consistent variant seed is refused");
});

test("the contract binds the candidate's seed, the workbench asks for another over unchanged inputs, and the evidence says which it was (source)", () => {
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const contract = strip(readFileSync(new URL("../lib/projects/character-managed-reference-workflow-package-contract.ts", import.meta.url), "utf8"));
  assert.match(contract, /\{ slotId: "seed", value: source\.candidate\.intent\.seed \}/, "the seed slot carries the candidate's seed");
  assert.match(contract, /bindings\.get\("seed"\) !== source\.candidate\.intent\.seed/, "and is compared against it");
  assert.doesNotMatch(contract, /bindings\.get\("seed"\) !== definition\.seed/, "never against the Recipe's alone");
  const workbench = strip(readFileSync(new URL("../components/cast/character-side-profile-workbench.tsx", import.meta.url), "utf8"));
  assert.match(workbench, /forceNew && next\.state !== "stale"\s*\?\s*\{ seed: "another" \}\s*:\s*characterManagedReferenceFirstIssueRequest\(definition, character\)/, "Discard over unchanged inputs asks for another seed; over changed inputs the first-issue rule decides (a turn from the body draws its seed, everything else keeps the Recipe's)");
  // Since 2026-09-28 the request passes through `withWords`, which returns it untouched unless the artist edited the
  // words on a klein lane; tests/character-managed-reference-words-ui.test.mjs holds the bodies byte for byte.
  assert.match(workbench, /adapter\.issueCandidate\(\s*character\.id,\s*withWords\(characterManagedReferenceFirstIssueRequest\(definition, character\)\),\s*\)/, "the first issue asks the same rule");
  assert.match(workbench, /another recorded seed/);
  assert.match(workbench, /seed !== recipeSeed \? "another, recorded" : "recipe"/, "the evidence panel says which seed it was");
  const server = strip(readFileSync(new URL("../lib/projects/character-managed-reference-candidate-server.ts", import.meta.url), "utf8"));
  assert.match(server, /request\.seed === "another"\s*\? dependencies\.issueSeed\(\)/, "another is drawn once, at issue");
  const route = strip(readFileSync(new URL("../lib/projects/character-managed-reference-candidate-route-server.ts", import.meta.url), "utf8"));
  assert.match(route, /parseCharacterManagedReferenceCandidateIssueRequest\(/, "the route parses the request");
  assert.match(route, /dependencies\.issue\(id, issueRequest\)/, "and hands it to the service");
});
