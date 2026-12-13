/**
 * MARK FILM COMPLETE AND REOPEN THE FILM (owner decision D, 2026-11-23): "Approving a master means I approve that exact
 * exported artifact. It does not automatically mean the entire project is finished forever." A finished film is the
 * artist's own decision, on one master whose latest verdict is their approval, kept beside the verdicts and never inside
 * them. These tests run the real route, store, history owner and FFmpeg against isolated data (tests/setup.mjs): the
 * decision binds that master, a pending or rejected master is refused, a newer master never inherits it, a later
 * rejection undoes it without removing anything, Reopen withdraws it, a non-human actor and the Director's own edit
 * boundary are refused, and no server path but the route can reach the writer.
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
import { recordEditSequenceFilmCompletion } from "@/lib/projects/edit-sequence-verdict-server";
import { changeProjectEditor, editSequenceExportVerdict, editSequenceFilmCompletion } from "@/lib/projects/edit-sequence-state";
import { projectCutState } from "@/lib/projects/project-cut-state";
import { projectHomeView } from "@/lib/projects/home/project-home";
import { guidedState } from "@/lib/projects/guided-script";
import { directorProgram } from "@/lib/director/program";
import { directorCurrentEditReview, directorCurrentEditReviewText } from "@/lib/director/edit-sequence-conversation";

const route = await import("@/app/api/projects/[projectId]/edit-sequence/route");
const ROOT = path.resolve(import.meta.dirname, "..");

/** One project with one real FFV1 take on a cut, exported once through the real master boundary. */
async function exportedCut() {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder: "edit-sequence-film-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-f", "lavfi", "-i", "color=green:s=64x64:r=24", "-frames:v", "24", "-c:v", "ffv1", "-threads", "2", refToPath(ref)]);
  const project = await createProject({ name: "A finished film" }), shot = await addShot(project.id, { label: "The take", prompt: "The artist's words." });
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
async function post(projectId, body) {
  const response = await route.POST(new Request("http://sandbox/api/projects/edit-sequence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId }) });
  return { status: response.status, body: await response.json() };
}
const named = async (projectId, record) => ({ expected: (await getEditSequenceReading(projectId)).expected, requestId: randomUUID(),
  exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256 });
/** The artist's verdict press, as tests/edit-sequence-export-verdict.test.mjs presses it. */
const judge = async (projectId, record, verdict) => post(projectId, { action: "export-verdict", ...(await named(projectId, record)), verdict });
const filmBody = async (projectId, record, decision, extra = {}) => ({ action: "film-completion", ...(await named(projectId, record)), decision, ...extra });
const decide = async (projectId, record, decision, extra) => post(projectId, await filmBody(projectId, record, decision, extra));
const editorOf = async (projectId) => (await getProjectReadOnly(projectId)).editor;
const identity = () => ({ requestId: randomUUID(), payloadSha256: "a".repeat(64), id: randomUUID(), createdAt: "2026-11-23T00:00:00.000Z" });
/** Everything on the project except the cut's own history and the write time. */
const outsideTheCut = ({ editor: _editor, updatedAt: _updatedAt, ...rest }) => rest;

test("marking an approved master complete records the artist's decision bound to that master, a replay records nothing twice, and the project reads complete", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const before = await getProjectReadOnly(f.projectId), approval = editSequenceExportVerdict(before.editor, f.first);
  assert.equal(projectCutState(before), "exported", "an approved master alone is not a finished film");
  assert.equal(guidedState(before, []).stages.find(stage => stage.id === "cut").done, false);
  const body = await filmBody(f.projectId, f.first, "complete", { note: "  This is the one.  " });
  const answer = await post(f.projectId, body);
  assert.equal(answer.status, 200, answer.body.error);
  const [row] = answer.body.editor.filmCompletions;
  assert.deepEqual({ ...row, id: "x", recordedAt: "x" }, { id: "x", decision: "complete", exportId: f.first.id, artifactSha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, entryId: f.first.entryId, verdictId: approval.id, actor: "human", note: "This is the one.", recordedAt: "x", requestId: body.requestId });
  assert.ok(Number.isFinite(Date.parse(row.recordedAt)), "the decision says when it was made");
  assert.deepEqual(answer.body.editor.exports, before.editor.exports, "the export record is never changed");
  assert.deepEqual(answer.body.editor.exportVerdicts, before.editor.exportVerdicts, "nor is any verdict");
  assert.deepEqual(answer.body.editor.history, before.editor.history, "nor the history it was cut from");
  assert.equal(answer.body.editor.cursor, before.editor.cursor);
  const after = await getProjectReadOnly(f.projectId);
  assert.deepEqual(outsideTheCut(after), outsideTheCut(before), "shots, the legacy finalCutApproved and every other field stay as they were");
  assert.equal(after.finalCutApproved, before.finalCutApproved, "the legacy flag is not the film's completion and is not written");

  const film = editSequenceFilmCompletion(after.editor);
  assert.equal(film.complete, true);
  assert.equal(film.master.id, f.first.id);
  assert.deepEqual(film.newer, []);
  assert.equal(projectCutState(after), "complete");
  assert.equal(guidedState(after, []).stages.find(stage => stage.id === "cut").done, true, "the cut step is done once the film is complete");
  const home = projectHomeView(after);
  assert.deepEqual([home.status, home.nextLabel, home.cta], ["complete", "✓ Film complete", "Open Edit"]);
  assert.deepEqual(home.finalCut, { ref: f.first.ref, kept: true, complete: true }, "the home plays the finished film's master");
  assert.ok(home.steps.every(step => step.state === "done"));

  const replay = await post(f.projectId, body);
  assert.equal(replay.status, 200, replay.body.error);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.editor.filmCompletions.length, 1, "a resent press records nothing twice");
  const again = await decide(f.projectId, f.first, "complete");
  assert.equal(again.status, 409, "the film is already complete with this master");
  assert.equal((await editorOf(f.projectId)).filmCompletions.length, 1);
});

test("a master that is pending or rejected cannot be marked complete, and nothing is written", async () => {
  const f = await exportedCut();
  const before = await getProjectReadOnly(f.projectId);
  const pending = await decide(f.projectId, f.first, "complete");
  assert.equal(pending.status, 409, pending.body.error);
  assert.match(pending.body.error, /Only a master the artist has approved can be the finished film/);
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");

  assert.equal((await judge(f.projectId, f.first, "rejected")).status, 200);
  const judged = await getProjectReadOnly(f.projectId);
  const rejected = await decide(f.projectId, f.first, "complete");
  assert.equal(rejected.status, 409, rejected.body.error);
  assert.deepEqual(await getProjectReadOnly(f.projectId), judged, "nothing was written");
  assert.equal(projectCutState(judged), "exported");
  /* The history owner decides it under the store lock, whatever a caller saw. */
  assert.throws(() => changeProjectEditor(judged.editor, { action: "film-completion", actor: "human", decision: "complete", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, note: null }, identity()), (error) => error.status === 409);
});

test("a newer master never inherits the completion: the film stays complete with the first master, the newer one reads pending, and only its own approval and press make it the film", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  assert.equal((await decide(f.projectId, f.first, "complete")).status, 200);
  const second = await f.exportAgain();
  assert.notEqual(second.sha256, f.first.sha256, "two masters with different bytes");
  const project = await getProjectReadOnly(f.projectId), film = editSequenceFilmCompletion(project.editor);
  assert.equal(editSequenceExportVerdict(project.editor, second), null, "the newer master starts with no verdict");
  assert.equal(film.complete, true, "the completion stays on its own master");
  assert.equal(film.master.id, f.first.id);
  assert.deepEqual(film.newer.map(row => row.id), [second.id], "the newer master is flagged, not finished");
  assert.equal(projectCutState(project), "complete");
  const cutStep = directorProgram(project, [], { planningStages: [] }).steps.find(step => step.id === "cut");
  assert.match(cutStep.say.join(" "), /A newer master has been exported since\. It is not the film until you approve it and mark it complete\./);
  assert.match(projectHomeView(project).nextWords, /The film is complete\. A newer master/);

  const pending = await decide(f.projectId, second, "complete");
  assert.equal(pending.status, 409, "the newer master is not approved, so it cannot be the film");
  assert.equal((await judge(f.projectId, second, "approved")).status, 200);
  const replaced = await decide(f.projectId, second, "complete");
  assert.equal(replaced.status, 200, replaced.body.error);
  const after = editSequenceFilmCompletion(replaced.body.editor);
  assert.deepEqual([after.complete, after.master.id, after.newer.length], [true, second.id, 0]);
  assert.deepEqual(replaced.body.editor.filmCompletions.map(row => [row.decision, row.exportId]), [["complete", f.first.id], ["complete", second.id]],
    "the first decision stays in the history");
  assert.equal(editSequenceExportVerdict(replaced.body.editor, f.first).verdict, "approved", "and the first master keeps its own verdict");
});

test("rejecting the finished master undoes the completion while every record stays, and approving it again does not finish the film again", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  assert.equal((await decide(f.projectId, f.first, "complete")).status, 200);
  assert.equal((await judge(f.projectId, f.first, "rejected")).status, 200);
  const project = await getProjectReadOnly(f.projectId), film = editSequenceFilmCompletion(project.editor);
  assert.equal(film.complete, false, "a finished film whose master the artist rejected is not complete");
  assert.equal(film.completion.exportId, f.first.id, "the decision itself is kept");
  assert.equal(film.rejection.verdict, "rejected");
  assert.equal(project.editor.filmCompletions.length, 1);
  assert.equal(project.editor.exportVerdicts.length, 2, "both verdicts are kept");
  assert.notEqual(projectCutState(project), "complete");
  assert.notEqual(projectHomeView(project).nextLabel, "✓ Film complete", "the home never shows complete over a rejection");
  assert.equal((await decide(f.projectId, f.first, "reopened")).status, 409, "there is no standing completion to reopen");

  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const reapproved = await getProjectReadOnly(f.projectId);
  assert.equal(editSequenceFilmCompletion(reapproved.editor).complete, false, "an approval press never finishes the film by itself");
  assert.notEqual(projectCutState(reapproved), "complete");
  const marked = await decide(f.projectId, f.first, "complete");
  assert.equal(marked.status, 200, marked.body.error);
  assert.equal(editSequenceFilmCompletion(marked.body.editor).complete, true, "the artist's own press finishes it again");
  assert.equal(marked.body.editor.filmCompletions.at(-1).verdictId, reapproved.editor.exportVerdicts.at(-1).id, "bound to the approval it now stands on");
});

test("Reopen the film withdraws the completion and keeps every record; it names the finished master or nothing happens", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const nothing = await decide(f.projectId, f.first, "reopened");
  assert.equal(nothing.status, 409, "a film that is not complete has nothing to reopen");
  const completed = await decide(f.projectId, f.first, "complete");
  assert.equal(completed.status, 200, completed.body.error);
  const second = await f.exportAgain();
  const before = await getProjectReadOnly(f.projectId);
  const crossed = await decide(f.projectId, second, "reopened");
  assert.equal(crossed.status, 409, "a press naming another master does not reopen the film");
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");

  const reopened = await decide(f.projectId, f.first, "reopened", { note: "One more pass on the ending." });
  assert.equal(reopened.status, 200, reopened.body.error);
  const [complete, reopen] = reopened.body.editor.filmCompletions;
  assert.deepEqual([reopen.decision, reopen.completionId, reopen.exportId, reopen.actor, reopen.note], ["reopened", complete.id, f.first.id, "human", "One more pass on the ending."]);
  assert.deepEqual(complete, before.editor.filmCompletions[0], "the completion it withdraws stays as it was");
  assert.deepEqual(reopened.body.editor.exportVerdicts, before.editor.exportVerdicts, "no verdict moves");
  const project = await getProjectReadOnly(f.projectId);
  assert.equal(editSequenceFilmCompletion(project.editor).complete, false);
  assert.equal(editSequenceFilmCompletion(project.editor).completion, null);
  assert.equal(projectCutState(project), "exported");
  assert.equal(editSequenceExportVerdict(project.editor, f.first).verdict, "approved", "reopening the film does not withdraw the master's approval");
  assert.equal((await decide(f.projectId, f.first, "reopened")).status, 409, "and it is reopened once");
  assert.equal((await decide(f.projectId, f.first, "complete")).status, 200, "the artist can mark it complete again");
});

test("a non-human actor is refused by the writer before it reads anything, by the history owner, and at the Director's edit boundary, and nothing is written", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const before = await getProjectReadOnly(f.projectId);
  const body = await filmBody(f.projectId, f.first, "complete");
  const refused = (error) => error.status === 403 && /Only the artist's own press marks the film complete or reopens it/.test(error.message);
  await assert.rejects(recordEditSequenceFilmCompletion(f.projectId, body, "agent"), refused);
  /* Refused at the entry, before the project, the body or the master is read: a body naming no project is still a 403. */
  await assert.rejects(recordEditSequenceFilmCompletion(`missing-${randomUUID()}`, { action: "film-completion" }, "agent"), refused);
  /* The Director's conversation writes the cut only through this boundary (`OWNERS.execute`); it has no film decision. */
  await assert.rejects(executeEditSequenceCommand(f.projectId, body), (error) => error.status === 400);
  await assert.rejects(executeEditSequenceCommand(f.projectId, { ...body, decision: "reopened" }), (error) => error.status === 400);
  /* And the history owner refuses it whatever reaches it, on a master the artist approved. */
  assert.throws(() => changeProjectEditor(before.editor, { action: "film-completion", actor: "agent", decision: "complete", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, note: null }, identity()), refused);
  const human = changeProjectEditor(before.editor, { action: "film-completion", actor: "human", decision: "complete", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, note: null }, identity());
  assert.equal(editSequenceFilmCompletion(human).complete, true, "the same change, as the artist's, is recorded");
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");
  assert.equal(editSequenceFilmCompletion((await getProjectReadOnly(f.projectId)).editor).complete, false);
});

test("a decision naming another master's bytes, a missing master or a master whose file changed is refused, and nothing is written", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const second = await f.exportAgain();
  const before = await getProjectReadOnly(f.projectId);
  const crossed = await post(f.projectId, { ...(await filmBody(f.projectId, f.first, "complete")), sha256: second.sha256 });
  assert.equal(crossed.status, 409);
  assert.match(crossed.body.error, /not this export's exact bytes/);
  const sequenceCrossed = await post(f.projectId, { ...(await filmBody(f.projectId, f.first, "complete")), sequenceSha256: second.sequenceSha256 });
  assert.equal(sequenceCrossed.status, 409);
  const missing = await post(f.projectId, { ...(await filmBody(f.projectId, f.first, "complete")), exportId: randomUUID() });
  assert.equal(missing.status, 404);
  const unknown = await post(f.projectId, { ...(await filmBody(f.projectId, f.first, "complete")), decision: "finished" });
  assert.equal(unknown.status, 400);
  const extra = await post(f.projectId, { ...(await filmBody(f.projectId, f.first, "complete")), verdict: "approved" });
  assert.equal(extra.status, 400, "a film decision carries no verdict field");
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");

  await appendFile(refToPath(f.first.ref), "changed after it was exported");
  const changed = await decide(f.projectId, f.first, "complete");
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /no longer matches/);
  assert.deepEqual(await getProjectReadOnly(f.projectId), before, "nothing was written");
});

test("a cut saved before film decisions reads as not complete, no other write adds the field, and a malformed record is preserved, not overwritten", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const stored = await editorOf(f.projectId);
  assert.equal(Object.hasOwn(stored, "filmCompletions"), false, "an export and a verdict write no film decision");
  assert.equal(editSequenceFilmCompletion(stored).complete, false);
  /* The shape every cut saved before this unit has, read back from JSON. */
  const old = JSON.parse(JSON.stringify(stored));
  const saved = changeProjectEditor(old, { action: "save-version", name: "Before film decisions" }, identity());
  assert.equal(Object.hasOwn(saved, "filmCompletions"), false, "an unrelated write adds nothing to an old cut");
  assert.equal(projectCutState({ editor: old, finalCut: null, finalCutApproved: true }), "kept", "the legacy kept flag reads as before");
  const malformed = { ...old, filmCompletions: "not a list" };
  assert.equal(editSequenceFilmCompletion(malformed).complete, false, "a malformed record reads as not complete");
  assert.throws(() => changeProjectEditor(malformed, { action: "film-completion", actor: "human", decision: "complete", exportId: f.first.id, sha256: f.first.sha256,
    sequenceSha256: f.first.sequenceSha256, note: null }, identity()), (error) => error.status === 409 && /preserved/.test(error.message));
});

test("the Director reads the film's completion, names the master it stands on, and never says the film is complete over a rejection", async () => {
  const f = await exportedCut();
  assert.equal((await judge(f.projectId, f.first, "approved")).status, 200);
  const unfinished = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.equal(Object.hasOwn(unfinished, "filmComplete"), false, "a cut with no decision reads exactly as before");
  assert.equal((await decide(f.projectId, f.first, "complete")).status, 200);
  const finished = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.deepEqual({ ...finished.filmComplete, recordedAt: "x" }, { exportId: f.first.id, sha256: f.first.sha256, sequenceSha256: f.first.sequenceSha256,
    entryId: f.first.entryId, recordedAt: "x", standing: true, newerMasters: 0 });
  assert.match(directorCurrentEditReviewText(finished), /The artist marked the film complete with this exact export\./);
  assert.equal((await judge(f.projectId, f.first, "rejected")).status, 200);
  const undone = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.equal(undone.filmComplete.standing, false);
  assert.match(directorCurrentEditReviewText(undone), /so the film is not complete/);
  assert.doesNotMatch(directorCurrentEditReviewText(undone), /marked the film complete with this exact export/);
});

test("after Undo back to an older master's edit, the Director does not call the later finished master an earlier export", async () => {
  const f = await exportedCut();
  const second = await f.exportAgain();
  assert.equal((await judge(f.projectId, second, "approved")).status, 200);
  assert.equal((await decide(f.projectId, second, "complete")).status, 200);
  await executeEditSequenceCommand(f.projectId, { expected: (await getEditSequenceReading(f.projectId)).expected, requestId: randomUUID(), action: "undo" });
  const review = directorCurrentEditReview(f.projectId, await getEditSequenceReading(f.projectId));
  assert.equal(review.currentExport.id, f.first.id, "the cut is back on the edit the first master was made from");
  assert.deepEqual([review.filmComplete.exportId, review.filmComplete.standing], [second.id, true], "the film is still complete with the later master");
  assert.doesNotMatch(directorCurrentEditReviewText(review), /earlier export/, "the finished master is the later one");
  assert.match(directorCurrentEditReviewText(review), /The artist marked the film complete with another export; this edit is not part of the finished film\./);
});

test("only the edit-sequence route can reach the film decision writer, and no Director, agent, batch or script names its action", async () => {
  /*
   * The behavioural tests above cannot see WHICH server paths call the writer, and an agent path that did would be the
   * whole defect (the route binds the actor as the human; nothing else should be able to). Read the tree, as
   * tests/edit-sequence-export-verdict.test.mjs does for the verdict.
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
  const callers = [], spellers = [];
  for (const rel of files) {
    if (rel === "lib/projects/edit-sequence-verdict-server.ts") continue;
    const source = await readFile(path.join(ROOT, rel), "utf8");
    if (/recordEditSequenceFilmCompletion/.test(source)) callers.push(rel);
    /* The browser components are the press; the state module is the history owner that records it. */
    if (/film-completion/.test(source) && rel !== "lib/projects/edit-sequence-state.ts" && !rel.startsWith("components/")) spellers.push(rel);
  }
  assert.deepEqual(callers, ["app/api/projects/[projectId]/edit-sequence/route.ts"]);
  assert.deepEqual(spellers, ["app/api/projects/[projectId]/edit-sequence/route.ts"]);
  const routeSource = await readFile(path.join(ROOT, "app/api/projects/[projectId]/edit-sequence/route.ts"), "utf8");
  assert.match(routeSource, /recordEditSequenceFilmCompletion\(projectId, input, "human"\)/, "the route is the artist's press and says so");
});
