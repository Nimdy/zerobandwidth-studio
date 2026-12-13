/**
 * THE STILL FROM THE SKETCH (2026-09-03): the lane's own hashed snapshot,
 * its payload, the union's third kind, the policy's refusals, the lane
 * picker's preference and the durable verb's dispatch. Held with fixtures;
 * the admission's file staging is the conditioned lane's, already held.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { mkProject, mkShot } = await import("./helpers.mjs");
const C = await import("@/lib/projects/project-keyframe-sketch-workflow-package-contract");
const P = await import("@/lib/projects/project-keyframe-sketch-policy");
const U = await import("@/lib/projects/project-keyframe-workflow-package-union");
const Q = await import("@/lib/projects/render-queue-order");
const R = await import("@/lib/projects/render-all-server");
const { resolvePromptAuthorshipEvidence } = await import("@/lib/projects/prompt-authorship-evidence-server");
const { planWorkflowPackageRunInputLocator } = await import("@/lib/comfy/workflow-package-run-input-plan");

const RUN = "11111111-1111-4111-8111-111111111111";
const ART = { ref: { filename: "p1_00001_.png", subfolder: "storyboard/proj", type: "output" }, width: 1184, height: 880, sourceSha256: "a".repeat(64), runId: "22222222-2222-4222-8222-222222222222", settledAt: "2026-09-03T00:00:00.000Z" };
const panel = (art = ART) => ({
  id: "p1", order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "a frame", seed: 1, camera: "static",
  subjectArrows: [], art, artRunId: null, lastRunId: null, renderError: null, createdAt: "2026-09-03T00:00:00.000Z", updatedAt: "2026-09-03T00:00:00.000Z",
});
function project(art = ART, shotOverrides = {}) {
  const shot = { ...mkShot({ id: "s1", index: 1 }), storyboardPanelId: "p1", prompt: "one surface fills the frame", ...shotOverrides };
  return { ...mkProject([shot]), castPolicy: "none", storyboardBoard: { version: 1, id: "b", title: "Board", panels: [panel(art)], createdAt: "2026-09-03T00:00:00.000Z", updatedAt: "2026-09-03T00:00:00.000Z" } };
}
const ARTIFACT = { sha256: "b".repeat(64), byteLength: 1234 };
/* Zero's frozen Source Artifact, the shape the conditioned lane already verifies: a managed headshot, hash-bound. */
const ZERO_ARTIFACT = {
  ref: { filename: "proof-headshot-1.png", subfolder: "character-library/c1", type: "output" },
  artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 4321,
  provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z",
};
function castProject(art = ART) {
  const base = project(art, { castMemberIds: ["c1"] });
  return { ...base, castPolicy: "single", castDescriptors: { c1: { name: "Zero", description: "a wisp", image: ZERO_ARTIFACT.ref, sourceArtifact: ZERO_ARTIFACT, turnarounds: [] } } };
}

test("the policy requires a sketch and permits zero or one verified cast member; missing sources and multiple cast are refused in words", () => {
  const ok = project();
  assert.equal(P.projectKeyframeSketchEligibility(ok, ok.shots[0]).eligible, true);
  const noPanel = project(ART, { storyboardPanelId: null });
  assert.deepEqual(P.projectKeyframeSketchEligibility(noPanel, noPanel.shots[0]).blockers.map((b) => b.code), ["no-panel"]);
  const noSketch = project(null);
  assert.deepEqual(P.projectKeyframeSketchEligibility(noSketch, noSketch.shots[0]).blockers.map((b) => b.code), ["no-sketch"]);
  assert.match(P.projectKeyframeSketchEligibility(noSketch, noSketch.shots[0]).blockers[0].message, /Draw the panel's sketch first/);
  const unfrozen = { ...project(), castPolicy: "single" };
  unfrozen.shots[0] = { ...unfrozen.shots[0], castMemberIds: ["c1"] };
  assert.deepEqual(P.projectKeyframeSketchEligibility(unfrozen, unfrozen.shots[0]).blockers.map((b) => b.code), ["cast-source"], "a cast member with no frozen Source Artifact cannot ride as Image 2");
  const two = { ...project(), castPolicy: "ensemble" };
  two.shots[0] = { ...two.shots[0], castMemberIds: ["c1", "c2"] };
  assert.deepEqual(P.projectKeyframeSketchEligibility(two, two.shots[0]).blockers.map((b) => b.code), ["cast-count"], "the lane carries one reference beside the sketch");
  const castOk = castProject();
  assert.equal(P.projectKeyframeSketchEligibility(castOk, castOk.shots[0]).eligible, true, "one cast member with a verified frozen artifact is welcome (v3)");
  assert.deepEqual(P.projectKeyframeSketchCast(castOk, castOk.shots[0]), { characterId: "c1", name: "Zero", view: "headshot", ref: ZERO_ARTIFACT.ref, sha256: ZERO_ARTIFACT.artifactSha256, byteLength: ZERO_ARTIFACT.byteLength, description: "a wisp" }, "with no frozen turnaround the identity source is Image 2; the descriptor's words ride along (v4)");
});

test("the snapshot is store facts: the panel and its exact art; a redrawn sketch changes the hash and a lost sketch is source divergence", () => {
  const p = project();
  const snapshot = C.createProjectKeyframeSketchSourceSnapshot(p, p.shots[0]);
  assert.equal(snapshot.kind, "from-sketch");
  assert.equal(snapshot.panelId, "p1");
  assert.deepEqual(snapshot.sketch, { filename: ART.ref.filename, subfolder: ART.ref.subfolder, type: "output", runId: ART.runId, sourceSha256: ART.sourceSha256 });
  assert.equal(snapshot.base.shotId, "s1", "the plain snapshot rides inside as base");
  const sha = C.projectKeyframeSketchWorkflowPackageSourceSha256(snapshot);
  const redrawn = project({ ...ART, runId: "33333333-3333-4333-8333-333333333333", ref: { ...ART.ref, filename: "p1_00002_.png" } });
  assert.notEqual(C.projectKeyframeSketchWorkflowPackageSourceSha256(C.createProjectKeyframeSketchSourceSnapshot(redrawn, redrawn.shots[0])), sha, "a redrawn sketch is a different source");
  const lost = project(null);
  assert.throws(() => C.createProjectKeyframeSketchSourceSnapshot(lost, lost.shots[0]), /Draw the panel's sketch first/);
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...snapshot, extra: 1 }), /unexpected keys/);
});

test("the payload binds the sketch as the Run's input where the reference goes, and the union reads it as its own kind", async () => {
  const p = project();
  const shot = p.shots[0];
  const source = C.createProjectKeyframeSketchSourceSnapshot(p, shot);
  const promptAuthorship = await resolvePromptAuthorshipEvidence(p.id, shot);
  const payload = C.createProjectKeyframeSketchWorkflowPackagePayload({ runId: RUN, source, promptAuthorship, artifact: ARTIFACT });
  const values = Object.fromEntries(payload.bindings.map((b) => [b.slotId, b.value]));
  const plan = planWorkflowPackageRunInputLocator({ runId: RUN, role: "source-image", ordinal: 0, sha256: ARTIFACT.sha256, extension: "png" });
  assert.equal(values.referenceImage, plan.selector, "the reference slot is the sketch's hash-bound input selector");
  assert.equal(values.prompt, source.instruction, "the prompt slot binds the lane's OWN instruction (since v2), never the shot's keyframe prose");
  assert.notEqual(values.prompt, shot.prompt);
  assert.equal(source.version, 5);
  assert.equal(source.castReference, null, "an uncast shot carries no Image 2");
  assert.equal(payload.recipe.version, "5");
  assert.equal(payload.bindings.length, 6, "uncast: six slots, no second reference");
  assert.equal(payload.package.artifactId, "qwen-image-edit-2511-project-keyframe", "uncast: the one-reference fork");
  assert.equal(payload.engine, "qwen-image-edit");
  assert.equal(payload.recipe.id, "project-keyframe-from-sketch");
  assert.equal(payload.resource.type, "project-keyframe");
  assert.equal(payload.resource.sourceSnapshot.projectId, p.id, "the ledger trigger reads projectId and shotId at the top of the snapshot");
  assert.equal(payload.resource.sourceSnapshot.shotId, shot.id);
  assert.equal(payload.intent.sketchArtifact.sha256, ARTIFACT.sha256, "the bytes are named in the receipt's intent");
  assert.deepEqual(U.projectKeyframeWorkflowPackageSourceIdentity(payload), { kind: "from-sketch", projectId: p.id, shotId: shot.id });
  assert.doesNotThrow(() => U.assertProjectKeyframeWorkflowPackageRunIdentity(payload, { id: RUN, projectId: p.id, shotId: shot.id, stage: "keyframe", resourceType: "project-keyframe", resourceId: shot.id }));
  assert.throws(() => U.assertProjectKeyframeWorkflowPackageRunIdentity(payload, { id: RUN, projectId: p.id, shotId: "other", stage: "keyframe", resourceType: "project-keyframe", resourceId: "other" }), /disagrees/);

  const tampered = structuredClone(payload);
  tampered.bindings = tampered.bindings.map((b) => (b.slotId === "referenceImage" ? { ...b, value: "somewhere-else.png" } : b));
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(tampered, { runId: RUN, projectId: p.id, shotId: shot.id }), /derived from the sketch's hash/);
  const wrongPrompt = structuredClone(payload);
  wrongPrompt.bindings = wrongPrompt.bindings.map((b) => (b.slotId === "prompt" ? { ...b, value: "other words" } : b));
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(wrongPrompt), /differ from the exact immutable Shot source/);
});

test("historical sketch evidence never grants a new implicit render decision", () => {
 const p=castProject();assert.equal(Q.shotKeyframeLane(p,p.shots[0]),null);
});

test("v2: the lane composes its own edit instruction from the panel, the card's palette, the light and the taxonomy; the film-look prose and the framing clause never reach it; a v1 record still reads", async () => {
  /*
   * The first still (run cb93eaf0) bound the keyframe prose raw and Qwen
   * restaged the approved sketch as a CGI mannequin: the wireframe paragraph,
   * "no painterly realism" and the shoulders-up framing did it. The owner:
   * "keep this drawing's line, hatch, silhouette and pose; put the palette in
   * the light. Do not bind composeStoryboardKeyframePrompt as-is."
   */
  const p = project();
  p.storyboardBoard.treatmentCard = {
    logline: "x", frames: [], arc: [], thinking: "", sourceSha256: "c".repeat(64),
    palette: [{ hex: "#00e5ff", role: "the rings and the being's light" }, { hex: "#ffb347", role: "the flare at the hand" }],
  };
  p.storyboardBoard.styleContract = {
    version: 3, world: "a cosmos of light", staging: "him alone", light: "the light comes from the rings",
    filmLook: "wireframe or particle-filament construction for any figure, cinematic bloom, no painterly realism",
    tags: "Neon Steelwave, Cosmic Wonder", styleTags: "",
  };
  p.storyboardBoard.panels[0] = { ...p.storyboardBoard.panels[0], sketchPrompt: "Zero reaches one arm toward the spiral, his head a smooth blank volume" };
  const shot = { ...p.shots[0], prompt: "a frame. wireframe or particle-filament construction. The figure fills the frame from the shoulders up, the face large." };
  p.shots[0] = shot;
  const source = C.createProjectKeyframeSketchSourceSnapshot(p, shot);
  assert.equal(source.version, 5);
  const text = source.instruction;
  assert.match(text, /^Finish this drawing as one frame of the film\. Keep everything in Image 1 exactly where it is/);
  assert.match(text, /#00e5ff for the rings and the being's light; #ffb347 for the flare at the hand/);
  assert.match(text, /the light comes from the rings\./);
  assert.match(text, /Neon Steelwave, Cosmic Wonder\./);
  assert.match(text, /THE SHOT: Zero reaches one arm toward the spiral, his head a smooth blank volume\./);
  assert.match(text, /THE WORLD: a cosmos of light\./, "the world is named, so the drawing's forms are read as what they are");
  assert.doesNotMatch(text, /Image 2/, "uncast: no second image is spoken of");
  assert.doesNotMatch(text, /wireframe|painterly|bloom|the face large|shoulders up|fills the frame/, "the film-look prose and the framing clause are what threw the drawing away");
  assert.doesNotMatch(text, /hatch|silhouette|stroke|pencil|line,/i, "idiom-neutral: hatching and silhouettes live on the sketch medium and the treatment slot, not on the lane");
  assert.match(text, /its composition, its pose, its framing and its forms/, "the lane's invariant, for any idiom");
  assert.equal(
    text,
    C.composeProjectKeyframeFromSketchInstruction({ panelWords: p.storyboardBoard.panels[0].sketchPrompt, palette: p.storyboardBoard.treatmentCard.palette, light: "the light comes from the rings", tags: "Neon Steelwave, Cosmic Wonder", world: "a cosmos of light", cast: null }),
    "the snapshot's instruction is the composer's output and nothing else",
  );
  const promptAuthorship = await resolvePromptAuthorshipEvidence(p.id, shot);
  const payload = C.createProjectKeyframeSketchWorkflowPackagePayload({ runId: RUN, source, promptAuthorship, artifact: ARTIFACT });
  const values = Object.fromEntries(payload.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(payload.recipe.version, "5");
  assert.equal(values.prompt, text, "since v2 the lane binds the instruction");
  assert.equal(source.base.rawPrompt, shot.prompt, "the producer's words still ride in base with their authorship");

  /* A v2 record that binds the raw prompt is refused: the drawing would be thrown away again. */
  const rawBound = structuredClone(payload);
  rawBound.bindings = rawBound.bindings.map((b) => (b.slotId === "prompt" ? { ...b, value: shot.prompt } : b));
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(rawBound), /differ from the exact immutable Shot source/);

  /* A v2 record (run 60f819cb) still reads: recipe 2, an instruction, no cast key. */
  const { castReference: _noCast, castDescription: _noWords, ...v2Source } = { ...source, version: 2 };
  const v2 = structuredClone(payload);
  v2.recipe = { ...v2.recipe, version: "2" };
  v2.resource = { ...v2.resource, sourceSnapshot: v2Source, sourceSha256: C.projectKeyframeSketchWorkflowPackageSourceSha256(v2Source) };
  assert.doesNotThrow(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(v2, { runId: RUN, projectId: p.id, shotId: shot.id }));
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...v2Source, castReference: null }), /unexpected keys/, "a v2 record carries no cast key");
  /* The one v1 still already made (run cb93eaf0) verifies as what it was: recipe 1, no instruction key, the raw prompt bound. */
  const { instruction: _dropped, castReference: _dropped2, castDescription: _dropped3, ...v1Source } = { ...source, version: 1 };
  const v1 = structuredClone(payload);
  v1.recipe = { ...v1.recipe, version: "1" };
  v1.resource = { ...v1.resource, sourceSnapshot: v1Source, sourceSha256: C.projectKeyframeSketchWorkflowPackageSourceSha256(v1Source) };
  v1.bindings = v1.bindings.map((b) => (b.slotId === "prompt" ? { ...b, value: shot.prompt } : b));
  assert.doesNotThrow(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(v1, { runId: RUN, projectId: p.id, shotId: shot.id }));
  assert.equal(U.projectKeyframeWorkflowPackageSourceIdentity(v1).kind, "from-sketch", "the union still reads a v1 receipt as the sketch lane");
  /* But a v1 record may not smuggle an instruction, and a v2 record may not omit one. */
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...v1Source, instruction: text }), /unexpected keys/);
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...source, instruction: "" }), /no executable edit instruction/);
  const { castReference: _noKey, ...noCastKey } = source;
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot(noCastKey), /unexpected keys/, "a v5 record always says whether it carries a cast, even null");
  /* And the version on the recipe must match the shape of its source. */
  const mismatched = structuredClone(payload);
  mismatched.recipe = { ...mismatched.recipe, version: "1" };
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(mismatched), /does not match its source's shape/);
});

test("v3 with a cast: the frozen Source Artifact rides as Image 2 on the two-reference fork, seven slots, the instruction names who and the world; the base skips the plain gate", async () => {
  /*
   * The owner, on the first still made from a sketch alone: "when qwen
   * generates an image it needs to have the char in it ... we create
   * keyframes with qwen chars and locations all the time; this shouldn't be
   * any different." A cast shot used to be refused by this lane and fell to
   * the character lane, which binds the references and drops the drawing.
   */
  const p = castProject();
  p.storyboardBoard.styleContract = { version: 3, world: "a signal cosmos where the ocean is rings of light, never water", staging: "", light: "the light comes from the rings", filmLook: "neon", tags: "Neon Steelwave", styleTags: "" };
  const shot = p.shots[0];
  const plainPolicy = await import("@/lib/projects/project-keyframe-plain-policy");
  assert.equal(plainPolicy.projectKeyframePlainEligibility(p, shot).eligible, false, "the fixture is a shot the PLAIN lane refuses (cast)");
  const source = C.createProjectKeyframeSketchSourceSnapshot(p, shot);
  assert.equal(source.version, 5);
  assert.deepEqual(source.castReference, { characterId: "c1", name: "Zero", view: "headshot", sha256: "d".repeat(64), byteLength: 4321, extension: "png" });
  assert.match(source.instruction, /Image 2 shows this being in a close portrait\./);
  assert.deepEqual([...source.base.eligibility.effectiveCastCharacterIds], ["c1"], "the base carries the facts the plain gate would have refused");
  assert.match(source.instruction, /The being in Image 1's drawing is the one in Image 2, Zero: take the face, the head and its crest, the core, the hands, the tail, the body's construction, its colours and the way the being itself is drawn from Image 2 exactly/);
  assert.match(source.instruction, /Image 1 keeps the world: its void, rings, field and light\. Image 2 is only the being\./);
  assert.doesNotMatch(source.instruction, /\bcrown\b/, "a word an edit model reads as an object is an object: the first still wore a gold crown");
  assert.match(source.instruction, /THE WORLD: a signal cosmos where the ocean is rings of light, never water\./);
  assert.match(source.instruction, /^Finish this drawing as one frame of the film\. Keep everything in Image 1 exactly where it is/);
  const promptAuthorship = await resolvePromptAuthorshipEvidence(p.id, shot);
  const payload = C.createProjectKeyframeSketchWorkflowPackagePayload({ runId: RUN, source, promptAuthorship, artifact: ARTIFACT });
  const values = Object.fromEntries(payload.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(payload.recipe.version, "5");
  assert.equal(payload.package.artifactId, "qwen-image-edit-2511-project-keyframe-two-reference", "a cast still draws on the two-reference fork");
  assert.equal(payload.bindings.length, 7);
  const castPlan = planWorkflowPackageRunInputLocator({ runId: RUN, role: "second-source-image", ordinal: 0, sha256: "d".repeat(64), extension: "png" });
  assert.equal(values.secondReferenceImage, castPlan.selector, "Image 2 is the package's second declared input, derived from the cast's hash");
  assert.equal(values.referenceImage, planWorkflowPackageRunInputLocator({ runId: RUN, role: "source-image", ordinal: 0, sha256: ARTIFACT.sha256, extension: "png" }).selector);
  assert.equal(C.projectKeyframeSketchCastRunInputPlan({ runId: RUN, source }).selector, castPlan.selector);
  assert.equal(C.projectKeyframeSketchCastRunInputPlan({ runId: RUN, source: { ...source, castReference: null } }), null);
  assert.deepEqual(U.projectKeyframeWorkflowPackageSourceIdentity(payload), { kind: "from-sketch", projectId: p.id, shotId: shot.id });
  assert.equal(
    Q.shotKeyframeLane(p, shot),
    null,
    "reconstructing a historical snapshot does not accept new artist direction",
  );
  /* tampering: the wrong fork, a missing second reference, a second selector off the cast's hash */
  const wrongFork = structuredClone(payload);
  wrongFork.package = { artifactId: "qwen-image-edit-2511-project-keyframe", expectedRevisionId: "qwen-image-edit-2511-project-keyframe@sha256:a307513d15c8bf13ad681c6d7f4b78eeccccd9c4951ba786d5676fa7ad48f9e7" };
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(wrongFork, { runId: RUN, projectId: p.id, shotId: shot.id }), /two-reference fork/);
  const noSecond = structuredClone(payload);
  noSecond.bindings = noSecond.bindings.filter((b) => b.slotId !== "secondReferenceImage");
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(noSecond, { runId: RUN, projectId: p.id, shotId: shot.id }), /seven slots/);
  const wrongSecond = structuredClone(payload);
  wrongSecond.bindings = wrongSecond.bindings.map((b) => (b.slotId === "secondReferenceImage" ? { ...b, value: "elsewhere.png" } : b));
  assert.throws(() => C.assertProjectKeyframeSketchWorkflowPackagePayload(wrongSecond, { runId: RUN, projectId: p.id, shotId: shot.id }), /derived from the cast's hash/);
  /* the plain creator is byte-identical to the facts on a shot it accepts */
  const S = await import("@/lib/projects/project-keyframe-workflow-package-snapshot");
  const uncast = project();
  assert.deepEqual(S.createProjectKeyframeWorkflowPackageSourceSnapshot(uncast, uncast.shots[0]), S.createProjectKeyframeWorkflowPackageSourceFacts(uncast, uncast.shots[0]), "one computation of the facts, two gates");
  assert.throws(() => S.createProjectKeyframeWorkflowPackageSourceSnapshot(p, shot), /cast/i, "the plain gate still refuses the cast shot");
});

test("Image 2 is the view the panel's framing asks for: side for a profile, back for a turned-away panel, the full body for a wide one; a missing frozen view falls back to the identity source", async () => {
  /*
   * The owner, on the first cast stills (2026-09-04): "the char when it was
   * created didn't have the other views... they all look flat and the 3 shot
   * is side [wrong]." The views ride on the frozen descriptor with their
   * reviewed-adoption hashes; without one, the headshot stands in as before.
   */
  const VIEWS = {
    body: { ref: { filename: "body.png", subfolder: "character-library/c1", type: "output" }, sha256: "1".repeat(64), byteLength: 1001 },
    side: { ref: { filename: "side.png", subfolder: "character-library/c1", type: "output" }, sha256: "2".repeat(64), byteLength: 1002 },
    back: { ref: { filename: "back.jpg", subfolder: "character-library/c1", type: "output" }, sha256: "3".repeat(64), byteLength: 1003 },
  };
  const framed = (picture, viewArtifacts = VIEWS) => {
    const p = castProject();
    p.storyboardBoard.panels[0] = { ...p.storyboardBoard.panels[0], ...picture };
    p.castDescriptors.c1 = { ...p.castDescriptors.c1, viewArtifacts };
    return p;
  };
  const cases = [
    [{ subjectPosture: "profile", shotSize: "close" }, "side"],
    [{ subjectPosture: "away", shotSize: "wide" }, "back"],
    [{ subjectPosture: "to-camera", shotSize: "wide" }, "body"],
    [{ subjectPosture: "three-quarter", shotSize: "full" }, "body"],
    [{ subjectPosture: "to-camera", shotSize: "medium" }, "body"],
    [{ subjectPosture: "to-camera", shotSize: "close" }, "headshot"],
    [{ subjectPosture: "unset", shotSize: "detail" }, "headshot"],
  ];
  for (const [picture, view] of cases) {
    const p = framed(picture);
    const cast = P.projectKeyframeSketchCast(p, p.shots[0]);
    assert.equal(cast.view, view, `${JSON.stringify(picture)} -> ${view}`);
    const expected = view === "headshot" ? { ref: ZERO_ARTIFACT.ref, sha256: ZERO_ARTIFACT.artifactSha256, byteLength: ZERO_ARTIFACT.byteLength } : VIEWS[view];
    assert.deepEqual({ ref: cast.ref, sha256: cast.sha256, byteLength: cast.byteLength }, expected, `${view}: the frozen bytes of that view`);
    const source = C.createProjectKeyframeSketchSourceSnapshot(p, p.shots[0]);
    assert.equal(source.castReference.view, view);
    assert.equal(source.castReference.sha256, expected.sha256);
    assert.equal(source.castReference.extension, view === "back" ? "jpg" : "png");
    const sentence = { side: "in profile", back: "from behind", body: "full length, facing the camera", headshot: "in a close portrait" }[view];
    assert.match(source.instruction, new RegExp(`Image 2 shows this being ${sentence}\\.`), `${view}: the instruction says how Image 2 shows the being`);
  }
  /* the wanted view is not frozen: the identity source stands in, as before the turnaround existed */
  const missing = framed({ subjectPosture: "profile", shotSize: "close" }, { body: VIEWS.body });
  assert.equal(P.projectKeyframeSketchCast(missing, missing.shots[0]).view, "headshot");
  assert.equal(P.projectKeyframeSketchWantedView({ subjectPosture: "profile", shotSize: "close" }), "side");
  assert.equal(P.projectKeyframeSketchWantedView(null), null);
  /*
   * A v3 record written BEFORE the view key existed still reads, and hashes
   * exactly as stored: run b098df36 sat held for an hour, re-claimed by every
   * worker generation, because the exact-key check refused its own record and
   * blocked the queue behind it. A key added within a version is optional on
   * read; creation always writes it.
   */
  const source = C.createProjectKeyframeSketchSourceSnapshot(framed({ subjectPosture: "profile", shotSize: "close" }), framed({}).shots[0]);
  const { view: _v, ...noView } = source.castReference;
  const before = C.parseProjectKeyframeSketchSourceSnapshot({ ...source, castReference: noView });
  assert.equal(Object.hasOwn(before.castReference, "view"), false, "read as stored: no view key is added");
  assert.equal(C.projectKeyframeSketchWorkflowPackageSourceSha256({ ...source, castReference: noView }), C.projectKeyframeSketchWorkflowPackageSourceSha256(before), "and its CAS token is the one the receipt carries");
  assert.notEqual(C.projectKeyframeSketchWorkflowPackageSourceSha256(before), C.projectKeyframeSketchWorkflowPackageSourceSha256(source), "a record with the view is a different source");
  assert.ok(Object.hasOwn(source.castReference, "view"), "a new record always carries it");
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...source, castReference: { ...noView, extra: 1 } }), /unexpected keys/);
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...source, castReference: { ...source.castReference, view: "hat" } }), /not a complete hash-bound/);
  /* the freeze: a view is offered to the lane only with its reviewed-adoption provenance */
  const store = await import("@/lib/projects/store");
  const provenance = (sha, bytes) => ({ version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "a", runId: "r", candidateId: "c", acceptanceId: "x", outputCandidateSha256: sha, outputReceiptEventId: "e", artifactSha256: sha, byteLength: bytes, humanReviewEventId: "h", adopterId: "owner", adoptedAt: "2026-09-04T00:00:00.000Z" });
  const character = { views: { body: VIEWS.body.ref, side: VIEWS.side.ref, back: VIEWS.back.ref, headshot: ZERO_ARTIFACT.ref }, viewProvenance: { body: provenance(VIEWS.body.sha256, VIEWS.body.byteLength), side: provenance(VIEWS.side.sha256, VIEWS.side.byteLength) } };
  assert.deepEqual(store.characterViewArtifacts(character), { body: VIEWS.body, side: VIEWS.side }, "back has a ref but no provenance: an upload, not offered as Run-input bytes");
  assert.deepEqual(store.characterViewArtifacts({ views: {}, viewProvenance: {} }), {});
  const bodyBound = {
    ref: VIEWS.body.ref, artifactId: `sha256:${VIEWS.body.sha256}`, artifactSha256: VIEWS.body.sha256,
    byteLength: VIEWS.body.byteLength, provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: "2026-09-04T00:00:00.000Z",
  };
  assert.deepEqual(
    store.characterViewArtifacts({ views: { body: VIEWS.body.ref }, viewProvenance: {}, sourceArtifact: bodyBound }),
    { body: VIEWS.body },
    "identity bound to an uploaded Full Body is offered as Run-input bytes",
  );
});

/*
 * v4 (2026-09-05): THE SUBJECT IN THE ARTIST'S WORDS. Every still so far
 * kept the sketch's human legs because nothing in the instruction said "a
 * tail of cyan ribbons, no feet": the drawing had legs, Image 2 was a
 * headshot, and the model's habit filled the rest. The view recipes learned
 * it first (#134); now the still carries the frozen descriptor's description
 * with the same lead, so one idiom reaches the model from every lane.
 *
 * v5 (2026-09-05, 04:50): THE WORDS DECIDE THE BODY. Five v4 stills measured
 * "keep Image 1's forms" against the words: the pencil sketch is a human
 * silhouette with legs, and four stills kept them with the words present and
 * the Full Body as Image 2. Same keys; one more sentence; a v4 record reads
 * and binds what it stored. Every rule below was broken on purpose and
 * watched fail.
 */
test("v5: the cast member's own description rides in the instruction and decides the body; a v4 and a v3 record still read; the shapes are exact", async () => {
  const p = castProject();
  p.castDescriptors.c1 = { ...p.castDescriptors.c1, description: "  Below the hips the body dissolves   into a tail of cyan ribbons, no feet.\n" };
  p.storyboardBoard.styleContract = { version: 3, world: "a signal cosmos where the ocean is rings of light, never water", staging: "", light: "the light comes from the rings", filmLook: "neon", tags: "Neon Steelwave", styleTags: "" };
  const shot = p.shots[0];
  const source = C.createProjectKeyframeSketchSourceSnapshot(p, shot);
  assert.equal(source.version, 5);
  assert.equal(source.castDescription, "Below the hips the body dissolves into a tail of cyan ribbons, no feet.", "trimmed, single-spaced: as the instruction carries it");
  assert.match(source.instruction, /from Image 2 exactly, at Image 1's pose, place and scale\. Image 2 shows this being in a close portrait\. Image 1 keeps the world: its void, rings, field and light\. Image 2 is only the being\. The subject, in the artist's words: Below the hips the body dissolves into a tail of cyan ribbons, no feet\. Where these words and the drawing disagree about what the subject's own body is made of and how it ends, the words decide: build the body as they describe it\. They do not change the drawing's pose, place, scale or which way it faces\. THE WORLD:/, "the words follow the Image 2 sentence, decide the body material not the pose, and precede the world");
  const payload = C.createProjectKeyframeSketchWorkflowPackagePayload({ runId: RUN, source, promptAuthorship: await resolvePromptAuthorshipEvidence(p.id, shot), artifact: ARTIFACT });
  assert.equal(payload.recipe.version, "5");
  assert.equal(Object.fromEntries(payload.bindings.map((b) => [b.slotId, b.value])).prompt, source.instruction, "the bound prompt is the v5 instruction");
  assert.deepEqual(C.parseProjectKeyframeSketchSourceSnapshot(structuredClone(source)), source);

  /* no words on the record: null, and no clause */
  const bare = castProject();
  bare.castDescriptors.c1 = { ...bare.castDescriptors.c1, description: "   " };
  const bareSource = C.createProjectKeyframeSketchSourceSnapshot(bare, bare.shots[0]);
  assert.equal(bareSource.castDescription, null);
  assert.doesNotMatch(bareSource.instruction, /in the artist's words/);
  /* an uncast shot: null, no clause, and a stored description with no cast is refused */
  const uncast = project();
  const uncastSource = C.createProjectKeyframeSketchSourceSnapshot(uncast, uncast.shots[0]);
  assert.equal(uncastSource.castReference, null);
  assert.equal(uncastSource.castDescription, null);
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...uncastSource, castDescription: "a wisp" }), /cast description with no cast/);

  /* a v4 record: the same keys, the instruction it stored (without the deciding sentence), read and bound as stored */
  const v4Instruction = source.instruction.replace(" Where these words and the drawing disagree about what the subject's own body is made of and how it ends, the words decide: build the body as they describe it. They do not change the drawing's pose, place, scale or which way it faces.", "");
  assert.notEqual(v4Instruction, source.instruction);
  const parsedV4 = C.parseProjectKeyframeSketchSourceSnapshot({ ...source, version: 4, instruction: v4Instruction });
  assert.equal(parsedV4.version, 4);
  assert.equal(parsedV4.castDescription, source.castDescription, "a v4 record keeps its words");
  assert.equal(C.projectKeyframeSketchRecipeVersionOf(parsedV4), "4");
  assert.equal(C.projectKeyframeSketchBoundPrompt(parsedV4), v4Instruction, "and binds the instruction it stored, never a recomposed one");

  /* the shapes are exact: a v5 without its key, a description not stored as the compose reads it, a v3 record with the key */
  const { castDescription: _dropped, ...noKey } = source;
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot(noKey), /unexpected keys/, "a v5 record carries its description key, null or not");
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...source, castDescription: "  Below the hips" }), /not stored as the instruction carries it/);
  const v3 = { ...noKey, version: 3 };
  const parsedV3 = C.parseProjectKeyframeSketchSourceSnapshot(v3);
  assert.equal(parsedV3.version, 3);
  assert.equal(Object.hasOwn(parsedV3, "castDescription"), false, "a v3 record reads without the key");
  assert.equal(C.projectKeyframeSketchRecipeVersionOf(parsedV3), "3");
  assert.equal(C.projectKeyframeSketchBoundPrompt(parsedV3), source.instruction, "and binds the instruction it stored");
  assert.throws(() => C.parseProjectKeyframeSketchSourceSnapshot({ ...v3, castDescription: null }), /unexpected keys/, "a v3 record carries no description key");
  assert.deepEqual([...C.PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS], ["1", "2", "3", "4", "5"]);
});

test("#135: Image 2 takes style, words decide body material not pose, finish is data, no recipe bump", async () => {
  const p = castProject();
  p.castDescriptors.c1 = { ...p.castDescriptors.c1, description: "a tail of cyan ribbons, no feet" };
  const source = C.createProjectKeyframeSketchSourceSnapshot(p, p.shots[0]);
  assert.equal(source.version, 5, "composer text is not a source-version bump");
  assert.equal(C.PROJECT_KEYFRAME_SKETCH_SOURCE_VERSION, 5);
  assert.match(source.instruction, /its colours and the way the being itself is drawn from Image 2 exactly/);
  assert.match(source.instruction, /Image 1 keeps the world: its void, rings, field and light\. Image 2 is only the being\./);
  assert.match(source.instruction, /what the subject's own body is made of and how it ends/);
  assert.match(source.instruction, /They do not change the drawing's pose, place, scale or which way it faces/);
  assert.doesNotMatch(source.instruction, /as: /);
  assert.match(source.instruction, /^Finish this drawing as one frame of the film\. Keep everything in Image 1/);

  p.storyboardBoard.styleContract = {
    version: 3, world: "", staging: "", light: "", filmLook: "", tags: "", styleTags: "", finish: "anime-cel",
  };
  const finished = C.createProjectKeyframeSketchSourceSnapshot(p, p.shots[0]);
  assert.match(finished.instruction, /^Finish this drawing as one frame of the film, as: flat cel-shaded anime illustration/);
  assert.notEqual(
    C.projectKeyframeSketchWorkflowPackageSourceSha256(source),
    C.projectKeyframeSketchWorkflowPackageSourceSha256(finished),
    "a finish token is inside the still's CAS",
  );

  const current = C.projectKeyframeSketchCurrentInstructionSha256(p, p.shots[0]);
  const previous = C.projectKeyframeSketchCurrentInstructionSha256(
    { ...p, storyboardBoard: { ...p.storyboardBoard, styleContract: { ...p.storyboardBoard.styleContract, finish: "unset" } } },
    p.shots[0],
  );
  assert.ok(current);
  assert.notEqual(current, previous, "finish moves the instruction SHA");
  const lineage = { panelId: "p1", ref: ART.ref, runId: ART.runId, sourceSha256: ART.sourceSha256 };
  const still = { filename: "still.png", subfolder: "k", type: "output" };
  p.shots[0] = {
    ...p.shots[0],
    keyframe: still,
    keyframeSketch: lineage,
    keyframeFromSketchInstructionSha256: previous,
  };
  assert.equal(C.fromSketchStillIsStale(p, p.shots[0]), true, "a still adopted under the old instruction is stale");
  assert.equal(
    C.projectKeyframeSketchCurrentInstructionSha256(p, p.shots[0]),
    current,
    "adopting a still does not move the instruction SHA (priorMedia is not in it)",
  );
  p.shots[0] = { ...p.shots[0], keyframeFromSketchInstructionSha256: current };
  assert.equal(C.fromSketchStillIsStale(p, p.shots[0]), false);
  const legacyShot = { ...p.shots[0], keyframeFromSketchInstructionSha256: undefined };
  assert.equal(C.fromSketchStillIsStale(p, legacyShot), false, "a still with no stored sha is not guessed stale");
  assert.deepEqual(
    [...C.staleFromSketchStillShotIds({
      ...p,
      shots: [
        { ...p.shots[0], id: "stale", keyframeFromSketchInstructionSha256: previous },
        p.shots[0],
        { ...p.shots[0], id: "legacy", keyframeFromSketchInstructionSha256: undefined },
      ],
    })],
    ["stale"],
  );
});
