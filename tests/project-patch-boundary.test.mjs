import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

import { pickProjectEdit } from "@/lib/projects/contracts";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";
import {
  LTX_VIDEO_ONLY_RETIRED,
  validateCreateProjectInput,
  validateProjectPatch,
} from "@/lib/projects/validate";

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-project-patch-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = storeDir;
const { createProject, getProject, updateProject } = await import("@/lib/projects/store");

register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  }
`)}`);
const { PATCH } = await import("../app/api/projects/[projectId]/route.ts");

async function publicPatch(projectId, body) {
  return PATCH(new Request(`http://localhost/api/projects/${projectId}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId }) });
}

function idleQueue(context) {
  // The real maintenance gate reads the queue; it must never contact live Comfy.
  context.mock.method(globalThis, "fetch", async url => {
    assert.ok(String(url).endsWith("/queue"), `unexpected request: ${url}`);
    return Response.json({ queue_running: [], queue_pending: [] });
  });
}

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(storeDir, { recursive: true, force: true });
});

test("public project edits whitelist configuration fields and preserve their exact values", () => {
  const exact = "  a night piece\r\nwith warm practicals\t ";
  assert.deepEqual(
    pickProjectEdit({
      songTitle: exact,
      name: "Project",
      id: "forged-id",
      slug: "forged-slug",
      shots: [{ id: "forged-shot" }],
      createdAt: "forged-time",
      updatedAt: "forged-time",
      width: 9_999,
      height: 9_999,
      promptId: "forged-owner",
    }),
    { name: "Project", songTitle: exact },
  );
});

test("THE THREE PLANNING NOTES ARE NOT PATCHABLE, because editing one throws away a keyframe", () => {
  /*
   * `mood`, `colorWorld` and `visualRule` ride inside `planningFacts` on the
   * keyframe SOURCE SNAPSHOT, so they sit in the source digest -- and they bind
   * no slot, verified by walking all 384 bindings across the 65 stored payloads,
   * where the text appears zero times. So editing one moves the source SHA for
   * an identical rawPrompt, seed, raster and frozen character authority.
   *
   * That digest is a live CAS gate. Executed with a no-edit control: queue a
   * conditioned keyframe, let it settle as a reviewable candidate, edit ONLY
   * the mood, adopt -- the control adopts, the treatment returns `diverged`,
   * and the approved keyframe is never adopted. Mid-render the same edit makes
   * the worker discard a finished ~190-second render as a terminal failure.
   *
   * The fix is immutability rather than unhashing: the receipt recording what
   * the producer said at setup is CORRECT, and is the same argument #57 used to
   * keep `projectItemIds` as a snapshot constant. Unhashing would instead make
   * 65 payloads, 65 receipts, 33 trace events and 7 adoptions unreproducible,
   * for a capability nothing offers -- no UI writes these three after creation.
   */
  for (const field of ["mood", "colorWorld", "visualRule"]) {
    assert.deepEqual(
      pickProjectEdit({ name: "Project", [field]: "something new" }),
      { name: "Project" },
      `${field} must be dropped from a patch, not stored`,
    );
  }

  /*
   * CREATION still takes them, and still validates them. `validateProjectPatch`
   * serves both paths, so removing the fields from the patch type must not stop
   * the create path checking their text.
   */
  assert.equal(validateCreateProjectInput({ name: "P", mood: "patient, unhurried" }), null);
  assert.match(validateCreateProjectInput({ name: "P", mood: "bad\0mood" }), /control/i);
});

test("project prompt-source fields accept blank draft text but reject unsafe values", () => {
  for (const field of ["mood", "colorWorld", "visualRule", "customNegative"]) {
    assert.equal(validateProjectPatch({ [field]: "" }), null, field);
    assert.equal(validateProjectPatch({ [field]: "  exact\r\nbytes\t " }), null, field);
    assert.match(validateProjectPatch({ [field]: 42 }), /string/i, field);
    assert.match(validateProjectPatch({ [field]: "bad\0text" }), /control/i, field);
    assert.match(validateProjectPatch({ [field]: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) }), new RegExp(String(PROMPT_TEXT_MAX_LENGTH)), field);
  }
});

test("project creation validates every public field before persistence", () => {
  assert.equal(
    validateCreateProjectInput({
      name: "Project",
      kind: "visual",
      targetDurationSeconds: 60,
      songTitle: "Title",
      genre: "electronic",
      mood: "  exact\r\nbytes\t ",
      colorWorld: "cyan and amber",
      visualRule: "continuous movement",
      aspect: "16:9",
      fps: 24,
      defaultDurationSeconds: 8,
      defaultMode: "i2v",
      negativePreset: "abstract",
      customNegative: "",
      promptEnhance: false,
      renderQuality: "draft",
    }),
    null,
  );
  assert.match(validateCreateProjectInput(null), /object/i);
  assert.match(validateCreateProjectInput([]), /object/i);
  assert.match(validateCreateProjectInput({ name: 42 }), /name/i);
  assert.match(validateCreateProjectInput({ name: "Project", mood: "bad\0mood" }), /control/i);
  assert.match(validateCreateProjectInput({ name: "Project", promptEnhance: "yes" }), /boolean/i);
  assert.match(validateCreateProjectInput({ name: "Project", aspect: "cinemascope" }), /aspect/i);
  assert.match(validateCreateProjectInput({ name: "Project", kind: "podcast" }), /kind/i);
});

test("project PATCH validates routing selectors and non-prompt text types", () => {
  assert.match(validateProjectPatch({ songTitle: 42 }), /songTitle/i);
  assert.match(validateProjectPatch({ genre: [] }), /genre/i);
  assert.match(validateProjectPatch({ promptEnhance: "yes" }), /boolean/i);
  assert.match(validateProjectPatch({ keyframeEngine: "mystery" }), /keyframeEngine/i);
  assert.equal(validateProjectPatch({ ltxAudioDefault: "maybe" }), LTX_VIDEO_ONLY_RETIRED);
});

/*
 * THE VIDEO-ONLY SWITCH IS RETIRED (owner decision A, 2026-11-23). `Shot.ltxAudio` and `Project.ltxAudioDefault` changed
 * no render (no compiler read them) and their reader defaulted to video-only, so either value can only mislead: every
 * clip keeps its generated sound, and the cut decides what the film carries. Both routes still pass the fields to the
 * validator, so a PATCH naming one is refused by name and writes nothing, rather than stored or silently dropped.
 */
test("a PATCH that names the retired video-only switch is refused in words at both routes and writes nothing", async context => {
  /* Refused before any fence is asked; were it not, the fence reads the queue and must never reach live Comfy. */
  idleQueue(context);
  const { addShot } = await import("@/lib/projects/store");
  const { PATCH: shotPatch } = await import("../app/api/projects/[projectId]/shots/[shotId]/route.ts");
  const project = await createProject({ name: "Video-only retired" });
  const shot = await addShot(project.id, { label: "Keeps its sound" });
  const before = await getProject(project.id);
  for (const value of ["off", "generate"]) {
    const projectAnswer = await publicPatch(project.id, { name: "Unchanged", ltxAudioDefault: value });
    assert.equal(projectAnswer.status, 400, `ltxAudioDefault ${value} is refused`);
    assert.deepEqual(await projectAnswer.json(), { error: LTX_VIDEO_ONLY_RETIRED });
    const shotAnswer = await shotPatch(new Request(`http://localhost/api/projects/${project.id}/shots/${shot.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: "Unchanged", ltxAudio: value }),
    }), { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) });
    assert.equal(shotAnswer.status, 400, `ltxAudio ${value} is refused`);
    assert.deepEqual(await shotAnswer.json(), { error: LTX_VIDEO_ONLY_RETIRED });
  }
  assert.equal(LTX_VIDEO_ONLY_RETIRED, "Video-only is retired: every clip keeps the sound LTX made. Mute a clip's sound in the cut, on A1.");
  assert.deepEqual(await getProject(project.id), before, "nothing was written, the other edits in those patches included");
});

test("project duration uses one ten-minute boundary across create and patch", async () => {
  assert.equal(validateCreateProjectInput({ name: "Long form", kind: "visual", targetDurationSeconds: 600 }), null);
  assert.equal(validateProjectPatch({ targetDurationSeconds: 600 }), null);
  assert.match(validateCreateProjectInput({ name: "Too long", kind: "visual", targetDurationSeconds: 601 }), /600/);
  assert.match(validateProjectPatch({ targetDurationSeconds: 601 }), /600/);
  const project = await createProject({ name: "Ten minute project", kind: "visual", targetDurationSeconds: 600 });
  assert.equal(project.targetDurationSeconds, 600);
});

test("the public project PATCH route drops nonpublic fields before storage", async context => {
  idleQueue(context);
  const { addShot } = await import("@/lib/projects/store");
  const created = await createProject({ name: "Public boundary", mood: "Original mood" });
  await addShot(created.id, { label: "Preserved shot" });
  const before = await getProject(created.id);
  const exact = "  accepted title\r\nwith exact bytes\t ";
  const response = await publicPatch(before.id, {
    name: "Public edit", songTitle: exact,
    id: "forged-id", slug: "forged-slug", shots: [],
    createdAt: "forged-time", updatedAt: "forged-time", width: 9_999, height: 9_999,
    mood: "Replacement mood", colorWorld: "Replacement palette", visualRule: "Replacement rule",
    finalCut: { ref: { filename: "forged.mp4", subfolder: "", type: "output" } },
    promptId: "forged-owner", arbitraryField: "must not persist",
  });
  assert.equal(response.status, 200);
  const saved = await getProject(before.id);
  assert.ok(saved, "a public patch must preserve the project's original identity");
  assert.deepEqual(saved, { ...before, name: "Public edit", songTitle: exact, updatedAt: saved.updatedAt },
    "the route may persist only the public edits and its own timestamp");
  assert.notEqual(saved.updatedAt, "forged-time");
  assert.deepEqual((await response.json()).project, saved, "the response must reflect the stored boundary");
});

test("the public project PATCH route filters before validating and refuses invalid public values", async context => {
  idleQueue(context);
  const project = await createProject({ name: "Validation boundary", mood: "Original mood" });
  const response = await publicPatch(project.id, { name: "Allowed edit", mood: "ignored\0poison" });
  assert.equal(response.status, 200, "an excluded planning field must not reach the patch validator");
  const saved = await getProject(project.id);
  assert.equal(saved.name, "Allowed edit");
  assert.equal(saved.mood, "Original mood");

  const invalid = await publicPatch(project.id, { songTitle: 42, mood: "ignored\0poison" });
  assert.equal(invalid.status, 400, "an accepted field must still be validated at the route");
  assert.match((await invalid.json()).error, /songTitle/i);
  assert.deepEqual(await getProject(project.id), saved, "a rejected public edit must not write anything");
});

test("project store preserves safe source bytes and rejects unsafe direct patches", async () => {
  const project = await createProject({ name: "Project source boundary" });
  const exact = "  cyan practicals\r\nrestrained gold\t ";
  await updateProject(project.id, { colorWorld: exact });
  assert.equal((await getProject(project.id)).colorWorld, exact);

  await assert.rejects(
    () => updateProject(project.id, { visualRule: "bad\0rule" }),
    /control/i,
  );
  await assert.rejects(
    () => updateProject(project.id, { customNegative: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) }),
    new RegExp(String(PROMPT_TEXT_MAX_LENGTH)),
  );
});

test("project creation preserves prompt-source bytes and rejects unsafe direct input", async () => {
  const exact = "  cyan practicals\r\nrestrained gold\t ";
  const project = await createProject({
    name: "Create source boundary",
    mood: exact,
  });
  assert.equal((await getProject(project.id)).mood, exact);

  await assert.rejects(
    () => createProject({ name: "Unsafe source", mood: "bad\0mood" }),
    /control/i,
  );
  await assert.rejects(
    () => createProject({ name: "Unsafe selector", promptEnhance: "yes" }),
    /boolean/i,
  );
});

test("changing aspect or fps carries onto existing shots, except in-flight ones", async () => {
  const { addShot } = await import("@/lib/projects/store");
  const project = await createProject({ name: "geometry propagation", aspect: "16:9" });
  await addShot(project.id, { label: "A" });
  await addShot(project.id, { label: "B" });

  const before = await getProject(project.id);
  assert.equal(before.shots[0].width, 1920, "shots start on the project canvas");
  assert.equal(before.shots[0].height, 1088);

  // Mark one shot as mid-render. Its geometry is bound into an admitted snapshot
  // and re-checked at settlement, so rewriting it would make a correct Run fail
  // its own drift check.
  const store = await import("@/lib/projects/store");
  await store.updateShot(project.id, before.shots[1].id, { status: "rendering" });

  /*
   * FPS RATHER THAN ASPECT, because the product now renders 16:9 only and a
   * patch to another canvas is refused. The propagation rule is unchanged and
   * is what this test is for: a project-level geometry change must reach the
   * shots that already exist, EXCEPT the ones mid-render, whose geometry is
   * bound into an admitted snapshot and re-checked at settlement.
   *
   * The rule used to be exercised through aspect because that was the most
   * visible geometry field. It is exercised through fps now, which the lane
   * submits and which can still change; when another canvas ships, the aspect
   * half comes back here unchanged.
   */
  await updateProject(project.id, { fps: 30 });
  const after = await getProject(project.id);
  const idle = after.shots.find((s) => s.label === "A");
  const busy = after.shots.find((s) => s.label === "B");

  // The whole point: this used to update the project only, leaving every existing
  // shot rendering the old geometry forever with no surface able to fix it.
  assert.equal(idle.fps, 30, "idle shot follows the new frame rate, which is what the lane submits");
  assert.equal(idle.width, 1920, "and keeps the one canvas this product renders");
  assert.equal(idle.height, 1088);

  assert.equal(busy.fps, 24, "an in-flight shot keeps its admitted geometry");
  assert.equal(busy.width, 1920);
  assert.equal(busy.height, 1088);

  /* And the canvas itself is locked, refused rather than silently coerced. */
  await assert.rejects(
    () => updateProject(project.id, { aspect: "9:16" }),
    /aspect/i,
    "a canvas this product does not render must be refused",
  );
});

test("creation invents no creative identity, and the negative follows the cast answer", async () => {
  /*
   * A piece the producer did not describe must have no description.
   *
   * `createProject` used to stamp a genre of "deep house / cinematic
   * electronic", a "midnight ocean ... electric cyan and violet-magenta"
   * palette and an atmospheric mood onto every project, because the creation
   * wizard sends none of those fields. They were not inert: the workspace
   * header and dashboard card PRINT them as the piece's identity with no editor
   * anywhere in the app, and the storyboard drafter receives them in a brief
   * headed "Honor every field in the brief exactly (mood/color/rule ... are
   * LOCKED)". A noir film introduced itself as an untitled deep-house track and
   * drafted electric-cyan scenes.
   */
  const bare = await createProject({ name: "undescribed piece", kind: "visual" });
  assert.equal(bare.genre, "", "no invented genre");
  assert.equal(bare.mood, "", "no invented mood");
  assert.equal(bare.colorWorld, "", "no invented palette");
  assert.equal(bare.visualRule, "", "no invented visual rule");

  // What the producer DOES write still lands untouched.
  const described = await createProject({
    name: "described piece",
    kind: "visual",
    mood: "cold, procedural",
    colorWorld: "sodium amber on wet asphalt",
  });
  assert.equal(described.mood, "cold, procedural");
  assert.equal(described.colorWorld, "sodium amber on wet asphalt");

  /*
   * The negative preset follows the one answer the creation screen actually
   * asks for. "abstract" negates "people, person, human, man, woman, face,
   * portrait ... performer, singer, dancer", so answering "People" and then
   * storing it is a direct contradiction -- harmless only while the guarded lane
   * runs CFGGuider at cfg 1, which is a property of the sampler and not a
   * guarantee.
   */
  const { negativeNegatesPeople, resolveNegative } = await import("@/lib/projects/presets");
  const people = await createProject({ name: "with people", kind: "visual", castPolicy: "single" });
  assert.equal(people.negativePreset, "performance");
  assert.equal(
    negativeNegatesPeople(resolveNegative(people.negativePreset, people.customNegative)),
    false,
    "a piece that holds people must not ship a negative prompt forbidding them",
  );

  /*
   * EVERY POLICY THAT HOLDS PEOPLE, not just "single". This asserted single and
   * none only, and `ensemble` -- added by #69 the day after this line was
   * written -- broke the invariant the assertion above states, untested.
   * Answering "Two together", whose card reads "Two characters can share a shot,
   * each holding their own face", stored the negative that forbids people, and
   * every cast shot in that piece then raised a banner saying so.
   *
   * Driven off CAST_POLICY_LIMIT rather than a list, so a policy added later
   * fails here on the day it is added.
   */
  const { CAST_POLICY_LIMIT } = await import("@/lib/projects/cast-policy");
  for (const [policy, limit] of Object.entries(CAST_POLICY_LIMIT)) {
    const piece = await createProject({ name: `policy ${policy}`, kind: "visual", castPolicy: policy });
    const negatesPeople = negativeNegatesPeople(
      resolveNegative(piece.negativePreset, piece.customNegative),
    );
    assert.equal(
      negatesPeople,
      limit === 0,
      `castPolicy "${policy}" (limit ${limit}) stored "${piece.negativePreset}", whose negative `
        + `${negatesPeople ? "forbids" : "allows"} people -- a policy that holds people must not `
        + "ship a negative forbidding them",
    );
  }

  const silent = await createProject({ name: "no people", kind: "visual", castPolicy: "none" });
  assert.equal(silent.negativePreset, "abstract", "a silent visual piece keeps the people-blocking negative");

  // An explicit choice still wins over both arms.
  const explicit = await createProject({
    name: "explicit negative", kind: "visual", castPolicy: "single", negativePreset: "abstract",
  });
  assert.equal(explicit.negativePreset, "abstract");
});

/**
 * AN UNKNOWN LOOK MUST BE A 400 WITH A SENTENCE, NOT A BARE 500.
 *
 * `createProject` throws on an unknown catalog id, and that throw stays as the
 * last line of defence for any caller that skips this validator. But
 * `POST /api/projects` has no try/catch, so relying on the throw ALONE answered
 * a stale id with HTTP 500 and an empty body -- and the creation form renders
 * `error` from the response, so the producer saw a failure with nothing in it.
 *
 * Found by posting to the running dev server, not by reading the route. The
 * store test asserts the throw; this asserts the producer gets told.
 */
test("an unknown look is refused by the validator, in the producer's words", () => {
  const message = validateCreateProjectInput({ name: "A piece", styleCatalogId: "no-such-look" });
  assert.match(message, /not a look this studio offers/);
  assert.match(message, /no-such-look/, "name the id that was sent");

  assert.equal(
    validateCreateProjectInput({ name: "A piece", styleCatalogId: "signal-noir" }), null,
    "a real look passes",
  );
  assert.equal(
    validateCreateProjectInput({ name: "A piece", styleCatalogId: "" }), null,
    "empty means decide in the board, which is a real answer",
  );
  assert.equal(
    validateCreateProjectInput({ name: "A piece" }), null,
    "absent is unchanged from before looks existed",
  );
  assert.match(
    validateCreateProjectInput({ name: "A piece", styleCatalogId: 7 }), /must be a named entry/,
  );
});

test("A GRADE WRITTEN WITH NO LOOK IS STILL STORED, AND REACHES THE BOARD", async () => {
  /*
   * "Decide in the board" is an offered card, and in that exact state the grade
   * box's own hint reads "Pick a look above, or write the grade yourself". A
   * producer who did both got HTTP 201 and their text stored NOWHERE -- no
   * contract, no catalog id, colorWorld empty -- because the whole
   * styleCatalogId/styleContract pair was written only when a look was locked.
   * The board then seeded no contract, its "The look" stage blocked with "The
   * board has no style contract, so every panel reads as its own film", and the
   * producer retyped the grade they had already written. Nothing said it was
   * dropped.
   *
   * `filmLook` is the one colour field that composes -- into every keyframe and
   * into a sketch on any medium that is not graphite -- so carrying it alone is
   * strictly better than nothing.
   */
  const grade = "Sodium orange against wet black asphalt, every highlight blown.";
  const deferred = await createProject({
    name: "look decided later",
    kind: "visual",
    castPolicy: "single",
    filmLook: grade,
  });

  assert.equal(deferred.styleContract?.filmLook, grade, "the grade must be stored");
  assert.equal(
    deferred.styleCatalogId,
    undefined,
    "deferring the look stays deferred -- no catalog id is invented",
  );
  // The three SKETCH fields stay empty, so a graphite board composes exactly
  // what it did before contracts existed.
  for (const key of ["world", "staging", "light"])
    assert.equal(deferred.styleContract[key], "", `${key} must stay empty`);

  // And it must reach the board, which is the whole point.
  const { getProject, createStoryboardBoard } = await import("@/lib/projects/store");
  await createStoryboardBoard(deferred.id, "A board");
  const withBoard = await getProject(deferred.id);
  assert.equal(
    withBoard.storyboardBoard.styleContract?.filmLook,
    grade,
    "the board must seed the grade, or the producer retypes it",
  );

  // A piece with neither a look nor a grade still writes no contract at all, so
  // it stays byte-identical to one created before looks existed.
  const bare = await createProject({ name: "no look no grade", kind: "visual", castPolicy: "single" });
  assert.equal(bare.styleContract, undefined);
  assert.equal(bare.styleCatalogId, undefined);
});
