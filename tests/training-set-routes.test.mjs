/**
 * THE TRAINING SET RECORD (issue #181, the minimal Phase 4 record): written
 * only by its routes, every item hash-bound to bytes a Lab take's receipt
 * names, the trigger the artist's, a caption that lacks it refused and never
 * repaired, the lint advice only.
 *
 * Through the real routes, a real isolated ledger holding finished Lab Runs,
 * the real Lab input store, the real ffmpeg and the real character library
 * (all under the sandbox tests/setup.mjs gives this file). What is held:
 *   1. a set's trigger is stored exactly as typed; spaces around it, an empty
 *      one and an unknown character are refused and nothing is written;
 *   2. a train item whose caption does not carry the trigger is refused, and
 *      the set is unchanged (no item, same digest); the trigger is never added;
 *   3. a clip binds the take's own bytes (its receipt's SHA-256, re-hashed)
 *      and its frame count; a frame is decoded from the take and saved as a
 *      Lab input with its origin; a picture binds the picture;
 *   4. the lint underlines appearance, substrate and "a figure" words and
 *      refuses nothing;
 *   5. the same bytes twice are refused; a take whose file no longer matches
 *      its receipt is refused;
 *   6. held-out and dropped items need no trigger; a dropped item needs a
 *      reason; the digest moves with a caption edit and nothing else.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `trainingCaptionRefusal` returning null for a train caption without the
 *     trigger: test 2 fails (the item is added);
 *   - `bindTake` skipping the receipt comparison: test 5 fails (the changed
 *     take is added);
 *   - `trainingTriggerRefusal` trimming instead of refusing: test 1 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sharp = (await import("sharp")).default;
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter } = await import("@/lib/projects/character-store");
const setsRoute = await import("@/app/api/training/sets/route");
const setRoute = await import("@/app/api/training/sets/[setId]/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const itemRoute = await import("@/app/api/training/sets/[setId]/items/[itemId]/route");
const { readLabInputOrigins } = await import("@/lib/lab/lab-input-origins-store");

const OUT = () => process.env.COMFY_OUTPUT_DIR;

function json(body, method = "POST") {
  return new Request("http://localhost/api/training", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const ctx = (params) => ({ params: Promise.resolve(params) });

function seedLabRun(output, mediaKind, prompt = "a rain rooftop at night, neon") {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: output.byteLength ?? 1, mediaKind } }), at, at, runId);
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, ?, 'fixture', ?, ?, 1, ?, ?)`,
  ).run(runId, mediaKind === "video" ? "t2v" : "image", "0".repeat(64), prompt, at, at);
  return runId;
}

async function picture(relative) {
  const file = path.join(OUT(), relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const bytes = await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 20, g: 90, b: 140 } } }).png().toBuffer();
  await fs.writeFile(file, bytes);
  return { ref: { filename: path.basename(relative), subfolder: path.dirname(relative), type: "output" }, path: file, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

async function newSet(trigger = "bndwdth") {
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const response = await setsRoute.POST(json({ subjectId: character.id, trigger }));
  return { character, response, body: await response.json() };
}

async function readSet(setId) {
  const response = await setRoute.GET(new Request("http://localhost"), ctx({ setId }));
  return (await response.json()).set;
}

test("1. the trigger is stored exactly as typed; a padded or empty one, or an unknown character, is refused and nothing is written", async () => {
  const before = (await (await setsRoute.GET()).json()).sets.length;
  const padded = await newSet(" bndwdth");
  assert.equal(padded.response.status, 400);
  assert.match(padded.body.error, /spaces around it/);
  const empty = await newSet("");
  assert.equal(empty.response.status, 400);
  const unknown = await setsRoute.POST(json({ subjectId: randomUUID(), trigger: "bndwdth" }));
  assert.equal(unknown.status, 404);
  assert.equal((await (await setsRoute.GET()).json()).sets.length, before, "nothing written by a refusal");

  const made = await newSet("bndwdth");
  assert.equal(made.response.status, 201);
  assert.equal(made.body.set.trigger, "bndwdth");
  assert.equal(made.body.set.subjectName, "Bandwidth");
  assert.deepEqual(made.body.set.counts, { train: 0, "held-out": 0, dropped: 0 });
  assert.match(made.body.set.digest, /^[0-9a-f]{64}$/);
});

test("2. a train caption without the trigger is refused and nothing is added; the Cockpit never adds the trigger", async () => {
  const { body } = await newSet();
  const setId = body.set.setId;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const runId = seedLabRun(clip, "video");
  const refused = await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "she walks along the rain rooftop" }), ctx({ setId }));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /does not carry the trigger "bndwdth"/);
  const after = await readSet(setId);
  assert.equal(after.items.length, 0, "no item was added");
  assert.equal(after.digest, body.set.digest, "the dataset hash did not move");

  const added = await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "bndwdth walks along the rain rooftop" }), ctx({ setId }));
  assert.equal(added.status, 201);
  const { item } = await added.json();
  assert.equal(item.caption, "bndwdth walks along the rain rooftop", "the caption is exactly the typed bytes");
});

test("3. a clip binds its receipt's bytes and frame count; a frame is decoded from the take and saved as a Lab input with its origin; a picture binds the picture", async () => {
  const { body } = await newSet();
  const setId = body.set.setId;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const clipRun = seedLabRun(clip, "video", "a tram at dusk");
  const clipItem = (await (await itemsRoute.POST(json({ kind: "take-clip", runId: clipRun, caption: "bndwdth rides a tram at dusk" }), ctx({ setId }))).json()).item;
  assert.equal(clipItem.kind, "take-clip");
  assert.equal(clipItem.bytesSha256, clip.sha256, "the take's own bytes, by the receipt's digest");
  assert.equal(clipItem.source.takeSha256, clip.sha256);
  assert.equal(clipItem.source.frames, 49);
  assert.equal(clipItem.extension, "mp4");
  assert.equal(clipItem.source.takePrompt, "a tram at dusk", "the take's words are carried beside the caption, never copied into it");

  const frameItemResponse = await itemsRoute.POST(json({ kind: "take-frame", runId: clipRun, frame: 7, caption: "bndwdth on the tram, close" }), ctx({ setId }));
  assert.equal(frameItemResponse.status, 201);
  const frameItem = (await frameItemResponse.json()).item;
  assert.equal(frameItem.source.frame, 7);
  assert.equal(frameItem.source.takeSha256, clip.sha256);
  assert.equal(frameItem.bytesSha256, frameItem.source.inputSha256, "the item binds the saved frame's own bytes");
  const stored = await fs.readFile(path.join(OUT(), "lab", "inputs", `${frameItem.bytesSha256}.png`));
  assert.equal(createHash("sha256").update(stored).digest("hex"), frameItem.bytesSha256);
  const origins = readLabInputOrigins(frameItem.bytesSha256);
  assert.equal(origins[0]?.origin.kind, "take-frame");
  assert.equal(origins[0]?.origin.runId, clipRun);

  const still = await picture(`lab/${randomUUID()}/still.png`);
  const stillRun = seedLabRun(still, "image");
  const stillItem = (await (await itemsRoute.POST(json({ kind: "take-still", runId: stillRun, caption: "bndwdth in a greenhouse" }), ctx({ setId }))).json()).item;
  assert.equal(stillItem.bytesSha256, still.sha256);
  assert.equal(stillItem.source.width, 320);

  const wrongKind = await itemsRoute.POST(json({ kind: "take-still", runId: clipRun, caption: "bndwdth" }), ctx({ setId }));
  assert.equal(wrongKind.status, 409, "a clip is not a picture");
  const set = await readSet(setId);
  assert.deepEqual(set.items.map((entry) => entry.position), [1, 2, 3]);
  assert.deepEqual(set.counts, { train: 3, "held-out": 0, dropped: 0 });
});

test("4. the lint underlines appearance, substrate and figure words, and refuses nothing", async () => {
  const { body } = await newSet();
  const setId = body.set.setId;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 25, audio: false });
  const runId = seedLabRun(clip, "video");
  const caption = "bndwdth wearing a leather jacket, blonde hair, drawn on toned paper, a figure by the window";
  const response = await itemsRoute.POST(json({ kind: "take-clip", runId, caption }), ctx({ setId }));
  assert.equal(response.status, 201, "advice, never a refusal");
  const { item } = await response.json();
  const found = item.lint.map((finding) => `${finding.kind}:${caption.slice(finding.start, finding.end)}`);
  /* What the subject wears is named on purpose since 2026-11-12 (training-contract.ts): only the face, hair, skin and body are underlined. */
  assert.deepEqual(found, ["appearance:blonde", "appearance:hair", "substrate:toned paper", "figure:a figure"]);
  assert.ok(!found.some((entry) => entry.endsWith(":bndwdth")), "the trigger itself is never underlined");
});

test("5. the same bytes twice are refused; a take whose file no longer matches its receipt is refused", async () => {
  const { body } = await newSet();
  const setId = body.set.setId;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 25, audio: false });
  const runId = seedLabRun(clip, "video");
  assert.equal((await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "bndwdth at the pier" }), ctx({ setId }))).status, 201);
  const again = await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "bndwdth at the pier again" }), ctx({ setId }));
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /already item 1/);

  const moved = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 25, audio: false, color: "smptebars" });
  const movedRun = seedLabRun(moved, "video");
  await fs.appendFile(moved.path, Buffer.from("tampered"));
  const refused = await itemsRoute.POST(json({ kind: "take-clip", runId: movedRun, caption: "bndwdth at the pier" }), ctx({ setId }));
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /no longer matches its receipt/);
  assert.equal((await readSet(setId)).items.length, 1);
});

test("6. held-out and dropped need no trigger; dropped needs a reason; the digest moves with a caption and holds otherwise", async () => {
  const { body } = await newSet();
  const setId = body.set.setId;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 25, audio: false });
  const runId = seedLabRun(clip, "video");
  const held = await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "a held-out world", role: "held-out" }), ctx({ setId }));
  assert.equal(held.status, 201);
  const itemId = (await held.json()).item.itemId;
  const noReason = await itemRoute.PATCH(json({ role: "dropped" }, "PATCH"), ctx({ setId, itemId }));
  assert.equal(noReason.status, 400);
  const toTrain = await itemRoute.PATCH(json({ role: "train" }, "PATCH"), ctx({ setId, itemId }));
  assert.equal(toTrain.status, 400, "a held-out caption without the trigger cannot become a train item");
  const digest = (await readSet(setId)).digest;
  assert.equal((await readSet(setId)).digest, digest, "the digest is a function of the rows");
  const renamed = await itemRoute.PATCH(json({ caption: "bndwdth, a held-out world", role: "train" }, "PATCH"), ctx({ setId, itemId }));
  assert.equal(renamed.status, 200);
  const after = await readSet(setId);
  assert.notEqual(after.digest, digest, "a caption edit moves the dataset hash");
  assert.equal(after.items[0].bytesSha256, clip.sha256, "the bytes never change");
  const dropped = await itemRoute.PATCH(json({ role: "dropped", droppedReason: "letterboxed" }, "PATCH"), ctx({ setId, itemId }));
  assert.equal((await dropped.json()).item.droppedReason, "letterboxed");
});

/*
 * HER OWN CANVAS PICTURES (2026-09-29, owner: "how do I grow her set"). A character-view item is one of
 * the SET's subject's own pictures, copied into the Lab's input store by its exact bytes (the way "Put a
 * character in" copies it) and bound to that copy: no Lab Run, no lineage invented, the digest taken over
 * it like any item. Break-tested 2026-09-29: with the expectedSha256 comparison removed from
 * storeLabCharacterReference, the replaced upload is bound (red); with the set's subject replaced by a
 * characterId read from the request, another character's picture is added (red).
 */
const { replaceManagedCharacterReference } = await import("@/lib/projects/character-store");

test("7. her own Canvas picture binds a Lab-store copy of its exact bytes, with no Run and no lineage; a replaced one, or another character's, is refused", async () => {
  const { body, character } = await newSet();
  const setId = body.set.setId;
  const back = await picture(`character-library/${character.id}/upload-back-1.png`);
  await replaceManagedCharacterReference(character.id, { view: "back", ref: back.ref, expectedCurrent: null });

  const noDigest = await itemsRoute.POST(json({ kind: "character-view", view: "back", caption: "bndwdth on a plain white ground, seen from behind" }), ctx({ setId }));
  assert.equal(noDigest.status, 400, "added by the digest the picker showed, never unseen");
  const added = await itemsRoute.POST(json({ kind: "character-view", view: "back", expectedSha256: back.sha256, caption: "bndwdth on a plain white ground, seen from behind" }), ctx({ setId }));
  assert.equal(added.status, 201, await added.clone().text());
  const { item } = await added.json();
  assert.equal(item.kind, "character-view");
  assert.equal(item.bytesSha256, back.sha256, "the upload's exact bytes");
  assert.equal(item.lineage, null, "no Lab lineage is invented for a Canvas picture");
  assert.equal("runId" in item.source, false, "no runId key: the Lab's delete reads $.source.runId as a Lab Run");
  assert.deepEqual({ characterId: item.source.characterId, view: item.source.view, authority: item.source.authority, recordedSha256: item.source.recordedSha256, inputSha256: item.source.inputSha256 },
    { characterId: character.id, view: "back", authority: "upload", recordedSha256: null, inputSha256: back.sha256 });
  assert.equal(item.source.ref.subfolder.replace(/\\/g, "/"), "lab/inputs", "bound to the Lab store's copy, which outlives the view being replaced");
  const stored = await fs.readFile(path.join(OUT(), item.source.ref.subfolder, item.source.ref.filename));
  assert.equal(createHash("sha256").update(stored).digest("hex"), back.sha256);
  assert.ok(readLabInputOrigins(back.sha256).some((row) => row.origin.kind === "character-reference" && row.origin.characterId === character.id && row.origin.view === "back" && row.origin.authority === "upload"));
  const set = await readSet(setId);
  assert.equal(set.items.length, 1);

  // Replaced after the picker showed it: the digest it sends is no longer the file's.
  const shown = back.sha256;
  const side = await picture(`character-library/${character.id}/upload-side-1.png`);
  await replaceManagedCharacterReference(character.id, { view: "side", ref: side.ref, expectedCurrent: null });
  await fs.writeFile(side.path, await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 200, g: 10, b: 10 } } }).png().toBuffer());
  const stale = await itemsRoute.POST(json({ kind: "character-view", view: "side", expectedSha256: side.sha256, caption: "bndwdth on a plain white ground, in profile" }), ctx({ setId }));
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed since it was shown/);
  assert.equal(shown.length, 64);

  // Another character's picture: the set's subject is the character, whatever the request names.
  const other = await createCharacter({ name: "Zero", description: "" });
  const hers = await picture(`character-library/${other.id}/upload-headshot-1.png`);
  await replaceManagedCharacterReference(other.id, { view: "headshot", ref: hers.ref, expectedCurrent: null });
  const foreign = await itemsRoute.POST(json({ kind: "character-view", view: "headshot", characterId: other.id, expectedSha256: hers.sha256, caption: "bndwdth close" }), ctx({ setId }));
  assert.equal(foreign.status, 409, "Bandwidth has no headshot of her own; Zero's is never reached");
  assert.equal((await readSet(setId)).items.length, 1, "nothing else was added");
});
