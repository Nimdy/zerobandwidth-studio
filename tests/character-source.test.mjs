import { test } from "node:test";
import assert from "node:assert/strict";
import {
  characterManagedReferenceSourceReady,
  characterReferenceVersionKey,
  characterBaselineReadiness,
  characterSourceCandidates,
  compareCharacterSourceSnapshot,
  fullBodyRenderRefusal,
  isRestorableCharacterReferenceVersion,
  resolveCharacterSource,
} from "@/lib/projects/character-source";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

const SHA = "a".repeat(64);
const ref = (filename, subfolder = "character-library/actor-1") => ({
  filename,
  subfolder,
  type: "output",
});

const character = (patch = {}) => ({
  id: "actor-1",
  name: "Actor",
  description: "",
  image: null,
  promptId: null,
  createdAt: "2026-07-13T00:00:00.000Z",
  updatedAt: "2026-07-13T00:00:00.000Z",
  ...patch,
});

const sourceArtifact = (patch = {}) => ({
  ref: ref("upload-front.png"),
  artifactId: `sha256:${SHA}`,
  artifactSha256: SHA,
  byteLength: 12,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-13T00:00:00.000Z",
  ...patch,
});

test("inventory never becomes Source Artifact authority implicitly", () => {
  const front = ref("upload-front.png");
  const result = resolveCharacterSource(
    character({ image: front, master: front, views: { front } }),
  );

  assert.equal(result.status, "unselected");
  assert.equal(result.ref, null);
  assert.match(result.reason, /Select and hash a Source Artifact/);
});

test("a confirmed headshot alone makes a character ready — the full-body is optional", () => {
  // The policy change, pinned. The Front Full-Body used to be required and fed
  // nothing: identity consumes one image, and the second upload reached no
  // render, receipt or adoption. Without this test the old rule can return by
  // accident, because every previous assertion happened to supply BOTH views
  // and so could not tell the two policies apart.
  const headshot = ref("upload-headshot.png");
  const headshotOnly = characterBaselineReadiness(character({
    views: { headshot },
    sourceArtifact: sourceArtifact({
      ref: headshot,
      selectedFrom: { kind: "managed-view", view: "headshot" },
    }),
  }));
  assert.equal(headshotOnly.identityConfirmed, true);
  assert.equal(headshotOnly.ready, true);
  // Still REPORTED as absent, so the UI can say so — it just does not gate.
  assert.equal(headshotOnly.inventoryReady, false);
  assert.deepEqual(headshotOnly.missing, ["body"]);
});

test("a full-body without a confirmed headshot is still not ready", () => {
  // The evidence half is untouched: generation conditions on the confirmed,
  // hash-bound identity image, so its absence is a real dependency and not a
  // policy gate that could be relaxed with it.
  const bodyOnly = characterBaselineReadiness(character({
    views: { body: ref("upload-body.png") },
  }));
  assert.equal(bodyOnly.identityConfirmed, false);
  assert.equal(bodyOnly.ready, false);
});

test("character setup requires a current front headshot and front full-body baseline", () => {
  const headshot = ref("upload-headshot.png");
  const body = ref("upload-body.png");

  const missing = characterBaselineReadiness(character());
  assert.equal(missing.ready, false);
  assert.deepEqual(missing.missing, ["headshot", "body"]);

  const awaitingConfirmation = characterBaselineReadiness(character({
    views: { headshot, body },
  }));
  // Present but unconfirmed: inventory is complete and readiness is still false,
  // because readiness is CONFIRMATION, not inventory.
  assert.equal(awaitingConfirmation.inventoryReady, true);
  assert.equal(awaitingConfirmation.identityConfirmed, false);
  assert.equal(awaitingConfirmation.ready, false);

  const ready = characterBaselineReadiness(character({
    views: { headshot, body },
    sourceArtifact: sourceArtifact({
      ref: headshot,
      selectedFrom: { kind: "managed-view", view: "headshot" },
    }),
  }));
  assert.equal(ready.inventoryReady, true);
  assert.equal(ready.identityConfirmed, true);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.missing, []);
});

test("replacing the selected headshot makes setup require confirmation again", () => {
  const oldHeadshot = ref("upload-old-headshot.png");
  const currentHeadshot = ref("upload-current-headshot.png");
  const readiness = characterBaselineReadiness(character({
    views: { headshot: currentHeadshot, body: ref("upload-body.png") },
    sourceArtifact: sourceArtifact({
      ref: oldHeadshot,
      selectedFrom: { kind: "managed-view", view: "headshot" },
    }),
  }));

  assert.equal(readiness.inventoryReady, true);
  assert.equal(readiness.identityConfirmed, false);
  assert.equal(readiness.ready, false);
});

test("the resolver returns an explicit content-addressed Source Artifact", () => {
  const source = sourceArtifact();
  const result = resolveCharacterSource(character({ sourceArtifact: source }));

  assert.equal(result.status, "selected");
  assert.deepEqual(result.ref, source.ref);
  assert.deepEqual(result.artifact, source);
  assert.equal(result.artifact.artifactId, `sha256:${SHA}`);
});

test("the resolver fails closed when a selected artifact record is inconsistent", () => {
  const invalid = [
    sourceArtifact({ artifactSha256: "short" }),
    sourceArtifact({ artifactId: `sha256:${"b".repeat(64)}` }),
    sourceArtifact({ byteLength: 0 }),
    sourceArtifact({ selectedFrom: { kind: "managed-view", view: "side" } }),
    sourceArtifact({ selectedAt: "" }),
    sourceArtifact({ ref: ref("../escape.png") }),
  ];

  for (const source of invalid) {
    const result = resolveCharacterSource(
      character({
        image: ref("fallback.png"),
        views: { front: ref("fallback.png") },
        sourceArtifact: source,
      }),
    );
    assert.equal(result.status, "invalid-selection");
    assert.equal(result.ref, null);
  }
});

test("source candidates expose provenance without promoting unsupported inventory", () => {
  const legacyFront = ref("old-front.png");
  const candidates = characterSourceCandidates(
    character({
      master: legacyFront,
      views: {
        front: legacyFront,
        headshot: ref("upload_headshot.png"),
        side: ref("upload-side.png"),
        body: ref("body.png"),
      },
    }),
  );

  /*
   * The adopted Full Body joined the candidates on 2026-09-05 (registry 14):
   * a being's Side and Back turned only the head from a headshot and lost his
   * construction, and the Full Body is the picture that has the look. The
   * side view stays out: it is never an identity source.
   */
  assert.deepEqual(candidates, [
    {
      view: "front",
      ref: legacyFront,
      provenance: "legacy-preserved",
    },
    {
      view: "headshot",
      ref: ref("upload_headshot.png"),
      provenance: "source-upload",
    },
    {
      view: "body",
      ref: ref("body.png"),
      provenance: "generated-derivative",
    },
  ]);

  const generated = characterSourceCandidates(
    character({ views: { front: ref("generated-front.png") } }),
  );
  assert.equal(generated[0].provenance, "generated-derivative");
});

test("reference version keys prefer durable ids and keep legacy handles stable", () => {
  const base = {
    view: "front",
    ref: ref("old front.png", "character-library/actor:1"),
    uploaded: true,
    at: "2026-07-13T00:00:00.000Z",
  };

  assert.equal(characterReferenceVersionKey({ ...base, id: "version-1" }), "version-1");
  const legacy = characterReferenceVersionKey(base);
  assert.equal(legacy, characterReferenceVersionKey({ ...base, uploaded: false }));
  assert.match(legacy, /^legacy:/);
  assert.notEqual(
    legacy,
    characterReferenceVersionKey({ ...base, ref: ref("other.png") }),
  );
});

test("only newly identified archive entries are restorable", () => {
  const identified = {
    id: "version-1",
    view: "front",
    ref: ref("old-front.png"),
    uploaded: true,
    at: "2026-07-13T00:00:00.000Z",
    artifactSha256: SHA,
    byteLength: 12,
    archivedBecause: "upload",
  };

  assert.equal(isRestorableCharacterReferenceVersion(identified), true);
  assert.equal(
    isRestorableCharacterReferenceVersion({ ...identified, id: undefined }),
    false,
  );
  assert.equal(
    isRestorableCharacterReferenceVersion({
      ...identified,
      artifactSha256: null,
    }),
    false,
  );
  assert.equal(
    isRestorableCharacterReferenceVersion({ ...identified, byteLength: null }),
    false,
  );
});

test("snapshot comparison reports recorded Source Artifact agreement without fallback", () => {
  const frozen = sourceArtifact();
  const matchingLive = character({ sourceArtifact: sourceArtifact() });
  const differentLive = character({
    sourceArtifact: sourceArtifact({
      artifactId: `sha256:${"b".repeat(64)}`,
      artifactSha256: "b".repeat(64),
    }),
  });

  assert.deepEqual(compareCharacterSourceSnapshot(frozen, matchingLive), {
    status: "match",
    snapshotArtifactId: frozen.artifactId,
    libraryArtifactId: frozen.artifactId,
  });
  assert.deepEqual(compareCharacterSourceSnapshot(frozen, differentLive), {
    status: "different",
    snapshotArtifactId: frozen.artifactId,
    libraryArtifactId: differentLive.sourceArtifact.artifactId,
  });
  assert.deepEqual(compareCharacterSourceSnapshot(undefined, matchingLive), {
    status: "snapshot-unbound",
    snapshotArtifactId: null,
    libraryArtifactId: frozen.artifactId,
  });
  assert.deepEqual(compareCharacterSourceSnapshot(frozen, null), {
    status: "comparison-unavailable",
    snapshotArtifactId: frozen.artifactId,
    libraryArtifactId: null,
  });
  assert.deepEqual(
    compareCharacterSourceSnapshot(frozen, character()),
    {
      status: "library-unbound",
      snapshotArtifactId: frozen.artifactId,
      libraryArtifactId: null,
    },
  );
  assert.equal(
    compareCharacterSourceSnapshot(
      sourceArtifact({ artifactId: `sha256:${"c".repeat(64)}` }),
      matchingLive,
    ).status,
    "snapshot-unbound",
  );
  assert.equal(
    compareCharacterSourceSnapshot(
      frozen,
      character({
        sourceArtifact: sourceArtifact({
          artifactId: `sha256:${"c".repeat(64)}`,
        }),
      }),
    ).status,
    "library-unbound",
  );
});

/*
 * THE STUDIO'S GATE ASKS THE RECIPE (2026-09-05). A Side or Back workbench
 * opens when its Recipe has an Image 1 it can run from: the resolved Image 1,
 * allowed by the source rule, byte-current. The headshot-only gate refused a
 * turn the artist had set up by selecting the Full Body. Every rule below was
 * broken on purpose and watched fail. Registry 16 (2026-09-06): the Full Body
 * v7 reads the turns' rule, so it takes the body too (a re-draw from itself);
 * the portrait control that used to be the Full Body is the Headshot and the
 * ¾ now, whose rules still refuse the body.
 */
test("a Recipe's workbench opens when the resolved Image 1 is one it accepts and its bytes are current", () => {
  const headshot = ref("upload-headshot.png");
  const body = ref("body_00001_.png", "character-library/full-body-candidates");
  const front = ref("upload-front.png");
  const SIDE = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const BACK = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  const BODY = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const HEADSHOT = CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE;
  const THREE_Q = CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE;
  const selected = (view, r) => sourceArtifact({ ref: r, selectedFrom: { kind: "managed-view", view } });

  const headshotSelected = character({ sourceArtifact: selected("headshot", headshot), views: { headshot, body } });
  for (const d of [SIDE, BACK, BODY, THREE_Q]) assert.equal(characterManagedReferenceSourceReady(d, headshotSelected), true, `${d.targetView} from a selected headshot`);

  const bodySelected = character({ sourceArtifact: selected("body", body), views: { headshot, body } });
  assert.equal(characterManagedReferenceSourceReady(SIDE, bodySelected), true, "a Side turns the selected body");
  assert.equal(characterManagedReferenceSourceReady(BACK, bodySelected), true);
  assert.equal(characterManagedReferenceSourceReady(BODY, bodySelected), true, "registry 16: the Full Body re-draws from the selected body");
  assert.equal(characterManagedReferenceSourceReady(HEADSHOT, bodySelected), false, "a portrait does not take the body");
  assert.equal(characterManagedReferenceSourceReady(THREE_Q, bodySelected), false);

  const bodyReplaced = character({ sourceArtifact: selected("body", body), views: { headshot, body: ref("body_00002_.png", "character-library/full-body-candidates") } });
  assert.equal(characterManagedReferenceSourceReady(SIDE, bodyReplaced), false, "the selected body's bytes moved: not ready");

  // Registry 16: with a REVIEWED body on the record the Full Body binds it by
  // itself, like a turn, so it stays ready when the selected headshot's bytes
  // have moved; a portrait Recipe reads the selection and is not.
  const reviewed = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "a", runId: "r", candidateId: "c", acceptanceId: "acc",
    outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 10,
    humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-06T00:10:00.000Z",
  };
  const reviewedBodyHeadshotMoved = character({ sourceArtifact: selected("headshot", headshot), views: { headshot: ref("upload-headshot-2.png"), body }, viewProvenance: { body: reviewed } });
  assert.equal(characterManagedReferenceSourceReady(BODY, reviewedBodyHeadshotMoved), true, "registry 16: the Full Body binds the reviewed body by itself");
  assert.equal(characterManagedReferenceSourceReady(SIDE, reviewedBodyHeadshotMoved), true, "a turn binds the reviewed body by itself");
  assert.equal(characterManagedReferenceSourceReady(THREE_Q, reviewedBodyHeadshotMoved), false, "a portrait reads the selection, whose bytes moved: not ready");

  const frontSelected = character({ sourceArtifact: selected("front", front), views: { front, headshot } });
  for (const d of [SIDE, BACK, BODY]) assert.equal(characterManagedReferenceSourceReady(d, frontSelected), true, `${d.targetView} from a selected front`);

  assert.equal(characterManagedReferenceSourceReady(SIDE, character({ views: { headshot } })), false, "unselected: not ready");
  assert.equal(characterManagedReferenceSourceReady(SIDE, character({ sourceArtifact: selected("headshot", headshot), views: {} })), false, "selected but the view is gone: not ready");
});

test("fullBodyRenderRefusal names the reason, or is null when a text render is honest", () => {
  const body = ref("body_00001_.png", "character-library/full-body-candidates");
  const reviewed = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "a", runId: "r", candidateId: "c", acceptanceId: "acc",
    outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 10,
    humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-05T01:43:02.000Z",
  };
  assert.match(fullBodyRenderRefusal(character({ views: { body }, viewProvenance: { body: reviewed } })) ?? "", /reviewed Qwen adoption/, "over a reviewed body: refused, with the honest paths named");
  assert.match(fullBodyRenderRefusal(character({ sourceArtifact: sourceArtifact({ ref: body, selectedFrom: { kind: "managed-view", view: "body" } }), views: { body } })) ?? "", /selected Source Artifact/, "over the selected source: refused");
  assert.equal(fullBodyRenderRefusal(character({ views: { body } })), null, "an uploaded body nothing conditions on: a text render is allowed");
  assert.equal(fullBodyRenderRefusal(character({ views: {} })), null, "an empty slot: allowed");
  assert.equal(fullBodyRenderRefusal(character({ views: { body }, viewProvenance: { body: { ...reviewed, byteLength: 0 } } })), null, "a malformed provenance is not a reviewed body");
});
