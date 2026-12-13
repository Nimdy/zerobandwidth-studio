/**
 * A SHOT'S KEYFRAME AS A LAB START PICTURE: pixels only, project untouched.
 *
 * Image → Video lets the artist start from a shot's keyframe. The picker reads
 * `GET /api/lab/sources/keyframes` (project names, shot labels, keyframe files: no
 * words, cast, place or look), and choosing one POSTs `{ fromShot }` to
 * `/api/lab/inputs`, which copies the picture into the Lab's content-addressed
 * store under its own SHA-256. Held here through the real routes and the real
 * project store: the digest is the file's, the project bytes do not change,
 * and a missing shot or keyframe is refused by name.
 *
 * Break-tested 2026-09-26: copying the keyframe with the shot's prompt in the
 * listing (adding `prompt: shot.prompt` to the keyframe sources route) fails the first
 * test; restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sharp = (await import("sharp")).default;
const inputsRoute = await import("@/app/api/lab/inputs/route");
const sourcesRoute = await import("@/app/api/lab/sources/keyframes/route");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const json = (body) => new Request("http://localhost/api/lab/inputs", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("a shot's keyframe is listed without its words and copied by its own digest; the project is not written", async () => {
  const bytes = await sharp({ create: { width: 96, height: 54, channels: 3, background: { r: 12, g: 34, b: 56 } } }).png().toBuffer();
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, "keyframes"), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, "keyframes", "kf.png"), bytes);
  const withKeyframe = { ...mkShot({ id: "lit", label: "01-wide", prompt: "Zero stands in the rain, a secret composed line" }), keyframe: { filename: "kf.png", subfolder: "keyframes", type: "output" } };
  const without = { ...mkShot({ id: "dark", label: "02-close", prompt: "nothing yet" }), keyframe: null };
  const project = mkProject([withKeyframe, without], { id: "lab-src", slug: "lab-src", name: "Between Us" });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const before = await fs.readFile(DB_FILE(), "utf8");

  const listed = await (await sourcesRoute.GET()).json();
  assert.deepEqual(listed.projects, [{
    projectId: "lab-src",
    name: "Between Us",
    shots: [{ shotId: "lit", label: "01-wide", keyframe: { filename: "kf.png", subfolder: "keyframes", type: "output" } }],
  }], "only the picture's file and its label: no prompt, cast or look");

  const copied = await inputsRoute.POST(json({ fromShot: { projectId: "lab-src", shotId: "lit" } }));
  assert.equal(copied.status, 200, await copied.clone().text());
  const { input } = await copied.json();
  assert.equal(input.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(input.width, 96);
  assert.deepEqual(input.ref, { filename: `${input.sha256}.png`, subfolder: "lab/inputs", type: "output" });

  const noKeyframe = await inputsRoute.POST(json({ fromShot: { projectId: "lab-src", shotId: "dark" } }));
  assert.equal(noKeyframe.status, 409);
  assert.match((await noKeyframe.json()).error, /no keyframe yet/);
  const missing = await inputsRoute.POST(json({ fromShot: { projectId: "lab-src", shotId: "nope" } }));
  assert.equal(missing.status, 404);
  const extra = await inputsRoute.POST(json({ fromShot: { projectId: "lab-src", shotId: "lit", prompt: "x" } }));
  assert.equal(extra.status, 400, "the shot reference carries nothing but its two ids");
  assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the project was read, never written");
});
