import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

/*
 * A FILM'S MASTER IS EXPORTED FROM EDIT, AND IT ASKS FOR ITS OWN REVIEW (2026-11-22). Take 6's master came from Edit ›
 * Export › "Export the master" (`edit-sequence-server.ts`), which never calls `exportProject` and never sets
 * `project.finalCut`; with only the legacy export asking, a Film got no automatic review at all. Here the real editor
 * command boundary exports with the real ffmpeg on a tiny take. The review's owner is a recorder: its own rules (the
 * Spark only, once per source, still the master) are tests/director-quality-after-export.test.mjs.
 */
const asks = [];
mock.module("@/lib/director/quality-review-server", { namedExports: {
  queueDirectorQualityReviewAfterExport: async (projectId, master) => { asks.push({ projectId, master }); },
} });
const { resolveFfmpeg, refToPath } = await import("@/lib/comfy/ffmpeg");
const { createProject, addShot, updateShot, getProjectReadOnly } = await import("@/lib/projects/store");
const { executeEditSequenceCommand, getEditSequenceReading } = await import("@/lib/projects/edit-sequence-server");

const askedFor = projectId => asks.filter(ask => ask.projectId === projectId);
async function settled(projectId, count) {
  for (let tick = 0; tick < 300 && askedFor(projectId).length < count; tick++) await new Promise(resolve => setTimeout(resolve, 10));
  await new Promise(resolve => setTimeout(resolve, 100)); // and nothing more arrives after it
  return askedFor(projectId);
}

test("each master exported from Edit asks once for its own review; a changed cut's new master asks again; a failed export asks nothing", async () => {
  const take = { filename: `${randomUUID()}.mkv`, subfolder: "director-quality-editor-export", type: "output" };
  await mkdir(path.dirname(refToPath(take)), { recursive: true });
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-f", "lavfi", "-i", "color=blue:s=64x64:r=24", "-frames:v", "24", "-c:v", "ffv1", "-threads", "2", refToPath(take)]);
  const project = await createProject({ name: `Editor master review ${randomUUID().slice(0, 6)}` }), shot = await addShot(project.id, { label: "The take", prompt: "The artist's words." });
  await updateShot(project.id, shot.id, { clip: take, clipRunId: "editor-master-take", durationSeconds: 1, status: "completed", stage: "done" });
  const command = async payload => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  const place = (sourceId, startFrame) => ({ action: "commands", commands: [{ kind: "insert", instance: { id: randomUUID(), sourceId, trackId: "v1", startFrame,
    inFrame: 0, outFrame: 12, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 } }] });
  await command({ action: "create", from: "empty" });
  const imported = await command({ action: "import-source", sourceKey: (await getEditSequenceReading(project.id)).sources.find(source => source.shotId === shot.id).key });
  await command(place(imported.importedSourceId, 0));

  const request = { action: "export", expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID() };
  const first = (await executeEditSequenceCommand(project.id, request)).editor.exports.at(-1);
  assert.deepEqual(await settled(project.id, 1), [{ projectId: project.id, master: first.ref }], "the master it published, once");
  assert.equal((await getProjectReadOnly(project.id)).finalCut ?? null, null, "a Film's master is not the legacy finalCut");
  assert.equal((await executeEditSequenceCommand(project.id, request)).replayed, true);
  assert.equal((await settled(project.id, 1)).length, 1, "a replayed request publishes nothing and asks nothing");

  await command(place(imported.importedSourceId, 12));
  const second = (await command({ action: "export" })).editor.exports.at(-1);
  assert.notDeepEqual(second.ref, first.ref);
  assert.deepEqual(await settled(project.id, 2), [{ projectId: project.id, master: first.ref }, { projectId: project.id, master: second.ref }], "the changed cut's new master asks again");

  await appendFile(refToPath(take), "the take changed after it was cut");
  await assert.rejects(command({ action: "export" }), /match|changed/i);
  assert.equal((await settled(project.id, 3)).length, 2, "an export that did not publish asks for nothing");
});
