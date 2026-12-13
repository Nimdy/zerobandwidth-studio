/**
 * THE SET RECORD'S STUDIO ADDITIONS (Training Studio B9, B10, B12, B23,
 * issue #181): the Brief, an item's why, tags and lineage, the lint's cast
 * form underline, and the list of one subject's sets. None of them is in the
 * dataset digest or in a caption.
 *
 * What is held:
 *   1. the Brief: stored whole and read back, the digest unmoved; refused when
 *      it has too many cells, a bad seed, a field it does not know, or pins a
 *      take that never finished; a set's PATCH changes nothing else;
 *   2. why and tags: stored and read back, the digest unmoved (a caption edit
 *      still moves it); bad tags and a long why are refused;
 *   3. lineage, derived once at add from the Lab's own records: a frame of an
 *      i2v whose picture was a klein edit of a t2v frame reads t2v -> edit ->
 *      i2v with the frame handed on, klein in the chain, LTX-carried; a frame
 *      of the t2v alone is LTX-drawn; an i2v of an upload is carried from
 *      outside; each seed is the RECEIPT's, never the request's;
 *   4. GET /api/training/sets?subjectId= lists one subject's sets;
 *   5. GET one set underlines the subject's cast form where the trigger
 *      should stand ("A woman stands" in her own item).
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - the snapshot (what the digest is taken over) carrying the item's why
 *     in its source: test 2 fails;
 *   - the lineage walk without the picture-used-whole step: test 3 fails
 *     (the chain stops at the i2v and reads it as carried from outside);
 *   - `receiptSeed` returning the Lab row's requested seed: test 3 fails.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/* The receipts: each fixture Run's bound seed, as a real receipt's workflow-package source carries it. */
const RECEIPT_SEEDS = new Map();
mock.module("@/lib/receipts/read", {
  namedExports: {
    readGenerationReceipt: (runId) => RECEIPT_SEEDS.has(runId)
      ? { links: { "workflow-package": { latestEvent: { payload: { resource: { sourceSnapshot: { seed: RECEIPT_SEEDS.get(runId) } } } } } } }
      : { status: "unavailable", links: {} },
  },
});

const { writeClip } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter, updateCharacter } = await import("@/lib/projects/character-store");
const { recordLabInputOrigin } = await import("@/lib/lab/lab-input-origins-store");
const { readTrainingSet } = await import("@/lib/training/training-set-store");
const setsRoute = await import("@/app/api/training/sets/route");
const setRoute = await import("@/app/api/training/sets/[setId]/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const itemRoute = await import("@/app/api/training/sets/[setId]/items/[itemId]/route");

const json = (body, method = "POST") => new Request("http://localhost/api/training", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (params) => ({ params: Promise.resolve(params) });
const sha = (seed) => seed.repeat(64).slice(0, 64);

/** A finished Lab Run with an output and an intent (its inputs), as the Lab's admission leaves one. */
function seedLabRun({ output, mediaKind, mode, packageId, inputs = [], prompt = "a world", seed = 1, status = "succeeded" }) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, ?, '{}', ?, ?)`,
  ).run(runId, runId, JSON.stringify({ intent: { mode, packageId, prompt, inputs, seed } }), at, at);
  if (status === "succeeded") {
    db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
      .run(JSON.stringify({ workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: output.byteLength, mediaKind } }), at, at, runId);
  }
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(runId, mode, packageId, "0".repeat(64), prompt, seed, at, at);
  return runId;
}

function takeFrameOrigin(runId, frame) {
  return { kind: "take-frame", runId, frame, frames: 49, ptsSeconds: frame / 24, fps: 24, takeSha256: sha("a"), width: 64, height: 36, streamFormat: null, decoder: "fixture", conversion: "fixture" };
}

async function set(trigger = "bndw", name = "Bandwidth") {
  const character = await createCharacter({ name, description: "" });
  const created = (await (await setsRoute.POST(json({ subjectId: character.id, trigger }))).json()).set;
  return { character, set: created };
}

async function addClip(setId, caption = "bndw on a roof", role = "train") {
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const runId = seedLabRun({ output: clip, mediaKind: "video", mode: "t2v", packageId: "ltx25-lab-t2v-two-stage" });
  const response = await itemsRoute.POST(json({ kind: "take-clip", runId, caption, role }), ctx({ setId }));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  return (await response.json()).item;
}

test("1. the Brief: stored whole, the digest unmoved; refused when malformed or when it pins an unfinished take", async () => {
  const { set: created } = await set();
  await addClip(created.setId);
  const before = readTrainingSet(created.setId);
  const look = seedLabRun({ output: await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "look.mp4", frames: 25, audio: false }), mediaKind: "video", mode: "t2v", packageId: "ltx25-lab-t2v-two-stage" });
  const brief = {
    judging: [
      { prompt: "bndw stands in the unworldly matrix world", label: "matrix", source: `from-take:${look}` },
      { prompt: "a woman dances in the rave crowd", label: "rave", source: "typed" },
    ],
    seeds: [424242, 77],
    lookTargetRunIds: [look],
    beforeReelRunIds: [],
  };
  const response = await setRoute.PATCH(json({ brief }, "PATCH"), ctx({ setId: created.setId }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const after = (await (await setRoute.GET(new Request("http://localhost"), ctx({ setId: created.setId }))).json()).set;
  assert.deepEqual(after.brief.judging, brief.judging, "the words as typed, nothing added (the second has no trigger, and stays so)");
  assert.deepEqual(after.brief.seeds, [424242, 77]);
  assert.deepEqual(after.brief.lookTargetRunIds, [look]);
  assert.equal(after.digest, before.digest, "the Brief is not in the dataset digest");

  const refused = async (body, status, pattern) => {
    const answer = await setRoute.PATCH(json(body, "PATCH"), ctx({ setId: created.setId }));
    assert.equal(answer.status, status);
    assert.match((await answer.json()).error, pattern);
  };
  await refused({ brief: { ...brief, judging: Array(5).fill(brief.judging[1]) } }, 400, /At most 4 judging cells/);
  await refused({ brief: { ...brief, seeds: [-1, 77] } }, 400, /seeds are two whole numbers/);
  await refused({ brief: { ...brief, colour: "blue" } }, 400, /no field called colour/);
  await refused({ brief, name: "renamed" }, 400, /changes its brief only/);
  const unfinished = seedLabRun({ output: null, mediaKind: "video", mode: "t2v", packageId: "x", status: "queued" });
  await refused({ brief: { ...brief, beforeReelRunIds: [unfinished] } }, 409, /is not a finished take/);
  assert.deepEqual(readTrainingSet(created.setId).brief.lookTargetRunIds, [look], "a refused PATCH changed nothing");
});

test("2. why and tags: stored, the digest unmoved; malformed ones refused", async () => {
  const { set: created } = await set();
  const item = await addClip(created.setId);
  const digest = readTrainingSet(created.setId).digest;
  const tags = { angle: { value: "profile-right", by: "owner" }, framing: { value: "waist", by: "instrument" }, light: ["night", "neon"], worldLabel: "matrix" };
  const patched = await itemRoute.PATCH(json({ why: "adds the set's first profile right", tags }, "PATCH"), ctx({ setId: created.setId, itemId: item.itemId }));
  assert.equal(patched.status, 200, JSON.stringify(await patched.clone().json()));
  const stored = readTrainingSet(created.setId).items[0];
  assert.equal(stored.why, "adds the set's first profile right");
  assert.deepEqual(stored.tags, tags);
  assert.equal(readTrainingSet(created.setId).digest, digest, "why and tags are not in the digest");
  await itemRoute.PATCH(json({ caption: "bndw on a roof at dawn" }, "PATCH"), ctx({ setId: created.setId, itemId: item.itemId }));
  assert.notEqual(readTrainingSet(created.setId).digest, digest, "a caption edit still moves it");
  assert.equal(readTrainingSet(created.setId).items[0].why, "adds the set's first profile right", "an edit that does not name why keeps it");

  for (const [body, pattern] of [
    [{ tags: { angle: { value: "upside-down", by: "owner" } } }, /angle is/],
    [{ tags: { mood: "sad" } }, /no tag called mood/],
    [{ tags: { light: Array(9).fill("x") } }, /light is at most 8/],
    [{ why: "x".repeat(201) }, /at most 200 characters/],
  ]) {
    const answer = await itemRoute.PATCH(json(body, "PATCH"), ctx({ setId: created.setId, itemId: item.itemId }));
    assert.equal(answer.status, 400);
    assert.match((await answer.json()).error, pattern);
  }
  await itemRoute.PATCH(json({ why: null, tags: null }, "PATCH"), ctx({ setId: created.setId, itemId: item.itemId }));
  assert.equal(readTrainingSet(created.setId).items[0].why, null);
  assert.deepEqual(readTrainingSet(created.setId).items[0].tags, {});
});

test("3. lineage at add: t2v -> klein edit -> i2v, the frame handed on, klein in the chain; seeds from the receipts", async () => {
  const { set: created } = await set();
  const t2vClip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "world.mp4", frames: 49, audio: false });
  const t2v = seedLabRun({ output: t2vClip, mediaKind: "video", mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: "create a unworldly matrix world", seed: 1 });
  const savedFrame = sha("f");
  recordLabInputOrigin(savedFrame, takeFrameOrigin(t2v, 30));
  // The klein edit's picture, used whole as the i2v's first input: the input IS its output's bytes.
  const editOutput = { ref: { filename: "edit.png", subfolder: "lab", type: "output" }, sha256: sha("e"), byteLength: 100 };
  const edit = seedLabRun({ output: editOutput, mediaKind: "image", mode: "image", packageId: "flux2-klein-base-4b-edit", inputs: [savedFrame, sha("c")], seed: 2 });
  const i2vClip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "i2v.mp4", frames: 50, audio: false });
  const i2v = seedLabRun({ output: i2vClip, mediaKind: "video", mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", inputs: [editOutput.sha256], seed: 3 });
  RECEIPT_SEEDS.set(t2v, 424242).set(edit, 77).set(i2v, 903306090);

  const response = await itemsRoute.POST(json({ kind: "take-clip", runId: i2v, caption: "bndw on the matrix roof" }), ctx({ setId: created.setId }));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const lineage = (await response.json()).item.lineage;
  assert.equal(lineage.rootRunId, t2v);
  assert.equal(lineage.rootPrompt, "create a unworldly matrix world");
  assert.deepEqual(lineage.chain.map((entry) => [entry.runId, entry.mode, entry.packageId, entry.seed, entry.frameToNext ?? null]), [
    [t2v, "t2v", "ltx25-lab-t2v-two-stage", 424242, 30],
    [edit, "image", "flux2-klein-base-4b-edit", 77, null],
    [i2v, "i2v", "ltx25-lab-i2v-two-stage", 903306090, null],
  ], "root first; each seed the receipt's (the rows asked for 1, 2 and 3)");
  assert.equal(lineage.kleinInChain, true);
  assert.equal(lineage.madeBy, "ltx-carried");

  const drawn = (await (await itemsRoute.POST(json({ kind: "take-clip", runId: t2v, caption: "bndw in the matrix" }), ctx({ setId: created.setId }))).json()).item.lineage;
  assert.deepEqual(drawn.chain.map((entry) => entry.runId), [t2v]);
  assert.equal(drawn.madeBy, "ltx-drawn");
  assert.equal(drawn.kleinInChain, false);

  const upload = seedLabRun({ output: await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "up.mp4", frames: 51, audio: false }), mediaKind: "video", mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", inputs: [sha("9")] });
  const carried = (await (await itemsRoute.POST(json({ kind: "take-clip", runId: upload, caption: "bndw from a photo" }), ctx({ setId: created.setId }))).json()).item.lineage;
  assert.deepEqual(carried.chain.map((entry) => entry.runId), [upload]);
  assert.equal(carried.madeBy, "ltx-carried", "an i2v of a picture the Lab did not make is carried from outside");
  assert.equal(carried.chain[0].seed, null, "no receipt, no seed: never the request's");

  const digestWith = readTrainingSet(created.setId).digest;
  cockpitDb().prepare("UPDATE subject_training_set_items SET lineage_json = NULL WHERE set_id = ?").run(created.setId);
  assert.equal(readTrainingSet(created.setId).digest, digestWith, "lineage is not in the digest");
});

test("4. GET /api/training/sets?subjectId= lists one subject's sets", async () => {
  const zero = await set("zro", "Zero");
  const other = await set("bndw", "Bandwidth");
  const listed = (await (await setsRoute.GET(new Request(`http://localhost/api/training/sets?subjectId=${zero.character.id}`))).json()).sets;
  assert.deepEqual(listed.map((entry) => entry.setId), [zero.set.setId]);
  const all = (await (await setsRoute.GET(new Request("http://localhost/api/training/sets"))).json()).sets;
  assert.ok(all.some((entry) => entry.setId === other.set.setId) && all.some((entry) => entry.setId === zero.set.setId));
});

test("5. GET one set underlines the subject's cast form where the trigger should stand", async () => {
  const { character, set: created } = await set();
  await updateCharacter(character.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
  await addClip(created.setId, "A woman stands on an empty subway platform", "held-out");
  const read = (await (await setRoute.GET(new Request("http://localhost"), ctx({ setId: created.setId }))).json()).set;
  const lint = read.items[0].lint;
  assert.deepEqual(lint.filter((finding) => finding.kind === "castform-noun").map((finding) => finding.text), ["A woman"]);
  assert.ok(lint.some((finding) => finding.kind === "trigger-missing"));
});
