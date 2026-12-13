import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-prompt-admission-"));
const projectDataDir = path.join(tmp, "project-data");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const recoveryAuthority = await import("@/lib/recovery/authority");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { queueRenderStage } = await import("@/lib/projects/render-stage-server");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

async function writeFixture(prompt, suffix, projectOverrides = {}, shotOverrides = {}) {
  const shot = {
    ...mkShot({
      id: `shot-${suffix}`,
      keyframe: ref("source.png", "keyframes"),
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
    }),
    label: `Prompt admission ${suffix}`,
    prompt,
    method: "motion",
    ...shotOverrides,
  };
  const project = mkProject([shot], {
    id: `project-${suffix}`,
    slug: `project-${suffix}`,
    renderQuality: "draft",
    ...projectOverrides,
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  return { project, shot };
}

test("final render admission rejects unsafe executable prompt text before creating a Run", async () => {
  const values = ["", " \t\r\n ", "bad\0prompt", "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1)];
  for (const [index, prompt] of values.entries()) {
    const { project, shot } = await writeFixture(prompt, String(index));
    await assert.rejects(
      enqueueRenderStageJob(
        {
          projectId: project.id,
          shotId: shot.id,
          stage: "clip",
          lane: "ltx-template-reference",
        },
        { startGpuWorker: () => {} },
      ),
      (error) => {
        assert.equal(error?.status, 400);
        assert.match(error?.message ?? "", /prompt/i);
        return true;
      },
      JSON.stringify(prompt),
    );
  }
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("the final compilation boundary independently rejects unsafe prompt text", async () => {
  const { project, shot } = await writeFixture("bad\u007fprompt", "final");
  await assert.rejects(
    queueRenderStage({
      projectId: project.id,
      shotId: shot.id,
      stage: "clip",
      lane: "ltx-template-reference",
    }),
    (error) => {
      assert.equal(error?.status, 400);
      assert.match(error?.message ?? "", /control/i);
      return true;
    },
  );
});

test("public-alpha rejects a managed WAN lane before prompt composition or Run creation", async () => {
  const { project, shot } = await writeFixture(
    "A dancer crosses the rehearsal hall",
    "managed-composed-admission",
    { mood: "cold blue\0practicals" },
    { motionEngine: "wan" },
  );
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId: project.id,
        shotId: shot.id,
        stage: "clip",
      },
      { startGpuWorker: () => {} },
    ),
    (error) => {
      assert.equal(error?.status, 409);
      assert.equal(
        error?.message,
        recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
      );
      return true;
    },
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("managed final compilation independently rejects unsafe composed text", async () => {
  const { project, shot } = await writeFixture(
    "A dancer crosses the rehearsal hall",
    "managed-composed-final",
    { colorWorld: "cyan\u007famber" },
    { motionEngine: "wan" },
  );
  await assert.rejects(
    queueRenderStage({
      projectId: project.id,
      shotId: shot.id,
      stage: "clip",
    }),
    (error) => {
      assert.equal(error?.status, 400);
      assert.match(error?.message ?? "", /control/i);
      return true;
    },
  );
});
