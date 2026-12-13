/**
 * THE STORYBOARD PLANS. NOTHING ON IT WRITES A SHOT (#109, 2026-09-02).
 *
 * For one day the Storyboard tab carried a Produce mode: tiles that PATCHed a
 * shot, a drawer that admitted keyframe and clip Runs, kept takes, uploaded
 * frames. The owner withdrew it as "a limp mode of configuration" -- a thinner
 * copy of the shot card on the planning surface, which is planning living
 * half in two places. Production is the Scenes / Shots tab, and this holds
 * the boundary by directory: everything under `components/storyboard/` is
 * planning, so none of it may call a shot-writing client function. The one
 * door from the board to shots is Build, which creates them and edits none.
 *
 * Comments are stripped before matching so prose about the rule cannot break
 * it, and the check is a positive one on imports: a shot writer imported
 * anywhere in the directory fails, whatever it is called locally.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const STORYBOARD_DIR = path.join(process.cwd(), "components/storyboard");

/** The api-client functions that write or render ONE SHOT. Build is not here: it creates shots and is the door. */
const SHOT_WRITERS = [
  "patchShot",
  "renderStage",
  "approveShot",
  "reviewShot",
  "restoreShotTake",
  "stopShotRender",
  "uploadShotKeyframe",
  "pickShotKeyframe",
  "renderProjectKeyframe",
  "renderProjectKeyframeConditioned",
];

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("no component under components/storyboard imports a shot writer from the api-client", async () => {
  const files = (await fs.readdir(STORYBOARD_DIR)).filter((name) => name.endsWith(".tsx"));
  assert.ok(files.length >= 10, `the storyboard directory should still be populated, found ${files.length} files`);
  const offenders = [];
  for (const name of files) {
    const source = stripComments(await fs.readFile(path.join(STORYBOARD_DIR, name), "utf8"));
    const imports = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/lib\/api-client"/g)]
      .flatMap((m) => m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean));
    for (const writer of SHOT_WRITERS) {
      if (imports.includes(writer)) offenders.push(`${name} imports ${writer}`);
    }
  }
  assert.deepEqual(offenders, [], `the storyboard plans; a shot editor belongs on the Scenes / Shots tab:\n  ${offenders.join("\n  ")}`);
});

test("the shot card, on the Scenes / Shots tab, is where the shot writers live", async () => {
  const source = stripComments(await fs.readFile(path.join(process.cwd(), "components/shot-card.tsx"), "utf8"));
  for (const writer of ["patchShot", "renderStage", "uploadShotKeyframe", "approveShot"]) {
    assert.match(source, new RegExp(`\\b${writer}\\b`), `${writer} must still be reachable from the one configuration surface`);
  }
});
