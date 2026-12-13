/**
 * THE CAPTION WRITER (owner 2026-11-12, on the Add sheet: "AI suggest auto populate or the user can
 * do it manually"): `POST /api/training/sets/[setId]/caption-suggestion` and its server.
 *
 * Held:
 *   1. a frame is captioned from THAT frame's pixels: the vision model is handed frame N of the take's
 *      own file (a synthetic take whose every frame has its own brightness), and nothing is written:
 *      no Lab input, no origin row, no file under the output tree;
 *   2. the instruction names the trigger and forbids the cast form's noun; the answer comes back as a
 *      caption on one line, its "Caption:" lead and quotes gone, the trigger put in front when the
 *      model left it out;
 *   3. a caption the house lint underlines for appearance (or the cast form) is asked for once more,
 *      at another seed and temperature; a clean first answer is not;
 *   4. a vision model that is not running is a 503 in its own words; a Canvas picture changed since it
 *      was listed is refused; an unknown set is a 404 from the route.
 *
 * Break-tested 2026-11-12, each by hand, seen red, reverted: labTakeFramePng decoding frame N+1 (the
 * pixels test red); the retry loop removed (the once-more test red); the trigger prefix removed from
 * tidyTrainingCaption (the instruction-and-tidy test red).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary, fileSha256 } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { suggestTrainingCaption } = await import("@/lib/training/training-caption-suggest-server");
const { trainingCaptionInstruction, tidyTrainingCaption, captionWriterFlaws } = await import("@/lib/training/training-caption-suggest");
const { LabPromptError } = await import("@/lib/lab/lab-prompt-server");
const route = await import("@/app/api/training/sets/[setId]/caption-suggestion/route");
const { labPosterCellFrame } = await import("@/lib/lab/lab-poster-cells");
const { labPosterFrameIndices } = await import("@/lib/lab/lab-poster-server");

const SET = "11111111-2222-4333-8444-555555555555";
const SUBJECT = "1ccb94f6-38ce-413e-b65c-d61b46248e0a";
const SUBFOLDER = "video/caption-writer";
const SET_ROW = { setId: SET, trigger: "hband", subjectName: "Bandwidth", subjectId: SUBJECT };
const CHARACTER = { id: SUBJECT, name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } };

async function stepClip(filename, { width = 192, height = 108, frames = 12 } = {}) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, SUBFOLDER);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `color=black:size=${width}x${height}:rate=24,geq=lum='16+N*8':cb=128:cr=128`,
    "-frames:v", String(frames), "-an", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p",
    file,
  ], { timeout: 60_000 });
  return { ref: { filename, subfolder: SUBFOLDER, type: "output" }, file, sha256: await fileSha256(file) };
}

/** A finished Lab Run in the isolated ledger whose output is `clip` (as tests/lab-take-frame.test.mjs seeds one). */
function seedLabRun(clip) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: clip.ref, sha256: clip.sha256, byteLength: 1, mediaKind: "video" } }), at, at, runId);
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, 't2v', 'fixture', ?, 'fixture', 1, ?, ?)`,
  ).run(runId, "0".repeat(64), at, at);
  return runId;
}

async function outputTree() {
  const root = process.env.COMFY_OUTPUT_DIR;
  const entries = [];
  const walk = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else entries.push(`${path.relative(root, full)} ${(await fs.stat(full)).size}`);
    }
  };
  await walk(root);
  return entries.sort();
}

const originRows = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM lab_input_origins").get().n;

function visionStub(answers) {
  const calls = [];
  return {
    calls,
    vision: async (input) => {
      calls.push(input);
      const next = answers[Math.min(calls.length - 1, answers.length - 1)];
      if (next instanceof Error) throw next;
      return { text: next, model: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf", finishReason: "stop" };
    },
  };
}

const base = (vision) => ({ readSet: () => SET_ROW, getCharacter: async () => CHARACTER, vision });

test("a frame is captioned from that frame's own pixels, and nothing is written", async () => {
  const clip = await stepClip("steps.mp4");
  const runId = seedLabRun(clip);
  const before = await outputTree();
  const origins = originRows();
  const stub = visionStub(["hband stands facing the viewer, full body, on a plain grey backdrop in soft even light."]);
  const suggestion = await suggestTrainingCaption(SET, { kind: "take-frame", runId, frame: 5 }, base(stub.vision));
  assert.equal(suggestion.caption, "hband stands facing the viewer, full body, on a plain grey backdrop in soft even light.");
  assert.equal(suggestion.attempts, 1);
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].images.length, 1, "one picture");
  const seen = await sharp(stub.calls[0].images[0]).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([seen.info.width, seen.info.height], [192, 108], "the take's frame at its own size (under the vision model's 1024 px)");
  const level = (frame) => Math.round(((16 + 8 * frame) - 16) * 255 / 219);
  const centre = seen.data[(54 * 192 + 96) * seen.info.channels];
  assert.ok(Math.abs(centre - level(5)) <= 1, `frame 5's brightness (${centre} against ${level(5)})`);
  assert.ok(Math.abs(centre - level(4)) > 3 && Math.abs(centre - level(6)) > 3, "not a neighbouring frame");
  assert.deepEqual(await outputTree(), before, "no file was written");
  assert.equal(originRows(), origins, "no Lab input origin was recorded");
});

test("the Add sheet's cell k is the frame the poster route drew in cell k", () => {
  for (const frames of [1, 2, 12, 21, 113, 121, 241]) {
    assert.deepEqual(Array.from({ length: 9 }, (_, cell) => labPosterCellFrame(cell, frames)), labPosterFrameIndices(frames), `${frames} frames`);
  }
});

test("a clip is shown as one picture, its four frames side by side in order", async () => {
  const clip = await stepClip("strip.mp4");
  const runId = seedLabRun(clip);
  const stub = visionStub(["hband stands still, full body, on a plain grey backdrop."]);
  await suggestTrainingCaption(SET, { kind: "take-clip", runId }, base(stub.vision));
  assert.equal(stub.calls[0].images.length, 1, "one picture");
  assert.match(stub.calls[0].instruction, /This picture is 4 frames of one short clip/);
  const strip = await sharp(stub.calls[0].images[0]).raw().toBuffer({ resolveWithObject: true });
  assert.ok(strip.info.width > 3 * strip.info.height, `a strip (${strip.info.width}x${strip.info.height})`);
  const at = (x) => strip.data[(Math.floor(strip.info.height / 2) * strip.info.width + Math.floor(x)) * strip.info.channels];
  const quarter = strip.info.width / 4;
  const levels = [0, 1, 2, 3].map((tile) => at(quarter * tile + quarter / 2));
  assert.ok(levels.every((level, index) => index === 0 || level > levels[index - 1] + 8), `each frame brighter than the one before, left to right (${levels})`);
});

test("the instruction names the trigger and forbids the cast form; the answer is tidied into one caption with the trigger", () => {
  const still = trainingCaptionInstruction({ trigger: "hband", castForm: "a dancer", frames: 1 });
  assert.match(still, /starts with hband/);
  assert.match(still, /never call hband .*a dancer/);
  assert.match(still, /Never describe hband's face, hair, eyes, skin or body/);
  assert.match(still, /what hband is wearing, in a few plain words/, "the outfit is named (writer version 2)");
  const clip = trainingCaptionInstruction({ trigger: "hband", castForm: null, frames: 4 });
  assert.match(clip, /This picture is 4 frames of one short clip .*side by side, in order from left to right/);
  assert.equal(tidyTrainingCaption('Caption: "hband turns toward the viewer, full body."\n\nThis caption describes…', "hband"), "hband turns toward the viewer, full body.");
  assert.equal(tidyTrainingCaption("Stands in profile, full body, plain backdrop.", "hband"), "hband, stands in profile, full body, plain backdrop.", "the trigger in front, in plain sight");
  assert.deepEqual(captionWriterFlaws("hband stands with long curly hair", "hband", "a woman"), ["appearance"]);
  assert.deepEqual(captionWriterFlaws("hband stands facing the viewer, full body", "hband", "a woman"), []);
});

test("an answer the lint underlines for appearance or the cast form is asked for once more, at another seed", async () => {
  const clip = await stepClip("retry.mp4");
  const runId = seedLabRun(clip);
  const stub = visionStub(["A woman with long curly hair stands facing forward.", "hband stands facing forward, full body, on a plain grey backdrop."]);
  const suggestion = await suggestTrainingCaption(SET, { kind: "take-frame", runId, frame: 2 }, base(stub.vision));
  assert.equal(suggestion.caption, "hband stands facing forward, full body, on a plain grey backdrop.");
  assert.equal(suggestion.attempts, 2);
  assert.deepEqual(stub.calls.map((call) => [call.temperature, call.seed]), [[0.2, 7], [0.6, 8]]);
  const clean = visionStub(["hband stands turned away, full body."]);
  await suggestTrainingCaption(SET, { kind: "take-frame", runId, frame: 2 }, base(clean.vision));
  assert.equal(clean.calls.length, 1, "a clean first answer is not asked again");
});

test("a vision model that is not running is a 503 in its own words; a changed Canvas picture and an unknown set are refused", async () => {
  const clip = await stepClip("down.mp4");
  const runId = seedLabRun(clip);
  const down = visionStub([new LabPromptError("The vision model is not running at http://127.0.0.1:8091. Start it with brain/vlm-server.sh.", 503)]);
  await assert.rejects(suggestTrainingCaption(SET, { kind: "take-frame", runId, frame: 0 }, base(down.vision)), (error) => error.status === 503 && /not running/.test(error.message));

  const offer = { characterId: SUBJECT, name: "Bandwidth", view: "back", authority: "upload", ref: { filename: "upload-back-1.png", subfolder: "character-library/x", type: "output" }, sha256: "b".repeat(64), byteLength: 1 };
  const never = visionStub(["hband"]);
  await assert.rejects(
    suggestTrainingCaption(SET, { kind: "character-view", view: "back", expectedSha256: "c".repeat(64) }, { ...base(never.vision), canvasOffers: async () => [offer] }),
    (error) => error.status === 409 && /changed since it was shown/.test(error.message),
  );
  assert.equal(never.calls.length, 0, "the model is not asked about a picture that changed");

  const missing = randomUUID();
  const response = await route.POST(new Request(`http://localhost/api/training/sets/${missing}/caption-suggestion`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "take-frame", runId, frame: 0 }) }), { params: Promise.resolve({ setId: missing }) });
  assert.equal(response.status, 404);
});
