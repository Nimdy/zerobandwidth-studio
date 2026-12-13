import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-slow-artifact-cas-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  clearEnhancedClipPreview,
  commitEnhancedClipPreview,
  updateShot,
} = await import("@/lib/projects/store");

const prevClip = ref("shared.mp4", "video/prev");
const nextClip = ref("next.mp4", "video/next");
const enhanced = {
  ref: ref("enhanced.mp4", "export/enhanced"),
  fps: 48,
  createdAt: "2026-07-13T12:00:00.000Z",
};

function shots() {
  const prev = {
    ...mkShot({
      id: "shot-prev",
      index: 0,
      status: "completed",
      stage: "done",
      clip: prevClip,
      clipRunId: "run-prev",
    }),
    output: prevClip,
  };
  const next = {
    ...mkShot({
      id: "shot-next",
      index: 1,
      status: "completed",
      stage: "done",
      clip: nextClip,
      clipRunId: "run-next",
    }),
    output: nextClip,
  };
  return { prev, next };
}

async function writeFixture(value = shots()) {
  const project = mkProject([value.prev, value.next], {
    id: "project-1",
    slug: "slow-artifact-cas",
  });
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
}

async function readShots() {
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  return db.projects[0].shots;
}

beforeEach(async () => {
  await writeFixture();
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("enhance adoption rejects the same filename from another subfolder or Run", async () => {
  const sameFilenameElsewhere = { ...prevClip, subfolder: "video/user-choice" };
  await updateShot("project-1", "shot-prev", {
    clip: sameFilenameElsewhere,
    clipRunId: "run-user",
    output: sameFilenameElsewhere,
  });

  const changedRef = await commitEnhancedClipPreview(
    "project-1",
    "shot-prev",
    prevClip,
    "run-prev",
    enhanced,
  );
  assert.equal(changedRef.outcome, "stale");

  await writeFixture();
  await updateShot("project-1", "shot-prev", { clipRunId: "run-other" });
  const changedRun = await commitEnhancedClipPreview(
    "project-1",
    "shot-prev",
    prevClip,
    "run-prev",
    enhanced,
  );
  assert.equal(changedRun.outcome, "stale");
  assert.equal((await readShots())[0].enhancedClip, undefined);
});

test("enhance adoption and clearing are blocked by an active successor", async () => {
  await updateShot("project-1", "shot-prev", {
    promptId: "successor-run",
    status: "rendering",
    stage: "clip",
  });

  const adoption = await commitEnhancedClipPreview(
    "project-1",
    "shot-prev",
    prevClip,
    "run-prev",
    enhanced,
  );
  assert.equal(adoption.outcome, "stale");

  const clear = await clearEnhancedClipPreview("project-1", "shot-prev");
  assert.equal(clear.outcome, "busy");
});

test("the exact idle source take adopts and clears its enhanced preview", async () => {
  const adoption = await commitEnhancedClipPreview(
    "project-1",
    "shot-prev",
    prevClip,
    "run-prev",
    enhanced,
  );
  assert.equal(adoption.outcome, "applied");
  assert.deepEqual(adoption.shot.enhancedClip, enhanced);

  const clear = await clearEnhancedClipPreview("project-1", "shot-prev");
  assert.equal(clear.outcome, "cleared");
  assert.equal(clear.shot.enhancedClip, null);
});

/*
 * Four join-QA CAS suites were retired on 2026-08-21 with join QA itself: the
 * `joinQaPairKey` provenance test, the two staleness/adjacency tests and the
 * atomic-commit test.
 *
 * They proved a real and careful property - that a join verdict was invalidated
 * when either measured take changed, by subfolder, type or Run provenance. That
 * property was worth having while something scored joins. Nothing does now: the
 * SSIM bands came from a WAN 8-hop chain lab whose engine is deleted, and
 * `joinPairs` never consulted `shotBoundaryMode`, so it scored a producer's
 * deliberate hard cut identically to a failed continuation.
 *
 * The CAS BOUNDARY they exercised is not lost. Motion Polish uses the same
 * `commitEnhancedClipPreview` / `clearEnhancedClipPreview` pair over the same
 * source-clip + Run identity, and the test below still asserts it positively.
 */
test("the Motion Polish CPU caller uses the artifact CAS boundaries", async () => {
  // The join-QA half of this test went with lib/continuity/join-qa-server.ts.
  const motionPolishSource = await fs.readFile(
    path.join(process.cwd(), "lib/projects/motion-polish-server.ts"),
    "utf8",
  );

  assert.match(motionPolishSource, /const sourceClipRunId = shot\.clipRunId \?\? null/);
  assert.match(
    motionPolishSource,
    /commitEnhancedClipPreview\([\s\S]+?sourceClip,[\s\S]+?sourceClipRunId/,
  );
  assert.match(
    motionPolishSource,
    /const discarded = adoption\.outcome !== "applied"/,
  );
  assert.match(
    motionPolishSource,
    /clearEnhancedClipPreview\(input\.projectId, input\.shotId\)/,
  );
  assert.doesNotMatch(motionPolishSource, /updateShot\(/);

});
