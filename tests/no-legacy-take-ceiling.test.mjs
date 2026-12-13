import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

import {
  LTX25_DEFAULT_SECONDS,
  LTX25_MEASURED_SAFE_SECONDS,
  LTX25_UNMEASURED_WARN_SECONDS,
  ltx25Frames,
  ltx25TakeSeconds,
  resolveMotionEngine,
} from "@/lib/comfy/ltx-timing";
import { isLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { validateShotPatch } from "@/lib/projects/validate";

/*
 * 121 frames is a valid LTX 2.5 result, not evidence of a legacy engine.
 * The regression is silently fixing all takes at that length, routing longer
 * takes to a deleted engine, or offering a removed package. Exercise those
 * behaviors without banning legitimate frame counts from code or documentation.
 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

async function walk(dir, out = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      await walk(full, out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const root = new URL("..", import.meta.url).pathname;

test("producer surfaces cannot offer the deleted LTX package", async () => {
  const files = [
    ...(await walk(path.join(root, "components"))),
    ...(await walk(path.join(root, "app"))),
  ];
  const offenders = [];
  for (const file of files) {
    if (/\bltx-i2v\b/.test(stripComments(await fs.readFile(file, "utf8")))) {
      offenders.push(path.relative(root, file));
    }
  }
  assert.deepEqual(offenders, [], "a producer surface names the deleted LTX package");
  assert.equal(isLtxPackageId("ltx-i2v"), false);
  await assert.rejects(fs.access(path.join(root, "templates", "ltx-i2v.json")), { code: "ENOENT" });
});

test("LTX duration validation and frame derivation allow 121 frames without making it a ceiling", () => {
  // Exact expected outputs straddle the former fixed count and include the
  // existing app maximum. These are real validation/resolution/frame callers.
  const requests = [
    { seconds: 1, frames: 25 },
    { seconds: 5, frames: 121 },
    { seconds: 5.04, frames: 121 },
    { seconds: 6, frames: 145 },
    { seconds: 10, frames: 241 },
    { seconds: 16, frames: 385 },
    { seconds: 20, frames: 481 },
  ];
  for (const { seconds, frames } of requests) {
    assert.equal(validateShotPatch({ durationSeconds: seconds }), null, `${seconds}s is accepted`);
    const resolved = ltx25TakeSeconds(seconds);
    assert.equal(resolved, seconds, `${seconds}s is not shortened or replaced with a default`);
    assert.equal(ltx25Frames(resolved, 24), frames, `${seconds}s derives its own frame count`);
    assert.equal(resolveMotionEngine(undefined, seconds), "ltx", `${seconds}s stays on LTX`);
  }
  assert.equal(ltx25Frames(5, 30), 145, "the declared frame rate participates in timing");
  assert.equal(ltx25Frames(5, 12), 57, "frame snapping still follows the 8n+1 grid");
});

test("unset duration uses the current default while invalid requests and new WAN pins are refused", () => {
  assert.equal(ltx25TakeSeconds(undefined), LTX25_DEFAULT_SECONDS);
  assert.equal(ltx25TakeSeconds(null), LTX25_DEFAULT_SECONDS);
  assert.equal(LTX25_DEFAULT_SECONDS, 6);
  for (const seconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 20.01]) {
    assert.match(validateShotPatch({ durationSeconds: seconds }), /Duration must be between 1 and 20 seconds/);
  }
  assert.match(validateShotPatch({ motionEngine: "wan" }), /motionEngine must be 'ltx' or null/);
  assert.equal(resolveMotionEngine("wan", 16), "wan", "a stored WAN pin reaches its refusal instead of silently changing engine");
});

test("the measured take boundary stays distinct from a fixed duration", () => {
  assert.equal(LTX25_MEASURED_SAFE_SECONDS, 16.04, "the recorded measurement boundary");
  assert.equal(LTX25_UNMEASURED_WARN_SECONDS, 17);
  assert.equal(validateShotPatch({ durationSeconds: 19 }), null, "a measurement warning is not an admission ceiling");
});

test("historical Scene Builder timing provenance remains a readable schema value", async () => {
  // This owner is a stored TypeScript union, not a runtime duration policy.
  // Inspect that property specifically; prose elsewhere may contain either number.
  const file = ts.createSourceFile(
    "scene-builder-studio-types.ts",
    await fs.readFile(path.join(root, "lib/projects/scene-builder-studio-types.ts"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const plan = file.statements.find((node) => ts.isInterfaceDeclaration(node) && node.name.text === "SceneBuilderShotPlanV1");
  assert.ok(plan, "the stored plan schema exists");
  const planner = plan.members.find((node) => node.name?.getText(file) === "planner");
  assert.ok(planner && ts.isTypeLiteralNode(planner.type), "the stored planner object remains typed");
  const timing = planner.type.members.find((node) => node.name?.getText(file) === "timingPolicy");
  assert.ok(timing && ts.isUnionTypeNode(timing.type), "timing provenance retains its versioned values");
  const values = timing.type.types.map((node) => ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) ? node.literal.text : null);
  assert.ok(values.includes("semantic-ltx-5.04-v1"), "old plans retain the timing policy that actually made them");
  assert.ok(values.includes("semantic-ltx25-v1"), "current plans name the current lane");
});
