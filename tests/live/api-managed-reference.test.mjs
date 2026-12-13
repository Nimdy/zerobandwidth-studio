/**
 * The managed reference lane, against the running server.
 *
 * This is the identity lane: the conditioned Qwen recipes that generate a
 * character's other positions FROM the confirmed Source Artifact. AGENTS.md
 * calls it load-bearing and the only recipe family that declares a character,
 * and an audit on 2026-08-23 found sixteen of its controls classified by
 * nobody -- it had no live coverage of any kind.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO, AND WHY
 *
 * It never issues a candidate that succeeds, and it never calls RUN.
 *
 * RUN queues Qwen-Image-Edit, ~30 GB of weights. This suite is the no-GPU one.
 *
 * A SUCCESSFUL issue is the subtler problem: a candidate is immutable evidence,
 * and `retireCharacterSource` then refuses to delete the character --
 * "immutable evidence is retained and cannot be destructively deleted", with
 * managedReferenceEvidence naming the candidate count. That is correct evidence
 * discipline and must not be softened to suit a test. But it means any test
 * that issues one leaves an undeletable character behind on EVERY run, which is
 * how a store fills up with litter nobody can clear through the app.
 *
 * So the coverage here is the refusal graph, which is what a producer actually
 * walks into, and every fixture below stays deletable. The last test asserts
 * that property directly rather than trusting it.
 *
 * Verified by hand before this file existed (registry 12): with a bound
 * headshot, `body` and `3q-left` issued 201 while `side`, `back` and
 * `headshot` refused 409. Since REGISTRY 13 (2026-09-05) Side v6 and Back v7
 * are single-input Recipes with no supporting-source rule, so on a bound
 * headshot they pass the same PORTRAIT gate as `body` and ISSUE, minting
 * evidence. The only view a bound headshot cannot prepare is now `headshot`
 * itself, whose Recipe wants a Front source. That registry-13 line is read
 * from the code (`observeCharacterManagedReferenceSource` walks
 * `definition.supportingSourceRules ?? []`, and the live Side and Back declare
 * none), not re-verified by hand: this file was edited unrun for registry 13.
 * Only the refusing view is exercised on a source-bound fixture.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import {
  api,
  ok,
  post,
  put,
  del,
  BASE,
  liveName,
  requireStack,
  requireIdleGpu,
} from "./harness.mjs";

const {
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceEngineOn,
  characterManagedReferenceLiveRecipes,
} = await import("@/lib/projects/character-managed-reference-recipe");

await requireStack();
await requireIdleGpu();

/*
 * THE SERVER'S OWN LIVE SET, NOT A RESTATED ONE (2026-11-07). Each machine reads
 * one live Recipe set: the 5090's Qwen six, or the DGX Spark's klein six, chosen
 * by the shared resolver from the hardware profile the server reports. The
 * allowed sources in a refusal are that set's, so this asks the code which set
 * the server is on instead of pinning one machine's words: the Qwen sentence was
 * pinned here and failed on the Spark for as long as the Spark has run klein.
 */
const HOST_PROFILE = (await api("/api/health")).body?.profileId ?? null;
const LIVE_RECIPES = characterManagedReferenceLiveRecipes(characterManagedReferenceEngineOn(HOST_PROFILE));
function allowedSourcesOf(view) {
  const definition = LIVE_RECIPES.find((recipe) => recipe.targetView === view);
  assert.ok(definition, `${view} is a target of this machine's live Recipe set`);
  return characterManagedReferenceAllowedSourceLabel(definition);
}

const created = [];

async function createLiveCharacter(suffix) {
  const character = (
    await ok("/api/characters", {
      method: "POST",
      body: JSON.stringify({
        name: liveName(`mrf-${suffix}`),
        description: "A live-suite fixture for the managed reference lane.",
      }),
    })
  ).character;
  created.push(character.id);
  return character;
}

/**
 * A real PNG, built here so the fixture needs no file on disk and no committed
 * binary. The upload route accepts only image/png, image/jpeg and image/webp
 * and reads the actual bytes, so a stub Blob will not do.
 */
/*
 * 736 x 736: above the 0.5 MP floor `character-source-quality.ts` has enforced
 * since 2026-08-27. Written at 64 x 64 before that floor existed, so every test
 * through `withBoundSource` had been refused with a 400 since then.
 */
function pngBytes(size = 736) {
  const table = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(typed));
    return Buffer.concat([len, typed, check]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 190)]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Upload a headshot and bind it as the hashed Source Artifact. */
async function withBoundSource(suffix) {
  const character = await createLiveCharacter(suffix);
  const form = new FormData();
  form.append("image", new Blob([pngBytes()], { type: "image/png" }), "headshot.png");
  form.append("view", "headshot");
  const uploaded = await fetch(`${BASE}/api/characters/${character.id}/upload`, {
    method: "POST",
    body: form,
  });
  assert.equal(uploaded.status, 200, "the fixture upload must succeed");
  const ref = (await uploaded.json()).character?.views?.headshot;
  assert.ok(ref, "the upload must land in managed inventory as the headshot view");

  const bound = await put(`/api/characters/${character.id}/source`, {
    view: "headshot",
    expectedRef: ref,
    expectedSourceSha256: null,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  assert.ok(bound.body.character?.sourceArtifact, "binding must produce a Source Artifact");
  return character;
}

after(async () => {
  for (const id of created) {
    await del(`/api/characters/${id}`).catch(() => {});
  }
});

const TARGET_VIEWS = ["headshot", "side", "body", "back", "3q-left", "3q-right"];

test("every registered reference view projects, and an unknown one is refused by a handler that ran", async () => {
  /*
   * Three route trees serve these: literal `headshot` and `side`, plus a dynamic
   * `[targetView]` for the rest. The distinction matters because an UNREGISTERED
   * App Router path answers 404 as text/html, while a handler that ran and
   * refused answers application/json -- the diagnostic that identified a deleted
   * route earlier in this project. Asserting the content type is what separates
   * "the lane refuses this view" from "this route does not exist".
   */
  const character = await createLiveCharacter("project");

  for (const view of TARGET_VIEWS) {
    const res = await api(`/api/characters/${character.id}/references/${view}`);
    assert.equal(res.status, 200, `${view} must project: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.targetView, view, `${view} must echo the view it projected`);
    assert.equal(res.body.characterId, character.id);
  }

  const unknown = await api(`/api/characters/${character.id}/references/elbow`);
  assert.equal(unknown.status, 404);
  assert.match(
    String(unknown.headers.get("content-type")),
    /application\/json/,
    "an unknown view must be REFUSED by the lane, not fall off the router as an unregistered path",
  );
  assert.match(String(unknown.body?.error ?? ""), /managed Character reference target/i);
});

test("no position can be prepared until a Source Artifact is bound, and the refusal says how", async () => {
  /*
   * The deadlock this replaced (2026-07-08) was real: generating a view required
   * a confirmed source, and the only way to get one was to generate a view. The
   * refusal must therefore name the ACTION that clears it, not merely report
   * ineligibility.
   */
  const character = await createLiveCharacter("no-source");

  /*
   * `side` and `back` sit in this list on purpose: since registry 13 they take
   * the identity source alone, on the same Headshot-or-Front rule as `body`,
   * and this is the one refusal a producer can still meet on them.
   */
  for (const view of ["body", "side", "back", "3q-left"]) {
    const refused = await post(
      `/api/characters/${character.id}/references/${view}/candidates`,
      {},
    );
    assert.equal(refused.status, 409, `${view}: ${JSON.stringify(refused.body)}`);
    assert.equal(refused.body.code, "ineligible-source");
    // Which portraits and turns a view accepts is the live Recipe's `sourceRule`
    // on this machine: on the 5090, Full Body or Headshot or Front for the
    // turns and the redraw; on the Spark's klein set, its own list.
    const sources = allowedSourcesOf(view);
    assert.ok(
      String(refused.body.error).startsWith(`Select and hash a ${sources} Source Artifact before preparing a `),
      `${view}'s refusal must name the current allowed sources and the step that clears it: ${refused.body.error}`,
    );
  }
});

test("with a bound headshot, only the Headshot Recipe refuses, and the refusal names the Front source it wants", async () => {
  /*
   * Under registry 12 this test also walked `side` and `back`, which refused
   * "requires a managed body reference": both consumed a managed BODY reference
   * as wardrobe and silhouette authority. REGISTRY 13 (2026-09-05) struck that
   * dependency. Measured three times on a being of light, the front-facing Full
   * Body handed in as Image 2 made Qwen copy its pose (Side turned only the
   * head, Back did not turn), while the single-input Full Body v5 built the
   * whole body correctly; so Side v6 and Back v7 now take the identity Source
   * Artifact alone, and on a bound headshot they ISSUE rather than refuse. They
   * are deliberately NOT posted here: each would mint immutable evidence and
   * make this fixture undeletable.
   *
   * What is left is the one real dependency a bound headshot cannot satisfy:
   * the Headshot Recipe wants a Front source, which readiness deliberately
   * forbids, which is exactly why the panel renders headshots on z-image
   * instead. `body`, `3q-left`, `3q-right`, `side` and `back` would all succeed.
   */
  const character = await withBoundSource("ordering");

  const headshot = await post(
    `/api/characters/${character.id}/references/headshot/candidates`,
    {},
  );
  assert.equal(headshot.status, 409, JSON.stringify(headshot.body));
  assert.match(
    String(headshot.body.error),
    /requires a selected Front Source Artifact/i,
    "the headshot Recipe's own dependency, and the reason this view stays on z-image",
  );
});

test("acceptance and Run authorization are validated before anything is looked up", async () => {
  /*
   * Both refuse an empty body with 400 rather than 404 on the unknown candidate,
   * which is the correct order: a malformed proof is rejected before the lane
   * goes looking for what it would have applied to. Reaching RUN with a bogus
   * candidate is also how this suite proves the route refuses WITHOUT queueing
   * ~30 GB of Qwen weights.
   */
  const character = await withBoundSource("authorization");
  const bogus = "00000000-0000-4000-8000-000000000000";

  const accepted = await post(
    `/api/characters/${character.id}/references/side/candidates/${bogus}/accept`,
    {},
  );
  assert.equal(accepted.status, 400, JSON.stringify(accepted.body));
  assert.match(String(accepted.body.error), /acceptance proof is malformed/i);

  const ran = await post(
    `/api/characters/${character.id}/references/side/candidates/${bogus}/run`,
    {},
  );
  assert.equal(ran.status, 400, JSON.stringify(ran.body));
  assert.equal(ran.body.code, "invalid-request");
  assert.match(String(ran.body.error), /Run authorization is malformed/i);
});

test("the lane refuses a character that does not exist", async () => {
  const refused = await post(
    "/api/characters/zb-live-e2e-no-such-character/references/body/candidates",
    {},
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "not-found");
});

test("a refused preparation mints no evidence, so the character is still deletable", async () => {
  /*
   * The load-bearing property for this whole file. A SUCCESSFUL issue is
   * immutable evidence and makes the character permanently undeletable through
   * the API -- correct, and the reason nothing here issues one. A REFUSED issue
   * must leave nothing behind, or every failed attempt by a producer would
   * quietly make their character unremovable.
   *
   * The refusing view here was `side` under registry 12. Since registry 13
   * (Side v6, single input) a bound headshot ISSUES a side candidate, which
   * would mint evidence and turn this test into the litter it exists to rule
   * out; `headshot` is the one view a bound headshot still cannot prepare.
   */
  const character = await withBoundSource("deletable");
  const refused = await post(
    `/api/characters/${character.id}/references/headshot/candidates`,
    {},
  );
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "ineligible-source");
  assert.match(String(refused.body.error), /requires a selected Front Source Artifact/i);

  const removed = await del(`/api/characters/${character.id}`);
  assert.equal(
    removed.status,
    200,
    `a refused preparation must leave the character deletable: ${JSON.stringify(removed.body)}`,
  );
  assert.deepEqual(
    removed.body.managedReferenceEvidence ?? [],
    [],
    "and must record no managed-reference evidence",
  );
});

test("reviewing a run that does not exist is refused before anything is recorded", async () => {
  /*
   * The Record Human Review control on the side-profile workbench. A review is
   * an immutable event bound to an exact run, so a malformed or unmatched one
   * must be refused rather than recorded against whatever is nearest.
   */
  const character = await withBoundSource("review");
  const bogus = "00000000-0000-4000-8000-000000000000";
  const refused = await post(
    `/api/characters/${character.id}/references/side/candidates/${bogus}/runs/${bogus}/review`,
    {},
  );
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "invalid-review");
  assert.match(String(refused.body.error), /Human Review is malformed/i);
});

test("adopting a run that does not exist is refused for want of an attested proof", async () => {
  /*
   * Adoption is what puts an image into character.views, so it demands one exact
   * human-attested proof. An empty body is not a weaker adoption, it is no
   * adoption.
   */
  const character = await withBoundSource("adopt");
  const bogus = "00000000-0000-4000-8000-000000000000";
  const refused = await post(
    `/api/characters/${character.id}/references/side/candidates/${bogus}/runs/${bogus}/adopt`,
    {},
  );
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "malformed-proof");
  assert.match(String(refused.body.error), /exact human-attested proof/i);
});

test("restoring an archived reference names all three things it needs", async () => {
  /*
   * Restore replaces a live view with an archived one, so it is compare-and-swap
   * by design: the view, the version being restored, and the caller's belief
   * about what is CURRENTLY there. Dropping the last one would let a restore
   * silently clobber a newer reference.
   */
  const character = await createLiveCharacter("restore");
  const refused = await post(`/api/characters/${character.id}/references/restore`, {});
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  for (const field of ["view", "versionKey", "expectedCurrent"]) {
    assert.match(
      String(refused.body.error),
      new RegExp(field),
      `the refusal must name ${field}, since a caller cannot guess a compare-and-swap contract`,
    );
  }
});

test("generating a reference for a character that does not exist is refused before any GPU work", async () => {
  /*
   * The Generate tile on the reference pack. This route ADMITS a text-only
   * z-image run -- it renders from the description and needs no bound source --
   * so the only refusal that can be asserted without spending a render is the
   * unknown character, and that is exactly the one worth asserting: it must fail
   * before the queue, not after.
   */
  const refused = await post(
    "/api/characters/zb-live-e2e-no-such-character/reference-render",
    { view: "body" },
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
});
