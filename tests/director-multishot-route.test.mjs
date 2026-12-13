/**
 * "SHOOT SHOTS N AND M AS ONE TAKE", ASKED IN THE DIRECTOR'S CONVERSATION (owner, 2026-12-10: "wire it into the director
 * chat"). The closed parser reads the shots by the numbers the Editor shows, before any model; the reply carries the plan
 * the Editor's card makes (the shots' own clip words joined by the cut sentence, each still and its frame, the length),
 * and nothing is queued or chosen by the turn: only the card's press queues the take. A plan that cannot be made is
 * answered in the planner's own words, naming the shot.
 *
 * The store's shots carry no Film metadata (a Film's comes from its board), so the store's reads are wrapped to add it
 * for this file's projects only.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const realStore = await import("@/lib/projects/store");
const FILM = "Multishot chat";
const asFilm = (project) => project && project.name.startsWith(FILM) ? { ...project, shots: project.shots.map((shot) => ({ ...shot, film: { version: 1 } })) } : project;
mock.module("@/lib/projects/store", { namedExports: {
  ...realStore,
  getProject: async (...args) => asFilm(await realStore.getProject(...args)),
  getProjectReadOnly: async (...args) => asFilm(await realStore.getProjectReadOnly(...args)),
} });
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const commands = await import("@/lib/director/multishot-commands");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { cockpitDb } = await import("@/lib/server/sqlite");

const request = (body) => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try { return await fn(); } finally {
    if (previous === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE; else process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

/** Five shots: 1-4 in Scene 2 (4 s each), 5 in Scene 3; each with a still on disk. */
async function film() {
  const project = await realStore.createProject({ name: `${FILM} ${randomUUID().slice(0, 6)}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const ids = [];
  for (let i = 1; i <= 5; i += 1) {
    const shot = await realStore.addShot(project.id, { label: `Beat ${i}`, prompt: `Still words ${i}.`, motionPrompt: `She crosses to door ${i}.`,
      sceneNumber: i <= 4 ? 2 : 3, durationSeconds: 4, fps: 24 });
    const ref = { filename: `${shot.id}_still_00001_.png`, subfolder: "img/multishot-chat-test", type: "output" };
    await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
    await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), `still ${i}`);
    await realStore.updateShot(project.id, shot.id, { keyframe: ref, status: "completed" });
    ids.push(shot.id);
  }
  return { projectId: project.id, ids, context: { params: Promise.resolve({ projectId: project.id }) } };
}

/** No model, no ComfyUI: every outside call is counted and refused. */
function sealed(context) {
  const outside = [];
  context.mock.method(globalThis, "fetch", async (url) => {
    outside.push(String(url));
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error(`the isolated multi-shot turn cannot call ${url}`);
  });
  return outside;
}

const jobsOf = (projectId) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(projectId).n;
const ask = async (f, text, extra = {}) => {
  const response = await POST(request({ text, shotId: null, requestId: randomUUID(), ...extra }), f.context);
  return { status: response.status, body: await response.json() };
};

test("typed words: a request names the shots (as the Editor numbers them); wondering, refusing and other operations are not read", () => {
  for (const text of ["Shoot shots 1 and 2 as one take.", "Can you render shots 3 to 4 in one take?", "please shoot shot 2 and shot 3 as a single take",
    "Let's make shots one and two as one multi-shot take", "Shoot this shot and the next as one take."]) {
    assert.equal(commands.directorMultishotRequested(text), true, text);
  }
  for (const text of ["Should I shoot shots 1 and 2 as one take?", "Don't shoot shots 1 and 2 as one take.", "What is a multi-shot take?",
    "Does shooting shots 1 and 2 as one take keep her face?", "Animate shot 3.", "Show me the cut.", "Render shot 2."]) {
    assert.equal(commands.directorMultishotRequested(text), false, text);
  }
  /* A Film built from its board counts its shots from index 0: "shot 1" is its first shot, as the Editor's 01. */
  const shots = [0, 1, 2, 3].map((index) => ({ id: `z${index}`, index }));
  const project = { kind: "visual", song: null, shots };
  assert.deepEqual(commands.typedDirectorMultishotCommand("Shoot shots 1 and 2 as one take.", project), { kind: "shoot-shots-as-one-take", shotIds: ["z0", "z1"] });
  assert.deepEqual(commands.typedDirectorMultishotCommand("Shoot shots 2-4 as one take.", project).shotIds, ["z1", "z2", "z3"]);
  assert.deepEqual(commands.typedDirectorMultishotCommand("Shoot shot 3 and the next as one take.", project).shotIds, ["z2", "z3"]);
  assert.deepEqual(commands.typedDirectorMultishotCommand("Shoot this shot and the next two as one take.", project, "z1").shotIds, ["z1", "z2", "z3"]);
  assert.throws(() => commands.typedDirectorMultishotCommand("Shoot shots 4 and 5 as one take.", project), /This film has no shot 05: its shots are numbered 01 to 04/);
  assert.throws(() => commands.typedDirectorMultishotCommand("Shoot these as one take.", project), /Name the shots to shoot as one take/);
  assert.throws(() => commands.typedDirectorMultishotCommand("Shoot this shot and the next as one take.", project, null), /Select the shot first/);
  assert.equal(commands.typedDirectorMultishotCommand("Render shot 2.", project), null);
});

test("asked in the chat, two shots of one scene get the Editor's card: their own words joined by the cut sentence, each still's frame, the length; nothing is queued, chosen or changed", async (context) => {
  const outside = sealed(context);
  await withProfile("dgx-spark", async () => {
    const f = await film(), before = await realStore.getProjectReadOnly(f.projectId);
    const { status, body } = await ask(f, "Shoot shots 1 and 2 as one take.");
    assert.equal(status, 200, JSON.stringify(body));
    const card = body.assistantMessage.conversation.multishotTake;
    assert.deepEqual(card.shotIds, f.ids.slice(0, 2));
    assert.deepEqual(card.numbers, ["01", "02"]);
    assert.equal(card.paragraph, "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.");
    assert.deepEqual([card.frames, card.fps, card.durationSeconds], [297, 24, 12.354167]);
    assert.deepEqual(card.stills, [
      "01 · Beat 1: its still at frame 0 (0.00 s); its take is 4.50 s from 0.58 s.",
      "02 · Beat 2: its still at frame 176 (7.33 s); its take is 4.50 s from 7.46 s.",
    ]);
    assert.match(body.assistantMessage.text, /Nothing runs until you press “Shoot shots 01–02 as one take · GPU” on the card\./);
    assert.match(body.assistantMessage.text, /Nothing is put in the cut and no take is chosen/);
    assert.equal(body.assistantMessage.shotId, f.ids[0]);
    assert.deepEqual(body.assistantMessage.conversation.outcome.statements.map((row) => row.claim), ["unchanged"], "the turn saved nothing");
    assert.equal(jobsOf(f.projectId), 0, "no Run is queued by the turn");
    assert.deepEqual(await realStore.getProjectReadOnly(f.projectId), before, "no shot, take or pick changes");
    /* "this shot and the next", from the shot the turn is about */
    const next = await ask(f, "Shoot this shot and the next as one take.", { shotId: f.ids[1] });
    assert.equal(next.status, 200, JSON.stringify(next.body));
    assert.deepEqual(next.body.assistantMessage.conversation.multishotTake.numbers, ["02", "03"]);
    assert.equal(jobsOf(f.projectId), 0);
  });
  assert.deepEqual(outside.filter((url) => /chat\/completions|\/prompt/.test(url)), [], "no model and no ComfyUI");
});

test("a take that cannot be made is answered in the planner's own words, naming the shot: other scenes, more than four, too long, a missing shot", async (context) => {
  sealed(context);
  await withProfile("dgx-spark", async () => {
    const f = await film();
    const refused = async (text, pattern) => {
      const { status, body } = await ask(f, text);
      assert.equal(status, 409, `${text}: ${JSON.stringify(body)}`);
      assert.match(body.assistantMessage.text, pattern, text);
      assert.equal(body.assistantMessage.conversation.multishotTake, undefined, `${text}: no card`);
    };
    await refused("Shoot shots 4 and 5 as one take.", /One take joins the shots of one scene: 04 · Beat 4 is in Scene 2 and 05 · Beat 5 in Scene 3\. A scene change is a cut the Editor makes\. Nothing was started\./);
    await refused("Shoot shots 1 to 5 as one take.", /One take carries 2 to 4 different shots of one scene; 5 were chosen\. Nothing was started\./);
    await refused("Shoot shots 1 to 4 as one take.", /These 4 shots need a [\d.]+ s take: .*The model makes at most 20 s in one take\. Shoot fewer shots together, or shorter ones\. Nothing was started\./);
    await refused("Shoot shots 7 and 8 as one take.", /This film has no shot 07 or 08: its shots are numbered 01 to 05, as the Editor shows them\. Nothing was started\./);
    assert.equal(jobsOf(f.projectId), 0);
  });
});

test("off the DGX Spark the turn says where the take is made, and offers no card", async (context) => {
  sealed(context);
  await withProfile("rtx5090", async () => {
    const f = await film();
    const { status, body } = await ask(f, "Shoot shots 1 and 2 as one take.");
    assert.equal(status, 409, JSON.stringify(body));
    assert.match(body.assistantMessage.text, /Shoot as one take/);
    assert.match(body.assistantMessage.text, /Nothing was started\./);
    assert.equal(body.assistantMessage.conversation.multishotTake, undefined);
  });
});
