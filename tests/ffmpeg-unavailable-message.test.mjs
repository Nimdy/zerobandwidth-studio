import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

// The two routes that encode on request (Export, the board's animatic) refuse
// with 503 when no ffmpeg resolves. Their message used to name a fixed
// development path (`~/cockpit-audio-venv/bin/pip`) whatever COCKPIT_PYTHON
// said. It must name the interpreter this server is configured with.
//
// No ffmpeg can resolve here: COCKPIT_PYTHON points at a file that does not
// exist and PATH holds one empty directory. resolveFfmpeg() reads both lazily
// and this file is its own process, so the cache starts empty.
const empty = mkdtempSync(path.join(os.tmpdir(), "zb-no-ffmpeg-"));
const configured = path.join(empty, "configured-studio-python", "bin", "python");
process.env.COCKPIT_PYTHON = configured;
process.env.PATH = empty;

const { ffmpegAvailable, ffmpegUnavailableMessage } = await import("@/lib/comfy/ffmpeg");
const exportRoute = await import("@/app/api/projects/[projectId]/export/route");
const animaticRoute = await import("@/app/api/projects/[projectId]/storyboard-board/animatic/route");

const ctx = { params: Promise.resolve({ projectId: "no-such-project" }) };
const post = () =>
  new Request("http://sandbox/api/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });

test("the sandbox really has no ffmpeg", async () => {
  assert.equal(await ffmpegAvailable(), false);
});

test("the ffmpeg refusal names the configured interpreter, never a fixed development path", () => {
  const words = ffmpegUnavailableMessage();
  assert.ok(words.includes(`${configured} -m pip install imageio-ffmpeg`), words);
  assert.doesNotMatch(words, /cockpit-audio-venv/);
  assert.equal(ffmpegUnavailableMessage("/opt/py/bin/python3").includes("/opt/py/bin/python3 -m pip"), true);
});

for (const [name, route] of [
  ["Export", exportRoute],
  ["storyboard animatic", animaticRoute],
]) {
  test(`${name} refuses with the configured interpreter in its words`, async () => {
    const response = await route.POST(post(), ctx);
    assert.equal(response.status, 503);
    const { error } = await response.json();
    assert.equal(error, ffmpegUnavailableMessage());
    assert.ok(error.includes(configured), error);
    assert.doesNotMatch(error, /cockpit-audio-venv/);
  });
}
