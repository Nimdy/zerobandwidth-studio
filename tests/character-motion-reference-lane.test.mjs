/**
 * THE MOTION REFERENCE, FROM THE VIEWS TO THE SUBJECT SLOT (2026-09-15).
 *
 * Measured on the DGX Spark, one still and one seed: a clip's reference lane
 * binding each character's raw full body held identity at 0.16 and 0.10 (Zero,
 * Bandwidth); the composed reference held 0.34 and 0.19, and from a proper
 * still 0.64 and 0.54 against 0.56 and 0.45. Held here: composing records the
 * exact views it used, a view adopted since makes it stale, casting freezes it
 * only while it is fresh, the subject slot binds it over the raw source, and
 * the Run's own freeze re-checks its bytes.
 */
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

const characters = await import("@/lib/projects/character-store");
const store = await import("@/lib/projects/store");
const server = await import("@/lib/projects/character-motion-reference-server");
const plan = await import("@/lib/projects/ingredients-plan");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const { identifyLocalArtifact } = await import("@/lib/projects/local-artifact-identity");

/** A plain studio view with a dark figure, saved where a character's views live. */
async function view(characterId, name, { width = 600, height = 1200, shade = 40 } = {}) {
  const raw = Buffer.alloc(width * height * 3, 225);
  for (let y = Math.round(height * 0.1); y < Math.round(height * 0.9); y += 1) {
    for (let x = Math.round(width * 0.4); x < Math.round(width * 0.6); x += 1) {
      raw[(y * width + x) * 3] = shade;
      raw[(y * width + x) * 3 + 1] = shade;
      raw[(y * width + x) * 3 + 2] = shade + 20;
    }
  }
  const png = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  return saveOutputFile(`character-library/${characterId}`, `${name}-${randomUUID()}.png`, new Uint8Array(png));
}

async function characterWithViews(name, views = ["body", "headshot", "back"]) {
  const character = await characters.createCharacter({ name, description: `${name} for the motion reference tests.` });
  for (const slot of views) {
    const ref = await view(character.id, slot);
    const replaced = await characters.replaceManagedCharacterReference(character.id, { view: slot, ref, expectedCurrent: null });
    assert.ok(replaced, `${slot} attached`);
  }
  const body = (await characters.getCharacter(character.id)).views.body ?? (await characters.getCharacter(character.id)).views.headshot;
  await characters.selectCharacterSourceArtifact(character.id, { view: views.includes("body") ? "body" : "headshot", expectedRef: body, expectedSourceSha256: null });
  return characters.getCharacter(character.id);
}

test("composing records the exact views it used; a view adopted since makes it stale", async () => {
  const character = await characterWithViews("Motion One");
  const { motionReference } = await server.composeCharacterMotionReference(character.id);
  assert.deepEqual(motionReference.panels.map((panel) => panel.view), ["body", "headshot", "back"]);
  assert.deepEqual([motionReference.width, motionReference.height], [1920, 1088]);
  assert.match(motionReference.ref.subfolder, new RegExp(`^character-library/${character.id}$`), "it lives in the character's own folder");
  assert.match(motionReference.artifactSha256, /^[0-9a-f]{64}$/);
  assert.equal(motionReference.byteLength, (await identifyLocalArtifact(motionReference.ref)).byteLength);
  for (const panel of motionReference.panels) {
    const live = (await characters.getCharacter(character.id)).views[panel.view];
    assert.equal(panel.sha256, (await identifyLocalArtifact(live)).sha256, `${panel.view} recorded by its bytes`);
  }
  assert.deepEqual(await server.motionReferenceStale(await characters.getCharacter(character.id)), { stale: false, reason: null });

  /* The artist adopts a new Back: the composed picture no longer shows this character. */
  const replacement = await view(character.id, "back-again", { shade: 90 });
  await characters.replaceManagedCharacterReference(character.id, { view: "back", ref: replacement, expectedCurrent: (await characters.getCharacter(character.id)).views.back });
  const stale = await server.motionReferenceStale(await characters.getCharacter(character.id));
  assert.equal(stale.stale, true);
  assert.match(stale.reason, /the back view changed since it was composed/);

  const again = await server.composeCharacterMotionReference(character.id);
  assert.notEqual(again.motionReference.artifactSha256, motionReference.artifactSha256, "composed again from the new view");
  assert.equal((await server.motionReferenceStale(await characters.getCharacter(character.id))).stale, false);
});

test("a character with no view composes nothing, and says so", async () => {
  const bare = await characters.createCharacter({ name: "Motion Bare", description: "No views." });
  await assert.rejects(server.composeCharacterMotionReference(bare.id), (error) => error.status === 409 && /no Full Body, Headshot or Back/.test(error.message));
  await assert.rejects(server.composeCharacterMotionReference("no-such-character"), (error) => error.status === 404);
  const projection = await server.projectCharacterMotionReference(bare.id);
  assert.deepEqual([projection.motionReference, projection.views, projection.stale], [null, [], true]);
});

test("casting freezes a fresh motion reference, drops a stale one, and the subject slot binds it over the raw source", async () => {
  const one = await characterWithViews("Motion Cast One");
  const two = await characterWithViews("Motion Cast Two");
  await server.composeCharacterMotionReference(one.id);
  await server.composeCharacterMotionReference(two.id);
  const project = await store.createProject({ name: "Motion reference cast", castPolicy: "ensemble" });
  const shot = await store.addShot(project.id, { label: "Two of them" });
  const cast = await store.updateShot(project.id, shot.id, { castMemberIds: [one.id, two.id] });
  assert.ok(cast, "the shot casts both");
  let current = await store.getProject(project.id);
  const composed = await characters.getCharacter(one.id);
  assert.equal(current.castDescriptors[one.id].motionReference.sha256, composed.motionReference.artifactSha256, "frozen with the cast snapshot");
  assert.deepEqual(
    plan.msrCastReferences(current, current.shots[0]).map((entry) => entry.ref.filename),
    [composed.motionReference.ref.filename, (await characters.getCharacter(two.id)).motionReference.ref.filename],
    "each subject slot reads the composed reference, not the raw source",
  );

  /* A view adopted after casting: re-casting refreshes the snapshot, and a stale reference is not frozen. */
  const replacement = await view(one.id, "body-again", { shade: 120 });
  await characters.replaceManagedCharacterReference(one.id, { view: "body", ref: replacement, expectedCurrent: composed.views.body });
  await store.updateShot(project.id, shot.id, { castMemberIds: [one.id, two.id] });
  current = await store.getProject(project.id);
  assert.equal(current.castDescriptors[one.id].motionReference, undefined, "a stale reference is never frozen");
  assert.equal(
    plan.msrCastReferences(current, current.shots[0])[0].ref.filename,
    current.castDescriptors[one.id].sourceArtifact.ref.filename,
    "that subject falls back to its Source Artifact",
  );
});

test("admission accepts a Run whose slots bind the composed reference, and still refuses a cast swapped under the frozen bytes", async () => {
  const snapshot = await import("@/lib/projects/ltx-reference-snapshot");
  const { ltxReferenceOutputPrefix } = await import("@/lib/projects/ltx-reference-contract");
  const freeze = await import("@/lib/projects/ltx-reference-source-server");
  const one = await characterWithViews("Motion Admit One");
  const two = await characterWithViews("Motion Admit Two");
  const three = await characterWithViews("Motion Admit Three");
  for (const character of [one, two, three]) await server.composeCharacterMotionReference(character.id);
  const project = await store.createProject({ name: "Motion reference admission", castPolicy: "ensemble" });
  const shot = await store.addShot(project.id, { label: "Two of them" });
  const plate = await view(one.id, "plate", { width: 1024, height: 576 });
  await store.updateShot(project.id, shot.id, { castMemberIds: [one.id, two.id], keyframe: plate });
  const current = await store.getProject(project.id);
  const msrInputs = await freeze.freezeLtxMsrInputs(randomUUID(), current, current.shots[0]);
  /* Only the subject slots are under test here; the rest of the snapshot mirrors the shot so the base comparison is quiet. */
  const shotNow = current.shots[0];
  const frozen = {
    version: 2,
    rawPrompt: shotNow.motionPrompt ?? shotNow.prompt ?? "",
    seed: shotNow.seed,
    sourceKeyframe: shotNow.keyframe ?? null,
    frozenKeyframe: shotNow.keyframe ?? null,
    sourceKeyframeIdentity: { sha256: "0".repeat(64), byteLength: 1 },
    sourceAuthority: { kind: "shot-keyframe" },
    admissionState: snapshot.ltxReferenceAdmissionState(shotNow),
    outputPrefix: ltxReferenceOutputPrefix(current, shotNow),
    method: shotNow.method,
    motionEngine: shotNow.motionEngine ?? null,
    timeline: { width: shotNow.width, height: shotNow.height, fps: shotNow.fps, requestedDurationSeconds: shotNow.durationSeconds },
    msrInputs,
  };
  const diverged = (p) => snapshot.ltxReferenceAdmissionDivergence(frozen, p, p.shots[0]).filter((entry) => entry === "MSR cast sources");
  assert.deepEqual(diverged(current), [], "the slots bind the composed references the freeze recorded");

  await store.updateShot(project.id, shot.id, { castMemberIds: [one.id, three.id] });
  assert.deepEqual(diverged(await store.getProject(project.id)), ["MSR cast sources"], "a cast swapped under the frozen bytes is refused");
});

test("the Run's own freeze copies the composed bytes and refuses bytes that changed since", async () => {
  const { writeFile } = await import("node:fs/promises");
  const { refToPath } = await import("@/lib/comfy/ffmpeg");
  const freeze = await import("@/lib/projects/ltx-reference-source-server");
  const one = await characterWithViews("Motion Freeze One");
  const two = await characterWithViews("Motion Freeze Two");
  await server.composeCharacterMotionReference(one.id);
  await server.composeCharacterMotionReference(two.id);
  const project = await store.createProject({ name: "Motion reference freeze", castPolicy: "ensemble" });
  const shot = await store.addShot(project.id, { label: "Two of them" });
  await store.updateShot(project.id, shot.id, { castMemberIds: [one.id, two.id] });
  const current = await store.getProject(project.id);
  const runId = randomUUID();
  const frozen = await freeze.freezeLtxMsrInputs(runId, current, current.shots[0]);
  const composed = (await characters.getCharacter(one.id)).motionReference;
  assert.deepEqual(frozen.subjects.map((subject) => subject.slot), ["msrReference1", "msrReference2"]);
  assert.equal(frozen.subjects[0].source.filename, composed.ref.filename, "the composed picture is what the Run binds");
  assert.equal(frozen.subjects[0].identity.sha256, composed.artifactSha256, "recorded by its own digest, for the receipt");

  /* The picture on disk changes under the record: the Run refuses rather than binding other bytes. */
  await writeFile(refToPath(composed.ref), Buffer.from("not the composed reference"));
  await assert.rejects(freeze.freezeLtxMsrInputs(randomUUID(), await store.getProject(project.id), (await store.getProject(project.id)).shots[0]));
});
