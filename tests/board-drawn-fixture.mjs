import fs from "node:fs/promises";

/**
 * TEST FIXTURE: give a board's panels a settled sketch, the state the board's sketch pass leaves (a drawn picture, no
 * Run in flight). A board is approved and built only once every panel is drawn (`storyboard-undrawn.ts`); tests about
 * approval, findings and the build start from a drawn board, as an artist's board does. Written into the sandbox
 * store's db.json directly, because the only writer of panel art is a settled GPU Run (`adoptStoryboardPanelRender`).
 * `except` leaves the panel at that board position undrawn.
 */
export async function drawEveryPanel(dbFile, projectId, { except = null } = {}) {
  const db = JSON.parse(await fs.readFile(dbFile, "utf8"));
  const project = db.projects.find((row) => row.id === projectId);
  if (!project?.storyboardBoard) throw new Error("drawEveryPanel: the project has no board");
  for (const panel of project.storyboardBoard.panels) {
    if (except !== null && panel.order === except) continue;
    panel.art = panel.art ?? {
      ref: { filename: `sketch-${panel.id}.png`, subfolder: "storyboard/test", type: "output" },
      runId: `fixture-${panel.id}`, width: 1024, height: 576, sourceSha256: "0".repeat(64), settledAt: "2026-12-08T00:00:00.000Z",
    };
    panel.artRunId = null;
  }
  await fs.writeFile(dbFile, JSON.stringify(db, null, 2), "utf8");
}

/**
 * The same state through the store's own claim and adoption, as a settled sketch Run leaves it, for a test whose store
 * does not read the sandbox db.json directly (its data directory is set by a harness after the store was imported).
 * `store` is that test's `@/lib/projects/store` module.
 */
export async function drawEveryPanelThroughStore(store, projectId) {
  const { randomUUID } = await import("node:crypto");
  const { storyboardPanelCurrentSourceSha256 } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
  for (const { id } of (await store.getProject(projectId)).storyboardBoard.panels) {
    const project = await store.getProject(projectId), board = project.storyboardBoard, runId = randomUUID();
    const sha = await storyboardPanelCurrentSourceSha256(project, board, board.panels.find((panel) => panel.id === id));
    if ((await store.claimStoryboardPanelRender(projectId, id, runId, sha)).outcome !== "claimed") throw new Error(`drawEveryPanelThroughStore: ${id} was not claimed`);
    const ref = { filename: `panel-${runId}.png`, subfolder: "storyboard", type: "output" };
    if ((await store.adoptStoryboardPanelRender(projectId, id, runId, sha, { ref, width: 1024, height: 576 })).outcome !== "adopted") throw new Error(`drawEveryPanelThroughStore: ${id} was not adopted`);
  }
}
