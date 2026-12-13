/**
 * ADMISSION HASHES WHAT THE STORE HASHES, setting included (#58).
 *
 * The scene band's setting is inside a panel's composed prompt, which is the
 * CAS token. Admission composes it once into the payload, and the store
 * recomputes it at claim and at adopt. If admission ever composed WITHOUT the
 * setting while the store composed WITH it, every panel in a band with a
 * setting would claim as `diverged`, permanently, and nothing in tsc would say
 * so -- the argument is a string either way. So this drives the real admission
 * path with the real compiler and a ledger stub that captures the payload
 * instead of writing, and compares its token to the store's own derivation.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "panel-admission-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const SERVER = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const CONTRACT = await import("@/lib/projects/storyboard-panel-contract");
const BT = await import("@/lib/projects/storyboard-board-types");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const PROJECT = { id: "proj-1", width: 1920, height: 1088 };
const PANEL = {
  id: "panel-1", order: 0, sceneNumber: 1, beat: "the approach", camera: "static",
  sketchPrompt: "a raised walkway between two towers", seed: 7,
  art: null, artRunId: null, lastRunId: null, renderError: null,
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z",
};
const BOARD = {
  id: "board-1", title: "Live board", panels: [PANEL],
  sceneSetting: { 1: "the rooftop at dusk, wet gravel" },
  /* A sketch is drawn inside a decided direction (#167). */
  styleContract: { version: 3, world: "a city of towers", staging: "", light: "", filmLook: "", tags: "", styleTags: "" },
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z",
};

test("a panel is not sketched before a direction is chosen or a look locked, and the refusal says why (#167)", async () => {
  const { styleContract: _decided, ...undecided } = BOARD;
  await assert.rejects(
    () => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, {
      getBoard: async () => undecided,
      getProject: async () => PROJECT,
      activeJob: () => null,
      latestJob: () => null,
      createAdmitting: () => { throw new Error("the ledger must not be reached"); },
    }),
    (error) => error.code === "no-direction" && error.status === 409 && /Choose a direction first/.test(error.message),
  );
});

/** Drive admission up to the ledger write, capture what it would have written. */
async function capturedPayload(board) {
  let captured = null;
  await assert.rejects(
    () => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, {
      getBoard: async () => board,
      getProject: async () => PROJECT,
      activeJob: () => null,
      latestJob: () => null,
      createAdmitting: ({ payload }) => {
        captured = payload;
        throw new Error("captured; the ledger is not written by this test");
      },
    }),
    /could not be initialized/,
  );
  assert.ok(captured, "admission must reach the ledger write with a payload");
  return captured;
}

test("the payload admission would write carries the band's setting in its source token", async () => {
  const payload = await capturedPayload(BOARD);
  /* The prompt slot is what ComfyUI renders; the setting must be in it, after the producer's words. */
  const bound = payload.bindings.find((binding) => binding.slotId === "prompt")?.value;
  assert.equal(typeof bound, "string");
  assert.match(bound, /the rooftop at dusk, wet gravel/);
  assert.ok(
    bound.startsWith("a raised walkway between two towers. the rooftop at dusk, wet gravel"),
    bound,
  );
});

test("admission's token equals the store's derivation, so claim cannot diverge on the setting", async () => {
  const payload = await capturedPayload(BOARD);
  const storeSide = CONTRACT.storyboardPanelSourceSha256(
    CONTRACT.storyboardPanelSourceSnapshot(
      PROJECT, PANEL,
      BT.storyboardBoardStyleContract(BOARD),
      BT.storyboardBoardSketchFidelity(BOARD),
      BT.storyboardBoardSketchMedium(BOARD),
      BT.storyboardSceneSetting(BOARD, PANEL.sceneNumber),
    ),
  );
  assert.equal(payload.resource.sourceSha256, storeSide);

  /* And a board WITHOUT a setting still agrees, byte for byte, with the pre-#58 token. */
  const bare = { ...BOARD, sceneSetting: undefined };
  const barePayload = await capturedPayload(bare);
  const bareStoreSide = CONTRACT.storyboardPanelSourceSha256(
    CONTRACT.storyboardPanelSourceSnapshot(
      PROJECT, PANEL,
      BT.storyboardBoardStyleContract(bare),
      BT.storyboardBoardSketchFidelity(bare),
      BT.storyboardBoardSketchMedium(bare),
      "",
    ),
  );
  assert.equal(barePayload.resource.sourceSha256, bareStoreSide);
  assert.notEqual(barePayload.resource.sourceSha256, payload.resource.sourceSha256);
});
