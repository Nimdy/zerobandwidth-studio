/**
 * THE ARTIST'S VERDICT ON A MASTER (completion matrix P0 #7, 2026-11-23). A cut's export could not record the owner's
 * verdict: take 7's read "Artist approval is pending" and nothing could change that. A verdict is now the artist's own
 * press on one exact master, kept by the sequence history beside the export it judges, in the receipt verdict's terms
 * (the exact bytes, approved or rejected, who, when, a note). These tests run the real route, store, history owner and
 * FFmpeg against isolated data (tests/setup.mjs): the press binds that master's bytes, a new master starts with none, a
 * non-human actor and the Director's own edit boundary are refused, a press naming other bytes is refused, a cut saved
 * before verdicts reads as none, and no server path but the route can reach the writer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFile, mkdir, readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { addShot, createProject, getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { recordEditSequenceExportVerdict } from "@/lib/projects/edit-sequence-verdict-server";
import { changeProjectEditor, editSequenceExportVerdict } from "@/lib/projects/edit-sequence-state";
import { directorCurrentEditReview, directorCurrentEditReviewText } from "@/lib/director/edit-sequence-conversation";

const route = await import("@/app/api/projects/[projectId]/edit-sequence/route");
const ROOT = path.resolve(import.meta.dirname, "..");

/** One project with one real FFV1 take on a cut, exported once through the real master boundary. */
async function exportedCut() {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder: "edit-sequence-verdict-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-f", "lavfi", "-i", "color=blue:s=64x64:r=24", "-frames:v", "24", "-c:v", "ffv1", "-threads", "2", refToPath(ref)]);
  const project = await createProject({ name: "Verdict on a master" }), shot = await addShot(project.id, { label: "The take", prompt: "The artist's words." });
  await updateShot(project.id, shot.id, { clip: ref, clipRunId: "take-run", durationSeconds: 1, status: "completed", stage: "done" });
  const command = async payload => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  await command({ action: "create", from: "empty" });
  const imported = await command({ action: "import-source", sourceKey: (await getEditSequenceReading(project.id)).sources.find(row => row.shotId === shot.id).key });
  const source = imported.sequence.sources.find(row => row.id === imported.importedSourceId), instanceId = randomUUID();
  await command({ action: "commands", commands: [{ kind: "insert", instance: { id: instanceId, sourceId: source.id, trackId: "v1", startFrame: 3,
    inFrame: 0, outFrame: 12, holdFrames: 3, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 } }] });
  const first = (await command({ action: "export" })).editor.exports[0];
  /** A later edit of the same cut, exported: a different master with different bytes. */
  const exportAgain = async () => {
    await command({ action: "commands", commands: [{ kind: "move", instanceId, startFrame: 0 }] });
    return (await command({ action: "export" })).editor.exports.at(-1);
  };
  return { projectId: project.id, first, exportAgain };
}
const pressBody = async (projectId, record, verdict, extra = {}) => ({ action: "export-verdict", expected: (await getEditSequenceReading(projectId)).expected,
  requestId: randomUUID(), exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, verdict, ...extra });
async function press(projectId, body) {
  const response = await route.POST(new Request("http://sandbox/api/projects/edit-sequence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId }) });
  return { status: response.status, body: await response.json() };
}

test("a press on the route records the artist's verdict bound to that master's exact bytes, and a new master starts with none", async () => {
  const f = await exportedCut();
  const before = (await getProjectReadOnly(f.projectId)).editor;
  const body = await pressBody(f.projectId, f.first, "approved", { note: "  Holds the dusk light.  " });
  const answer = await press(f.projectId, body);
  assert.equal(answer.status, 200, answer.body.error);
  const [verdict] = answer.body.editor.exportVerdicts;
  assert.deepEqual({ ...verdict, id: "x", recordedAt: "x", requestId: "x" }, { id: "x", exportId: f.first.id, artifactSha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, verdict: "approved", actor: "human", note: "Holds the dusk light.", recordedAt: "x", requestId: "x" });
  assert.equal(verdict.requestId, body.requestId);
  assert.ok(Number.isFinite(Date.parse(verdict.recordedAt)), "the verdict says when it was made");
  assert.deepEqual(editSequenceExportVerdict(answer.body.editor, f.first), verdict);
  assert.deepEqual(answer.body.editor.exports, before.exports, "the export record itself is never changed");
  assert.deepEqual(answer.body.editor.history, before.history, "nor is the history it was cut from");
  assert.equal(answer.body.editor.cursor, before.cursor);

  const replay = await press(f.projectId, body);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.editor.exportVerdicts.length, 1, "a resent press records nothing twice");

  const second = await f.exportAgain();
  assert.notEqual(second.id, f.first.id);
  const after = (await getEditSequenceReading(f.projectId)).editor;
  assert.equal(editSequenceExportVerdict(after, second), null, "a new master starts with no verdict");
  assert.equal(editSequenceExportVerdict(after, f.first).verdict, "approved", "the earlier master keeps its own");

  const rejected = await press(f.projectId, await pressBody(f.projectId, second, "rejected"));
  assert.equal(rejected.status, 200, rejected.body.error);
  assert.equal(editSequenceExportVerdict(rejected.body.editor, second).note, null, "no note is no note");
  assert.equal(editSequenceExportVerdict(rejected.body.editor, second).verdict, "rejected");
  assert.equal(editSequenceExportVerdict(rejected.body.editor, f.first).verdict, "approved", "a verdict never carries over to another master");
});

test("a non-human actor is refused at the writer, in the history owner and at the Director's edit boundary, and nothing is written", async () => {
  const f = await exportedCut();
  const before = await getProjectReadOnly(f.projectId);
  const body = await pressBody(f.projectId, f.first, "approved");
  await assert.rejects(recordEditSequenceExportVerdict(f.projectId, body, "agent"), (error) => error.status === 403 && /Only the artist's own press/.test(error.message));
  /* The Director's conversation writes the cut only through this boundary (`OWNERS.execute`); it has no verdict action. */
  await assert.rejects(executeEditSequenceCommand(f.projectId, body), (error) => error.status === 400);
  assert.throws(() => changeProjectEditor(before.editor, { action: "export-verdict", actor: "agent", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, verdict: "approved", note: null }, { requestId: randomUUID(), payloadSha256: "a".repeat(64), id: randomUUID(), createdAt: "2026-11-23T00:00:00.000Z" }),
  (error) => error.status === 403);
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");
  assert.equal(editSequenceExportVerdict((await getProjectReadOnly(f.projectId)).editor, f.first), null);
});

test("a press naming another master's bytes, a missing master or a master whose file changed is refused, and nothing is written", async () => {
  const f = await exportedCut();
  const second = await f.exportAgain();
  assert.notEqual(second.sha256, f.first.sha256, "two masters with different bytes");
  const before = await getProjectReadOnly(f.projectId);
  const crossed = await press(f.projectId, { ...(await pressBody(f.projectId, second, "approved")), sha256: f.first.sha256 });
  assert.equal(crossed.status, 409);
  assert.match(crossed.body.error, /not this export's exact bytes/);
  const sequenceCrossed = await press(f.projectId, { ...(await pressBody(f.projectId, second, "approved")), sequenceSha256: f.first.sequenceSha256 });
  assert.equal(sequenceCrossed.status, 409);
  const missing = await press(f.projectId, { ...(await pressBody(f.projectId, second, "approved")), exportId: randomUUID() });
  assert.equal(missing.status, 404);
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");

  await appendFile(refToPath(f.first.ref), "changed after it was exported");
  const changed = await press(f.projectId, await pressBody(f.projectId, f.first, "approved"));
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /no longer matches/);
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");
});

test("a cut saved before verdicts reads as no verdict, and only a verdict press adds one", async () => {
  const f = await exportedCut();
  const stored = (await getProjectReadOnly(f.projectId)).editor;
  assert.equal(Object.hasOwn(stored, "exportVerdicts"), false, "an export writes no verdict field");
  assert.equal(editSequenceExportVerdict(stored, f.first), null);
  /* The shape every cut saved before 2026-11-23 has, read back from JSON. */
  const old = JSON.parse(JSON.stringify(stored));
  const identity = () => ({ requestId: randomUUID(), payloadSha256: "a".repeat(64), id: randomUUID(), createdAt: "2026-11-23T00:00:00.000Z" });
  const named = changeProjectEditor(old, { action: "save-version", name: "Before verdicts" }, identity());
  assert.equal(Object.hasOwn(named, "exportVerdicts"), false, "an unrelated write adds nothing to an old cut");
  const judged = changeProjectEditor(old, { action: "export-verdict", actor: "human", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, verdict: "rejected", note: null }, identity());
  assert.equal(judged.exportVerdicts.length, 1);
  assert.deepEqual(judged.exports, old.exports);
  assert.equal(editSequenceExportVerdict(judged, f.first).verdict, "rejected");
  assert.equal(editSequenceExportVerdict({ exportVerdicts: "not a list" }, f.first), null, "a malformed record reads as no verdict");
});

test("the Director reads the artist's verdict on the current master and stops saying approval is pending", async () => {
  const f = await exportedCut();
  const pending = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.equal(pending.releaseApproval, "not-recorded");
  assert.match(directorCurrentEditReviewText(pending), /Artist approval is pending/);
  assert.equal((await press(f.projectId, await pressBody(f.projectId, f.first, "approved"))).status, 200);
  const judged = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.equal(judged.releaseApproval, "approved");
  assert.equal(judged.currentExport.id, f.first.id);
  assert.match(directorCurrentEditReviewText(judged), /The artist approved the export of this exact edit/);
  assert.doesNotMatch(directorCurrentEditReviewText(judged), /pending/);
});

test("only the edit-sequence route can reach the verdict writer: no Director, agent, batch or other server module imports it", async () => {
  /*
   * The behavioural tests above cannot see WHICH server paths call the writer, and an agent path that did would be the
   * whole defect (the route binds the actor as the human; nothing else should be able to). Read the tree, as
   * tests/unattended-still-instruction-names-no-images.test.mjs does for the same reason.
   */
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) await walk(rel);
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) files.push(rel);
    }
  };
  for (const dir of ["app", "lib", "components", "scripts"]) await walk(dir);
  const callers = [];
  for (const rel of files) {
    if (rel === "lib/projects/edit-sequence-verdict-server.ts") continue;
    const source = await readFile(path.join(ROOT, rel), "utf8");
    if (/edit-sequence-verdict-server|recordEditSequenceExportVerdict/.test(source)) callers.push(rel);
  }
  assert.deepEqual(callers, ["app/api/projects/[projectId]/edit-sequence/route.ts"]);
  const routeSource = await readFile(path.join(ROOT, "app/api/projects/[projectId]/edit-sequence/route.ts"), "utf8");
  assert.match(routeSource, /recordEditSequenceExportVerdict\(projectId, input, "human"\)/, "the route is the artist's press and says so");
  /* And no other server module hands the history writer an export-verdict, and no script posts one: an unattended
     runner pressing the artist's button over HTTP is an agent path too. The browser components are the press. */
  const builders = [];
  /* The editor acceptance probe names the action only to REFUSE it: its guard aborts any request that carries it, in
   * every mode (tests/editor-acceptance-tools.test.mjs). Held to that below rather than read as a sender. */
  const REFUSERS = ["scripts/editor-acceptance/chromium-probe.mjs", "scripts/editor-acceptance/request-guard.mjs"];
  for (const rel of files) {
    if (rel === "lib/projects/edit-sequence-state.ts" || rel === "lib/projects/edit-sequence-verdict-server.ts" || rel.startsWith("components/") || REFUSERS.includes(rel)) continue;
    const source = await readFile(path.join(ROOT, rel), "utf8");
    if (/export-verdict/.test(source)) builders.push(rel);
  }
  assert.deepEqual(builders, ["app/api/projects/[projectId]/edit-sequence/route.ts"]);
  const { guardDecision } = await import("../scripts/editor-acceptance/request-guard.mjs");
  const body = JSON.stringify({ action: "export-verdict", verdict: "approved" });
  for (const writes of [false, true]) {
    assert.equal(guardDecision({ method: "POST", url: "http://127.0.0.1:3200/api/projects/p/edit-sequence", postData: body }, { writes }).action, "abort",
      `the guard refuses an export verdict${writes ? " even in a sandbox that allows writes" : ""}`);
  }
  const probe = await readFile(path.join(ROOT, "scripts/editor-acceptance/chromium-probe.mjs"), "utf8");
  assert.match(probe, /guardDecision/, "the probe routes every request through the guard");
});
