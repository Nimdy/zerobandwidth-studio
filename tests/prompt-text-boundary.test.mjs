import { test } from "node:test";
import assert from "node:assert/strict";
import { after } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  PROMPT_TEXT_MAX_LENGTH,
  validatePromptText,
} from "@/lib/projects/prompt-text";
import { validateAddShotInput, validateShotPatch } from "@/lib/projects/validate";

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-prompt-boundary-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = storeDir;
const {
  addShot,
  applyShotPatches,
  createProject,
  createShotsFromStoryboard,
  getProject,
  updateShot,
} = await import("@/lib/projects/store");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(storeDir, { recursive: true, force: true });
});

test("prompt text accepts exact draft bytes, including blank drafts and deliberate whitespace", () => {
  const values = [
    "",
    " \t\r\n ",
    "  A subject crosses frame.\r\nCamera remains still.\t ",
    "x".repeat(PROMPT_TEXT_MAX_LENGTH),
  ];

  for (const value of values) {
    const before = value;
    assert.equal(validatePromptText(value, "draft"), null);
    assert.equal(value, before);
  }
});

test("executable prompt text must be nonblank without rewriting its accepted bytes", () => {
  assert.match(validatePromptText("", "executable"), /non-whitespace/i);
  assert.match(validatePromptText(" \t\r\n ", "executable"), /non-whitespace/i);

  const exact = "  Subject moves left.\r\nCamera holds.  ";
  assert.equal(validatePromptText(exact, "executable"), null);
  assert.equal(exact, "  Subject moves left.\r\nCamera holds.  ");
});

test("prompt text rejects non-strings, oversize input, C0 controls, and DEL", () => {
  for (const value of [null, 42, {}, []]) {
    assert.match(validatePromptText(value, "draft"), /string/i);
  }
  assert.match(
    validatePromptText("x".repeat(PROMPT_TEXT_MAX_LENGTH + 1), "draft"),
    new RegExp(String(PROMPT_TEXT_MAX_LENGTH)),
  );
  for (const control of ["\0", "\u0001", "\u0008", "\u000b", "\u000c", "\u000e", "\u001f", "\u007f"]) {
    assert.match(
      validatePromptText(`before${control}after`, "draft"),
      /control/i,
      `accepted ${JSON.stringify(control)}`,
    );
  }
  for (const allowed of ["\t", "\n", "\r"]) {
    assert.equal(validatePromptText(`before${allowed}after`, "draft"), null);
  }
});

test("shot draft validation accepts blank exact text and rejects unsafe prompt values", () => {
  assert.equal(validateShotPatch({ prompt: "" }), null);
  assert.equal(validateShotPatch({ prompt: "  exact draft\r\n" }), null);
  assert.match(validateShotPatch({ prompt: 42 }), /string/i);
  assert.match(validateShotPatch({ prompt: "bad\0prompt" }), /control/i);
  assert.match(
    validateShotPatch({ prompt: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) }),
    new RegExp(String(PROMPT_TEXT_MAX_LENGTH)),
  );
  assert.equal(validateShotPatch({ motionPrompt: "  exact motion\r\n" }), null);
  assert.equal(validateShotPatch({ motionPrompt: null }), null);
  assert.match(validateShotPatch({ motionPrompt: "bad\0motion" }), /motionPrompt.*control/i);
});

test("shot creation input fails closed on malformed bodies and fields", () => {
  for (const body of [null, [], "shot", 42]) {
    assert.match(validateAddShotInput(body), /object/i);
  }
  for (const [field, value] of [
    ["label", 42],
    ["section", {}],
    ["energy", 42],
    ["energy", "extreme"],
    ["sceneNumber", "1"],
    ["sceneNumber", -1],
  ]) {
    assert.ok(validateAddShotInput({ [field]: value }), `${field} accepted ${JSON.stringify(value)}`);
  }
  assert.equal(
    validateAddShotInput({
      label: "Shot",
      section: "Verse",
      energy: "medium",
      sceneNumber: 1,
      prompt: "  exact\r\nprompt\t ",
    }),
    null,
  );
});

test("shot store preserves accepted prompt bytes and rejects unsafe create and update values", async () => {
  const project = await createProject({ name: "Prompt boundary" });
  const exact = "  Subject crosses frame.\r\nCamera holds.\t ";
  const shot = await addShot(project.id, { prompt: exact });
  assert.equal(shot.prompt, exact);

  const blank = await addShot(project.id, { prompt: "\t\r\n " });
  assert.equal(blank.prompt, "\t\r\n ");

  await assert.rejects(
    () => addShot(project.id, { prompt: "bad\0prompt" }),
    /control/i,
  );
  await assert.rejects(
    () => updateShot(project.id, shot.id, { prompt: 42 }),
    /string/i,
  );
  await assert.rejects(
    () => updateShot(project.id, shot.id, { prompt: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) }),
    new RegExp(String(PROMPT_TEXT_MAX_LENGTH)),
  );

  const replacement = "  Replacement stays exact.\n ";
  await updateShot(project.id, shot.id, { prompt: replacement });
  const reloaded = await getProject(project.id);
  assert.equal(reloaded.shots.find((candidate) => candidate.id === shot.id).prompt, replacement);
});

test("shot create and PATCH routes expose prompt validation before store mutation", async () => {
  const createRoute = await fs.readFile(
    new URL("../app/api/projects/[projectId]/shots/route.ts", import.meta.url),
    "utf8",
  );
  const patchRoute = await fs.readFile(
    new URL("../app/api/projects/[projectId]/shots/[shotId]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(createRoute, /validateAddShotInput\([\s\S]+?status:\s*400/);
  assert.match(patchRoute, /Array\.isArray\(body\)/);
  assert.match(patchRoute, /validateShotPatch\(patch\)[\s\S]+?status:\s*400/);
});

test("bulk PANEL creation also refuses unsafe persisted draft prompt text", async () => {
  /*
   * This drove `createShotsFromStoryboard`, the second door into the shot list,
   * which is DELETED. A pasted storyboard now becomes PANELS, so the bulk
   * writer whose text boundary matters is `addStoryboardPanel` -- and the same
   * property has to hold there, because a NUL in a panel's prose rides into the
   * composed prompt and into the hashed source token.
   */
  const project = await createProject({ name: "Bulk prompt boundary" });
  const { createStoryboardBoard, addStoryboardPanel } = await import("@/lib/projects/store");
  await createStoryboardBoard(project.id, "A board");

  await assert.rejects(
    () => addStoryboardPanel(project.id, { beat: "Unsafe", sketchPrompt: "bad\0prompt" }),
    /control/i,
  );
  await assert.rejects(
    () => addStoryboardPanel(project.id, { beat: "bad\0beat", sketchPrompt: "a wet platform" }),
    /control/i,
  );

  const after = await getProject(project.id);
  assert.equal(after.storyboardBoard.panels.length, 0, "a refused panel must write nothing");
  assert.equal(after.shots.length, 0);
});

test("batch shot patches validate atomically and preserve accepted prompt bytes", async () => {
  const project = await createProject({ name: "Batch prompt boundary" });
  const shot = await addShot(project.id, { prompt: "original" });

  await assert.rejects(
    () => applyShotPatches(project.id, [
      { shotId: shot.id, patch: { prompt: "would be partial" } },
      { shotId: shot.id, patch: { prompt: "bad\u007fprompt" } },
    ]),
    /control/i,
  );
  assert.equal(
    (await getProject(project.id)).shots.find((candidate) => candidate.id === shot.id).prompt,
    "original",
  );

  const exact = "  accepted batch bytes\r\nremain\t ";
  await applyShotPatches(project.id, [{ shotId: shot.id, patch: { prompt: exact } }]);
  assert.equal(
    (await getProject(project.id)).shots.find((candidate) => candidate.id === shot.id).prompt,
    exact,
  );
});
