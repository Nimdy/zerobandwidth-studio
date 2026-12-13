import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";

import { characterManagedReferencePackage } from "@/lib/comfy/character-managed-reference-package";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  CharacterManagedReferenceCandidateContractError,
  characterManagedReferenceAcceptanceProof,
  parseCharacterManagedReferenceCandidateIssueRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceCandidateSha256,
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  parseStoredCharacterManagedReferenceCandidate,
  parseStoredCharacterManagedReferenceCandidateJson,
  registeredCharacterManagedReferenceCandidateJsonIsValid,
} from "@/lib/projects/character-managed-reference-candidate-record";
import * as R from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH,
  characterManagedReferenceWordsAdvisories,
  characterManagedReferenceWordsEditable,
  characterManagedReferenceWordsEvidence,
  characterManagedReferenceWordsProblem,
} from "@/lib/projects/character-managed-reference-words";

/*
 * THE ARTIST'S WORDS ON A MANAGED VIEW (2026-09-28): the lane rule, the
 * evidence shape, and every guard's break. The owner's klein Back drew a human
 * body with legs because the Recipe's words asked for "the whole lower body
 * ... in a neutral upright posture"; he asked to see the default words and
 * change them before regenerating. The words live on the candidate.
 */
const BACK = R.CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE;
const QWEN_BACK = R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const BODY_SHA = "d".repeat(64);

/** The fixed words a test binds: leading and trailing spaces and an interior newline, so any trim shows. */
const EDITED = "  Image 1 is the subject. Turn the subject to show its back.\nKeep the whole figure down to its lowest point exactly as Image 1 shows it.  ";

function packageEvidence(definition) {
  const expected = characterManagedReferencePackage(definition);
  return {
    artifactId: expected.packageId,
    revisionId: expected.packageRevision,
    rawSourceSha256: expected.rawSourceSha256,
    sourceGraphSha256: expected.sourceGraphSha256,
    modelManifestSha256: expected.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  };
}

function input(definition = BACK, overrides = {}) {
  return {
    id: randomUUID(),
    issuedAt: "2026-09-28T12:00:00.000Z",
    characterId: "words-wisp",
    characterRevision: "2026-09-28T11:59:00.000Z",
    subjectDescription: null,
    seed: 1_234_567,
    sourceArtifact: {
      ref: { filename: "upload-body-1790000000001.png", subfolder: "character-library/words-wisp", type: "output" },
      artifactId: `sha256:${BODY_SHA}`,
      artifactSha256: BODY_SHA,
      byteLength: 4_321,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "body" },
      selectedAt: "2026-09-18T10:00:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidence(definition),
    ...overrides,
  };
}

/** Re-seal a hand-edited record so its own digests agree: only the rule under test can refuse it. */
function resealed(candidate, mutate) {
  const copy = structuredClone(candidate);
  mutate(copy);
  copy.intent.exactPromptSha256 = sha256(copy.intent.exactPrompt);
  copy.intentSha256 = stableJsonSha256(copy.intent);
  const { candidateSha256: _drop, ...material } = copy;
  copy.candidateSha256 = characterManagedReferenceCandidateSha256(material);
  return copy;
}

const ALL = [
  ...R.CHARACTER_MANAGED_REFERENCE_RECIPES,
  ...R.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES,
  R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
  R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  R.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V1,
];

test("only the klein set takes the artist's words; every Qwen definition, live or retired, keeps the Recipe's", () => {
  for (const definition of R.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES) {
    assert.equal(characterManagedReferenceWordsEditable(definition), true, definition.recipe.id);
  }
  for (const definition of ALL.filter((entry) => !R.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES.includes(entry))) {
    assert.equal(characterManagedReferenceWordsEditable(definition), false, `${definition.recipe.id}@${definition.recipe.version}`);
  }
});

test("the cap holds every klein default with the longest description, and refuses only what cannot be bound", () => {
  for (const definition of R.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES) {
    const longest = R.composeCharacterManagedReferencePrompt(definition, "x".repeat(R.CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH));
    assert.ok(longest.length <= CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH, `${definition.recipe.id}: ${longest.length}`);
    assert.equal(characterManagedReferenceWordsProblem(longest), null);
  }
  assert.equal(characterManagedReferenceWordsProblem("x".repeat(CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH)), null);
  assert.match(characterManagedReferenceWordsProblem("x".repeat(CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH + 1)), /limit is 8,000/);
  assert.match(characterManagedReferenceWordsProblem(""), /cannot be empty/);
  assert.match(characterManagedReferenceWordsProblem(" \n\t "), /cannot be empty/);
  assert.match(characterManagedReferenceWordsProblem("a lone \ud800 surrogate"), /broken character/);
  assert.match(characterManagedReferenceWordsProblem(42), /must be text/);
  // What the artist says is his: a negation, a name, an emoji, a quote.
  for (const words of ["no legs, no feet", "Bandwidth, seen from behind", "a wisp 🌀 of light", "\"exactly\" as shown"]) {
    assert.equal(characterManagedReferenceWordsProblem(words), null, words);
  }
});

test("the advisory reads only what the edit added, and never blocks", () => {
  const recipeDefault = BACK.exactPrompt;
  assert.deepEqual(characterManagedReferenceWordsAdvisories(recipeDefault, recipeDefault), [], "the default itself raises nothing, its own 'Do not crop' included");
  // The fix proposed to the owner: no "lower body", no "upright posture", "the whole figure down to its lowest point".
  const humanFix = recipeDefault
    .replace("the back, the arms, and the whole lower body down to its lowest point", "and the whole figure down to its lowest point")
    .replace(", in a neutral upright posture.", ".");
  assert.doesNotMatch(humanFix, /lower body|upright posture/, "the fixture edit applies");
  assert.deepEqual(characterManagedReferenceWordsAdvisories(recipeDefault, humanFix), [], "'the whole figure' is not 'a figure'");
  const notes = characterManagedReferenceWordsAdvisories(recipeDefault, `${recipeDefault} No legs. Blue hair and a white dress. A reflection of her in a figure-shaped pool, like a figure.`);
  assert.deepEqual(notes.map((note) => note.id), ["appearance", "negation", "figure"]);
  assert.deepEqual([...notes[0].words].sort(), ["blue", "dress", "hair", "white"]);
  assert.deepEqual(notes[1].words, ["No legs"]);
  assert.deepEqual(notes[2].words, ["reflection", "a figure"]);
  assert.match(notes[0].note, /No description beats a wrong description/);
  assert.match(notes[1].note, /"no legs" can draw legs/);
});

test("a words lane's request carries the artist's bytes untouched; every other lane's parser and its sentence are unchanged", () => {
  const words = { words: true };
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest(JSON.stringify({ exactPrompt: EDITED }), "Character Back", words), { exactPrompt: EDITED });
  assert.deepEqual(
    parseCharacterManagedReferenceCandidateIssueRequest(JSON.stringify({ seed: "another", exactPrompt: EDITED }), "Character Back", words),
    { seed: "another", exactPrompt: EDITED },
  );
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest("{}", "Character Back", words), {});
  assert.deepEqual(parseCharacterManagedReferenceCandidateIssueRequest(JSON.stringify({ seed: 7 }), "Character Back", words), { seed: 7 });
  for (const [body, pattern] of [
    [{ exactPrompt: "   " }, /words were not accepted: The words cannot be empty/],
    [{ exactPrompt: "x".repeat(CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH + 1) }, /limit is 8,000/],
    [{ exactPrompt: 7 }, /must be text/],
    [{ prompt: EDITED }, /may carry only/],
    [{ exactPrompt: EDITED, seed: -1 }, /may carry only/],
  ]) {
    assert.throws(
      () => parseCharacterManagedReferenceCandidateIssueRequest(JSON.stringify(body), "Character Back", words),
      (error) => error instanceof CharacterManagedReferenceCandidateContractError && pattern.test(error.message),
      JSON.stringify(body).slice(0, 60),
    );
  }
  // The 5090's parser: no words, and its refusal in its own words.
  for (const options of [undefined, { words: false }]) {
    assert.throws(
      () => parseCharacterManagedReferenceCandidateIssueRequest(JSON.stringify({ exactPrompt: EDITED }), "Character Back", options),
      { message: 'The Character Back candidate request may carry only { seed: "another" } or { seed: <integer> }.' },
    );
  }
});

test("an edited klein candidate records its origin, its bytes verbatim and the default it replaced, and round-trips", () => {
  const candidate = createCharacterManagedReferenceCandidate(BACK, input(BACK, { exactPrompt: EDITED }));
  assert.equal(Object.keys(candidate).length, 15, "no new top-level key: the SQLite trigger's 15/16 stands");
  assert.equal(candidate.recipe.promptOrigin, "artist-edited");
  assert.equal(candidate.recipe.promptSubmission, "byte-exact-after-producer-acceptance");
  assert.deepEqual(Object.keys(candidate.intent).sort(), ["exactPrompt", "exactPromptSha256", "recipeDefaultPromptSha256", "seed", "subjectDescription"]);
  assert.equal(candidate.intent.exactPrompt, EDITED, "byte for byte: no trim, no append");
  assert.equal(candidate.intent.exactPromptSha256, sha256(EDITED));
  assert.equal(candidate.intent.recipeDefaultPromptSha256, BACK.exactPromptSha256, "the default it replaced, composed from no description");
  assert.equal(candidate.intentSha256, stableJsonSha256(candidate.intent));
  const stored = JSON.stringify(candidate);
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidateJson(BACK, stored), candidate);
  assert.equal(JSON.stringify(parseStoredCharacterManagedReferenceCandidateJson(BACK, stored)), stored);
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(stored), true);
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(BACK, {
    candidate,
    proof: characterManagedReferenceAcceptanceProof(candidate),
  });
  assert.equal(acceptance.exactPromptSha256, sha256(EDITED), "acceptance names the edited words by their hash");
  assert.equal("exactPrompt" in characterManagedReferenceAcceptanceProof(candidate), false, "and carries no words");
  assert.deepEqual(characterManagedReferenceWordsEvidence(candidate), {
    promptOrigin: "artist-edited",
    exactPromptSha256: sha256(EDITED),
    recipeDefaultPromptSha256: BACK.exactPromptSha256,
  });

  const described = createCharacterManagedReferenceCandidate(BACK, input(BACK, { exactPrompt: EDITED, subjectDescription: "  a wisp of   light " }));
  assert.equal(described.intent.subjectDescription, "a wisp of light");
  assert.equal(described.intent.recipeDefaultPromptSha256, sha256(R.composeCharacterManagedReferencePrompt(BACK, "a wisp of light")));
  assert.equal(described.intent.exactPrompt, EDITED, "the description is not appended to the artist's words");
});

test("words equal to the Recipe default are the Recipe's: the candidate is recipe-authored and identical to an unedited one", () => {
  const fixed = input(BACK, { id: randomUUID() });
  const plain = createCharacterManagedReferenceCandidate(BACK, fixed);
  const reset = createCharacterManagedReferenceCandidate(BACK, { ...fixed, exactPrompt: BACK.exactPrompt });
  assert.deepEqual(reset, plain);
  assert.equal(reset.recipe.promptOrigin, "recipe-authored-candidate");
  assert.equal(Object.hasOwn(reset.intent, "recipeDefaultPromptSha256"), false);
  const describedInput = { ...fixed, subjectDescription: "a wisp" };
  const describedDefault = R.composeCharacterManagedReferencePrompt(BACK, "a wisp");
  assert.deepEqual(
    createCharacterManagedReferenceCandidate(BACK, { ...describedInput, exactPrompt: describedDefault }),
    createCharacterManagedReferenceCandidate(BACK, describedInput),
    "the composed default, description and all, is the Recipe's too",
  );
  // One trailing space is an edit: the bytes are the artist's, never normalised.
  assert.equal(createCharacterManagedReferenceCandidate(BACK, { ...fixed, exactPrompt: `${BACK.exactPrompt} ` }).recipe.promptOrigin, "artist-edited");
});

test("a lane that does not take words refuses them at issue and at parse, however consistent the record", () => {
  assert.throws(
    () => createCharacterManagedReferenceCandidate(QWEN_BACK, input(QWEN_BACK, { exactPrompt: EDITED, sourceArtifact: { ...input().sourceArtifact } })),
    /does not take the artist's/,
  );
  assert.throws(() => createCharacterManagedReferenceCandidate(BACK, input(BACK, { exactPrompt: "  " })), /cannot be empty/);
  const qwen = createCharacterManagedReferenceCandidate(QWEN_BACK, input(QWEN_BACK));
  const relabelled = resealed(qwen, (copy) => {
    copy.recipe.promptOrigin = "artist-edited";
    copy.intent.exactPrompt = EDITED;
    copy.intent.recipeDefaultPromptSha256 = sha256(QWEN_BACK.exactPrompt);
  });
  assert.equal(parseStoredCharacterManagedReferenceCandidate(QWEN_BACK, relabelled), null, "a self-consistent edited record on the 5090's lane");
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(JSON.stringify(relabelled)), false);
});

test("an edited record is refused when its default hash is forged or missing, its words equal the default, or its words cannot be bound", () => {
  const edited = createCharacterManagedReferenceCandidate(BACK, input(BACK, { exactPrompt: EDITED }));
  const control = resealed(edited, () => {});
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidate(BACK, control), edited, "the reseal is sound: an untouched record parses");
  const refused = {
    "a forged default hash": (copy) => { copy.intent.recipeDefaultPromptSha256 = "f".repeat(64); },
    "the default hash of another description": (copy) => { copy.intent.recipeDefaultPromptSha256 = sha256(R.composeCharacterManagedReferencePrompt(BACK, "a man")); },
    "no default hash": (copy) => { delete copy.intent.recipeDefaultPromptSha256; },
    "words equal to the default, labelled edited": (copy) => { copy.intent.exactPrompt = BACK.exactPrompt; },
    "empty words": (copy) => { copy.intent.exactPrompt = " "; },
    "words over the cap": (copy) => { copy.intent.exactPrompt = "x".repeat(CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH + 1); },
    "an unnormalised description": (copy) => { copy.intent.subjectDescription = " a wisp"; },
    "a sixth intent key": (copy) => { copy.intent.note = "x"; },
    "the default hash on a recipe-authored record": (copy) => { copy.recipe.promptOrigin = "recipe-authored-candidate"; },
    "an unknown origin": (copy) => { copy.recipe.promptOrigin = "producer-typed"; },
  };
  for (const [name, mutate] of Object.entries(refused)) {
    assert.equal(parseStoredCharacterManagedReferenceCandidate(BACK, resealed(edited, mutate)), null, name);
  }
  // And the digests still bind the words: an edit after issue without a reseal.
  const tampered = structuredClone(edited);
  tampered.intent.exactPrompt = `${EDITED}x`;
  assert.equal(parseStoredCharacterManagedReferenceCandidate(BACK, tampered), null);
});

test("a recipe-authored record whose words are not the Recipe's compose is still refused on the klein lane", () => {
  const plain = createCharacterManagedReferenceCandidate(BACK, input(BACK));
  const rewritten = resealed(plain, (copy) => { copy.intent.exactPrompt = EDITED; });
  assert.equal(parseStoredCharacterManagedReferenceCandidate(BACK, rewritten), null, "words ride only under their own label, with the default beside them");
});

test("the issue route hands a klein lane the artist's bytes and refuses them on the 5090's lane in its old sentence", async () => {
  const { createCharacterManagedReferenceRouteHandlers } = await import("@/lib/projects/character-managed-reference-candidate-route-server");
  const context = { params: Promise.resolve({ id: "words-wisp" }) };
  const post = (body) => new Request("http://localhost/x", { method: "POST", body });
  for (const [definition, takesWords] of [[BACK, true], [QWEN_BACK, false], [R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE, false], [R.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE, true]]) {
    const issued = [];
    const handlers = createCharacterManagedReferenceRouteHandlers(definition, {
      project: async () => null,
      issue: async (characterId, request) => { issued.push(request); return { outcome: "issued" }; },
      accept: async () => { throw new Error("not reached"); },
    });
    const response = await handlers.ISSUE(post(JSON.stringify({ seed: "another", exactPrompt: EDITED })), context);
    if (takesWords) {
      assert.equal(response.status, 201, definition.recipe.id);
      assert.deepEqual(issued, [{ seed: "another", exactPrompt: EDITED }], "the bytes reach the service untouched");
    } else {
      assert.equal(response.status, 400, definition.recipe.id);
      assert.deepEqual(issued, [], "nothing is issued");
      assert.deepEqual(await response.json(), {
        error: `The ${R.characterManagedReferenceSubject(definition)} candidate request may carry only { seed: "another" } or { seed: <integer> }.`,
      });
    }
    // An unedited request is what it always was, on every lane.
    const plain = await handlers.ISSUE(post(JSON.stringify({ seed: "another" })), context);
    assert.equal(plain.status, 201);
    assert.deepEqual(issued.at(-1), { seed: "another" });
  }
});

test("the Image 1 shown before issue is the picture the server's resolver binds, on every character shape", async () => {
  const { characterManagedReferenceImageOnePreview, resolveCharacterManagedReferenceImageOne } = await import("@/lib/projects/character-source");
  const REF = (filename) => ({ filename, subfolder: "character-library/shape", type: "output" });
  const HEAD = REF("upload-headshot-1.png");
  const selected = (ref, view) => ({
    ref, artifactId: `sha256:${"a".repeat(64)}`, artifactSha256: "a".repeat(64), byteLength: 10,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view }, selectedAt: "2026-09-18T10:00:00.000Z",
  });
  const reviewed = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-1", runId: "run-1", candidateId: "cand-1", acceptanceId: "acc-1",
    outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 4321,
    humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-05T01:43:02.000Z",
  };
  const shapes = {
    "an uploaded Full Body beside a selected headshot": { sourceArtifact: selected(HEAD, "headshot"), views: { headshot: HEAD, body: REF("upload-body-2.png") } },
    "a reviewed Full Body": { sourceArtifact: selected(HEAD, "headshot"), views: { headshot: HEAD, body: REF("body_00001_.png") }, viewProvenance: { body: reviewed } },
    "a headshot only": { sourceArtifact: selected(HEAD, "headshot"), views: { headshot: HEAD } },
    "a full-body front selected": { sourceArtifact: selected(REF("upload-front-3.png"), "front"), views: { front: REF("upload-front-3.png") } },
  };
  const identify = async () => ({ sha256: "9".repeat(64), byteLength: 99 });
  for (const definition of [BACK, R.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE, R.CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE]) {
    for (const [name, character] of Object.entries(shapes)) {
      const server = await resolveCharacterManagedReferenceImageOne(definition, character, identify);
      const allowed = !!server && definition.sourceRule.allowedManagedViews.includes(server.selectedFrom.view);
      const preview = characterManagedReferenceImageOnePreview(definition, character);
      const label = `${definition.recipe.id}: ${name}`;
      if (!allowed) {
        assert.equal(preview, null, `${label}: nothing the Recipe may run from is shown`);
        continue;
      }
      assert.deepEqual(preview?.ref, server.ref, label);
      assert.equal(preview?.view, server.selectedFrom.view, label);
      assert.equal(preview?.provenance, server.provenance, label);
    }
  }
  // The trap the preview exists for: without the upload's bytes the sync resolver shows the headshot.
  const { characterManagedReferenceImageOne } = await import("@/lib/projects/character-source");
  const uploaded = shapes["an uploaded Full Body beside a selected headshot"];
  assert.equal(characterManagedReferenceImageOne(BACK, uploaded)?.selectedFrom.view, "headshot");
  assert.equal(characterManagedReferenceImageOnePreview(BACK, uploaded)?.view, "body");
});
