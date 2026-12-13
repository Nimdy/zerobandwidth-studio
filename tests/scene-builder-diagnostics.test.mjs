import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-scene-diagnostics-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
const {
  readSceneBuilderAnalysisDiagnostic,
  saveSceneBuilderAnalysisDiagnostic,
} = await import("@/lib/projects/scene-builder-files");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("analysis diagnostics retain exact failed phase output outside project state", async () => {
  const diagnostic = {
    version: 1,
    batchId: "batch-1",
    projectId: "project-1",
    scope: { kind: "project" },
    status: "failed",
    currentPhase: "source art 1/1",
    sources: [{ sourceIndex: 1, artifactId: "a".repeat(64), originalName: "board.png", declaredRole: "series-style-bible" }],
    phases: [{ name: "source-art", sourceIndex: 1, status: "failed", startedAt: "2026-07-19T00:00:00.000Z", completedAt: "2026-07-19T00:01:00.000Z", responseSha256: "b".repeat(64), raw: "{broken", error: "malformed JSON" }],
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "2026-07-19T00:01:00.000Z",
  };
  await saveSceneBuilderAnalysisDiagnostic(diagnostic);
  const stored = JSON.parse(await fs.readFile(path.join(tmp, "scene-builder-diagnostics", "project-1", "batch-1.json"), "utf8"));
  assert.equal(stored.phases[0].raw, "{broken");
  assert.equal(stored.status, "failed");
  assert.deepEqual(await readSceneBuilderAnalysisDiagnostic("project-1", "batch-1"), diagnostic);
  assert.equal(await readSceneBuilderAnalysisDiagnostic("project-1", "missing"), null);
  assert.equal(await readSceneBuilderAnalysisDiagnostic("../escape", "batch-1"), null);
  await assert.rejects(
    saveSceneBuilderAnalysisDiagnostic({ ...diagnostic, projectId: "../escape" }),
    /Invalid Scene Builder analysis batch locator/,
  );
});
