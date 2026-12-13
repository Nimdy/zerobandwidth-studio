import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/*
 * THE CUT STARTS A FILM CLIP PAST ITS LEAD, AND ONLY A CLIP RENDERED WITH ONE (owner, 2026-12-06: "there is always about
 * .6 seconds before motion of a char... or anything in all the shots ... this is why we add .6 seconds to any shot";
 * "Whole seconds on screen"). A Film shot's Run asks the graph for 0.6 s before its slot; adoption records that lead
 * against the Run; the export, the current-cut sequence and the Film editor's monitor start that clip 0.6 s in. A clip
 * rendered before the lead, or a take put back from before it, plays from its first frame.
 */
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-film-clip-lead-"));
const projectDataDir = path.join(tmp, "project-data");
const comfyOutputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = path.join(tmp, "comfy-input");
process.env.COMFY_OUTPUT_DIR = comfyOutputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const { commitVerifiedReferenceClip, getProject } = await import("@/lib/projects/store");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { projectExportSource } = await import("@/lib/projects/export-source");
const { filmEditorClipInSeconds } = await import("@/lib/projects/film-editor-model");
const { FILM_CLIP_LEAD_SECONDS, shotClipInSeconds } = await import("@/lib/projects/film-clip-handle");
const { ltx25Frames } = await import("@/lib/comfy/ltx-timing");

const keyframe = ref("source.png", "keyframes");
const oldClip = ref("before-the-lead.mp4", "video/prior");
const newClip = ref("with-the-lead.mp4", "video/reference");
const film = { version: 1, timing: "frames" };

function projectFixture(id, { isFilm = true } = {}) {
  const shot = {
    ...mkShot({ id: "shot-1", keyframe, clip: oldClip, clipRunId: "run-before", status: "completed", stage: "done", durationSeconds: 5, fps: 24 }),
    label: "Opening", output: oldClip, prompt: "She walks to the window.",
    ...(isFilm ? { film } : {}),
  };
  return mkProject([shot], { id, slug: id, renderQuality: "draft", updatedAt: "2026-12-06T00:00:00.000Z" });
}

async function writeProjects(projects) {
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(path.join(projectDataDir, "db.json"), JSON.stringify({ projects, __itemsMigrated: true }), "utf8");
  await fs.mkdir(path.join(comfyOutputDir, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(comfyOutputDir, keyframe.subfolder, keyframe.filename), "film clip lead keyframe bytes");
}

async function renderAndAdopt(projectId) {
  const queued = await enqueueRenderStageJob({ projectId, shotId: "shot-1", stage: "clip", lane: "ltx-template-reference" },
    { startGpuWorker: () => {} });
  const job = jobs.getJob(queued.jobId);
  const adoption = await commitVerifiedReferenceClip(projectId, "shot-1", job.id, newClip, job.payload.referenceSnapshot);
  assert.equal(adoption.outcome, "adopted");
  return { job, shot: adoption.shot };
}

const editorShot = (shot) => ({ shot, picture: { video: shot.clip } });

after(async () => {
  for (const key of ["COCKPIT_DB_PATH", "ZB_TEST_PROJECT_DATA_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"]) delete process.env[key];
  await fs.rm(tmp, { recursive: true, force: true });
});

test("a new Film clip is rendered with its lead, and the cut starts it 0.6 s in", async () => {
  const project = projectFixture("film-lead-new");
  await writeProjects([project]);
  const before = (await getProject(project.id)).shots[0];
  assert.equal(shotClipInSeconds(before), 0, "the clip rendered before the lead plays from its first frame");
  assert.equal(projectExportSource(await getProject(project.id)).plan.clips[0].startSeconds, undefined,
    "its cut record is what it was before the lead existed");

  const { job, shot } = await renderAndAdopt(project.id);
  const requested = job.payload.referenceSnapshot.timeline.requestedDurationSeconds;
  assert.ok(ltx25Frames(requested, 24) >= 24 * (FILM_CLIP_LEAD_SECONDS + 5), "the Run asked for the lead and the whole hold");
  assert.equal(shot.durationSeconds, 5, "the hold on screen is unchanged");
  assert.deepEqual(shot.clipLeads, { [job.id]: FILM_CLIP_LEAD_SECONDS }, "adoption records the lead against its Run");

  const adopted = await getProject(project.id);
  const clip = projectExportSource(adopted).plan.clips[0];
  assert.equal(clip.startSeconds, FILM_CLIP_LEAD_SECONDS, "the export and the current-cut sequence start it past the lead");
  assert.equal(clip.seconds, 5, "and play its hold, not a stretched one");
  assert.equal(filmEditorClipInSeconds(editorShot(adopted.shots[0])), FILM_CLIP_LEAD_SECONDS, "the Film editor's monitor starts it there too");

  /* The take from before the lead, put back, plays from its first frame; the new one keeps its lead. */
  const putBack = { ...adopted.shots[0], clip: oldClip, clipRunId: "run-before" };
  assert.equal(shotClipInSeconds(putBack), 0);
  assert.equal(projectExportSource({ ...adopted, shots: [putBack] }).plan.clips[0].startSeconds, undefined);
  assert.equal(filmEditorClipInSeconds(editorShot(putBack)), 0);
});

test("a shot that is not a Film's records no lead and plays its clip from the first frame", async () => {
  const project = projectFixture("film-lead-not-film", { isFilm: false });
  await writeProjects([project]);
  const { shot } = await renderAndAdopt(project.id);
  assert.equal(shot.clipLeads, undefined, "no field is written, so its record is as before");
  assert.equal(projectExportSource(await getProject(project.id)).plan.clips[0].startSeconds, undefined);
});
