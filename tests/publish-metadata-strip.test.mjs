/**
 * NOTHING LEAVES WITH THE ARTIST'S WORDS IN IT (Visualize v2, "before
 * anything" 5).
 *
 * Every raw ComfyUI output carries the prompt graph: SaveVideo writes it into
 * the container's `prompt` tag, SaveImage into PNG text chunks. Through the
 * real strip helper, the real ffmpeg the Cockpit resolves and the real
 * receipts route, on fixtures that carry placeholder words the way ComfyUI
 * writes them (a JSON graph, one accented word written as a \u escape, as Python's
 * json.dumps does, a per-stream title):
 *
 *   1. a video is stream-copied without its metadata, in MP4 (whose muxer
 *      keeps a stream title as the track's handler name) and in Matroska
 *      (which keeps ANY tag it is handed, so a strip that copies metadata is
 *      visible there): the `prompt` tag is gone, the packets hash identically
 *      to the source's (checked by the test's own ffmpeg call, not the
 *      helper's), and a byte search of the copy finds no window of the words,
 *      where the SAME search of the source finds them (so the search can see
 *      them at all);
 *   2. a copy that still holds the words is refused and deleted: a raw video
 *      stream whose packets spell the words survives any metadata strip, and
 *      only the byte search can catch it;
 *   3. a PNG loses its tEXt / iTXt / zTXt chunks and keeps its image data
 *      byte for byte (and decodes to the same pixels);
 *   4. GET /api/receipts/[runId]/publishable serves a Run's output stripped
 *      and searched, with headers that name what was removed and the packet
 *      hashes; it refuses a file whose sha256 is not the receipt's, and
 *      leaves nothing behind in the output tree or the temp directory;
 *   5. THE SONG NEVER LEAVES (review, 2026-09-27): on an a2v take the audio
 *      track IS the artist's song slice (§8br), and the word search cannot
 *      hear it. A copy carries no audio by default, on every Run; an i2v
 *      Run's own invented track is kept only on `?audio=keep`; and an
 *      a2v-shaped Run, whose clip's track here is its own uploaded song,
 *      refuses `?audio=keep` and is served without the track.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore):
 *   - `-map_metadata 0` in place of `-1` fails test 1 on the Matroska copy
 *     (metadata-kept). The MP4 copy alone did NOT fail: the mov muxer drops a
 *     custom tag unless told `use_metadata_tags`, which is why Matroska is
 *     here. Matroska also found a defect in the first draft of the guard:
 *     it reads its tags back upper-case (PROMPT), so a case-sensitive check
 *     passed a copy that still held the graph. Keys are compared lower-cased;
 *   - re-encoding in place of `-c copy` fails test 1 (streams-changed: the
 *     packet guard refuses a copy that is not the take);
 *   - the byte search always reporting clean lets the raw stream's words
 *     through: test 2 fails;
 *   - keeping tEXt and iTXt in a PNG fails test 3 (the search catches them);
 *   - skipping the sha256 check serves a swapped file: test 4 fails.
 *   - the shipped strip and route put back (commit 473dac9b's two files,
 *     which copied `-map 0:v -map 0:a?` for every Run): both container tests
 *     fail (the copy's streams are video AND audio) and both route tests
 *     fail, the a2v one at "the song does not leave with the picture";
 *   - the default copy mapping `0:a?` again, with the rest kept: the packet
 *     guard refuses the copy, and the same four tests fail;
 *   - the route passing `audio: "keep"` whatever it was asked: both route
 *     tests fail;
 *   - publishAudioInputs returning [] always: its own test fails, and the
 *     a2v Run's `?audio=keep` is served with the song (the a2v test fails at
 *     its 409).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary } = await import("./lab-media-fixtures.mjs");
const { stripForPublish, PublishStripRefusal } = await import("@/lib/publish/strip-metadata-server");
const { findPublishLeaks, publishSearchWindows, publishTextsFrom, jsonAsciiSpelling } = await import("@/lib/publish/publish-words");

/* Placeholder words only: no owner words in Git. One accented word, as ComfyUI's json.dumps escapes it. */
const WORDS = "a placeholder harbour at dusk where violet lanterns sway above the café tables";
const NEGATIVE = "placeholder negative preset about blurry smeared edges";
const GRAPH = {
  1007: { class_type: "CLIPTextEncode", inputs: { text: WORDS, clip: ["1005", 0] }, _meta: { title: "Positive" } },
  1008: { class_type: "CLIPTextEncode", inputs: { text: NEGATIVE, clip: ["1005", 0] } },
  1004: { class_type: "VAELoader", inputs: { vae_name: "ltx-2.5-video-vae-bf16.safetensors" } },
};
/* Python's json.dumps(ensure_ascii=True): the accented letter becomes a six-byte \u escape. */
const GRAPH_JSON = JSON.stringify(GRAPH).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const TEXTS = publishTextsFrom(GRAPH);

async function scratch() {
  return fs.mkdtemp(path.join(os.tmpdir(), "zb-publish-test-"));
}

async function ffmpeg(args) {
  return (await execFileP(await ffmpegBinary(), ["-hide_banner", "-nostdin", "-loglevel", "error", ...args], { timeout: 60_000 })).stdout;
}

/** A clip the way SaveVideo leaves one: the graph in a global `prompt` tag (MP4: as PyAV writes it, `use_metadata_tags`), plus a stream title. */
async function taggedClip(file) {
  await ffmpeg([
    "-y", "-f", "lavfi", "-i", "testsrc2=size=64x36:rate=24", "-f", "lavfi", "-t", "0.5", "-i", "sine=frequency=440:sample_rate=48000",
    "-frames:v", "12", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-metadata", `prompt=${GRAPH_JSON}`, "-metadata:s:v:0", `title=${WORDS}`, ...(file.endsWith(".mp4") ? ["-movflags", "use_metadata_tags"] : []), file,
  ]);
}

const packets = async (file) => (await ffmpeg(["-i", file, "-map", "0:v", "-map", "0:a?", "-c", "copy", "-f", "streamhash", "-hash", "sha256", "-"])).trim().split("\n");
const videoPackets = async (file) => (await packets(file)).filter((line) => /^\d+,v,/.test(line));
/* The test's own read of a file's streams (ffmpeg's description of the input), independent of the helper's hashes. */
async function streamKinds(file) {
  const described = await execFileP(await ffmpegBinary(), ["-hide_banner", "-nostdin", "-i", file], { timeout: 60_000 }).then(() => "", (error) => String(error.stderr ?? ""));
  assert.match(described, /Input #0/, "ffmpeg described the file");
  return [...described.matchAll(/Stream #\d+:\d+[^:]*: (Video|Audio|Data|Subtitle)/g)].map((match) => match[1].toLowerCase());
}
/* The test's own read of the global tags (the ffmetadata muxer), independent of the helper's. */
const keys = async (file) => (await ffmpeg(["-i", file, "-f", "ffmetadata", "-"])).split("\n").filter((line) => line.includes("=") && !line.startsWith(";")).map((line) => line.split("=")[0].toLowerCase());

test("the search sees the words in both spellings, and never in a filename", () => {
  const windows = publishSearchWindows(TEXTS);
  assert.ok(windows.length > 10);
  assert.ok(windows.every((window) => window.split(" ").length === 3 && window.length >= 12));
  const accented = windows.find((window) => window.includes("café"));
  assert.ok(accented, "a window holds the accented word");
  assert.equal(findPublishLeaks(Buffer.from(`xx${jsonAsciiSpelling(accented)}xx`), [accented]).windowsFound, 1, "found where json.dumps escaped it");
  assert.equal(findPublishLeaks(Buffer.from(`xx${accented}xx`), [accented]).windowsFound, 1, "and where it was written as UTF-8");
  assert.deepEqual(findPublishLeaks(Buffer.from("nothing of the kind here at all"), windows), { windowsSearched: windows.length, windowsFound: 0, offsets: [], graphMarkers: [] });
  assert.ok(!TEXTS.some((text) => text.includes(".safetensors")), "a filename is not a text");
  const found = findPublishLeaks(Buffer.from(`${"\0".repeat(40)}${GRAPH_JSON}`), windows);
  assert.ok(found.windowsFound > 10);
  assert.deepEqual([...found.graphMarkers].sort(), ["\"_meta\"", "\"class_type\"", "\"inputs\""]);
  assert.equal(found.offsets[0] >= 40, true, "offsets are byte positions");
});

for (const container of ["mp4", "mkv"]) {
  test(`a ${container} is stream-copied without its prompt tag, packets identical, and no word window left`, async () => {
    const directory = await scratch();
    const source = path.join(directory, `take.${container}`);
    await taggedClip(source);
    const sourceBytes = await fs.readFile(source);
    const windows = publishSearchWindows(TEXTS);
    assert.ok(findPublishLeaks(sourceBytes, windows).windowsFound > 10, "the fixture carries the words, so a clean result below means something");
    assert.ok((await keys(source)).includes("prompt"));

    const output = path.join(directory, `out.${container}`);
    const result = await stripForPublish(source, output, TEXTS);
    const outputBytes = await fs.readFile(output);
    assert.equal(result.kind, "video");
    assert.ok(result.removed.includes("prompt"), `removed: ${result.removed}`);
    assert.ok(!result.kept.some((key) => /prompt|workflow|title/.test(key)), `kept: ${result.kept}`);
    assert.ok(!(await keys(output)).includes("prompt"));
    assert.deepEqual(await streamKinds(source), ["video", "audio"], "the fixture has a track to leave out");
    assert.deepEqual(await streamKinds(output), ["video"], "no audio by default: an a2v track is the artist's song");
    assert.equal(result.audio, "dropped");
    assert.deepEqual(await packets(output), await videoPackets(source), "the copy's packets are the source's video: nothing re-encoded");
    assert.deepEqual(result.contentHashes, await videoPackets(source));

    /* Kept only when asked: then the track is the source's, packet for packet. */
    const withAudio = path.join(directory, `kept.${container}`);
    const kept = await stripForPublish(source, withAudio, TEXTS, { audio: "keep" });
    assert.equal(kept.audio, "kept");
    assert.deepEqual(await streamKinds(withAudio), ["video", "audio"]);
    assert.deepEqual(await packets(withAudio), await packets(source));
    assert.deepEqual(kept.contentHashes, await packets(source));
    assert.equal(kept.search.windowsFound, 0);
    await fs.rm(withAudio);
    assert.deepEqual(findPublishLeaks(outputBytes, windows), { windowsSearched: windows.length, windowsFound: 0, offsets: [], graphMarkers: [] });
    assert.equal(result.search.windowsFound, 0);
    assert.equal(result.outputSha256, createHash("sha256").update(outputBytes).digest("hex"));
    assert.deepEqual((await fs.readdir(directory)).sort(), [`out.${container}`, `take.${container}`], "no temporary left beside it");
    await assert.rejects(stripForPublish(source, output, TEXTS), (error) => error instanceof PublishStripRefusal && /already exists/.test(error.message), "a copy never replaces a file");
    await fs.rm(directory, { recursive: true, force: true });
  });
}

test("a copy whose own packets spell the words is refused and deleted: only the byte search can see it", async () => {
  const directory = await scratch();
  const phrase = Buffer.from(`${WORDS} ${WORDS}`.slice(0, 64).padEnd(64, " "), "latin1");
  const raw = path.join(directory, "frames.raw");
  await fs.writeFile(raw, Buffer.concat([phrase, phrase, phrase]));
  const source = path.join(directory, "raw.mkv");
  await ffmpeg(["-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", "64x1", "-r", "24", "-i", raw, "-c:v", "rawvideo", source]);
  const before = (await fs.readdir(directory)).sort();
  await assert.rejects(
    stripForPublish(source, path.join(directory, "out.mkv"), TEXTS),
    (error) => {
      assert.ok(error instanceof PublishStripRefusal);
      assert.equal(error.code, "words-found");
      assert.ok(error.report.windowsFound > 0);
      assert.ok(!error.message.includes("violet"), "the refusal counts the windows and never repeats them");
      return true;
    },
  );
  assert.deepEqual((await fs.readdir(directory)).sort(), before, "nothing left behind: no output, no temporary");
  await fs.rm(directory, { recursive: true, force: true });
});

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

test("a PNG loses its text chunks and keeps its image data byte for byte", async () => {
  const directory = await scratch();
  const plain = await sharp({ create: { width: 16, height: 9, channels: 3, background: { r: 200, g: 40, b: 90 } } }).png().toBuffer();
  const iend = plain.length - 12;
  const tagged = Buffer.concat([
    plain.subarray(0, 33),
    pngChunk("tEXt", Buffer.from(`prompt\0${GRAPH_JSON}`, "latin1")),
    pngChunk("iTXt", Buffer.from(`workflow\0\0\0\0\0${WORDS}`, "utf8")),
    plain.subarray(33, iend),
    plain.subarray(iend),
  ]);
  const source = path.join(directory, "still.png");
  await fs.writeFile(source, tagged);
  assert.ok(findPublishLeaks(tagged, publishSearchWindows(TEXTS)).windowsFound > 0);
  const output = path.join(directory, "clean.png");
  const result = await stripForPublish(source, output, TEXTS);
  assert.equal(result.kind, "png");
  assert.deepEqual(result.removed, ["iTXt", "tEXt"]);
  assert.ok(!result.kept.includes("tEXt"));
  const clean = await fs.readFile(output);
  assert.equal(result.search.windowsFound, 0);
  assert.deepEqual(findPublishLeaks(clean, publishSearchWindows(TEXTS)).graphMarkers, []);
  const [a, b] = await Promise.all([sharp(source).raw().toBuffer(), sharp(output).raw().toBuffer()]);
  assert.ok(a.equals(b), "the same pixels");
  await fs.rm(directory, { recursive: true, force: true });
});

test("the publishable route serves a Run's output stripped and searched, refuses a swapped file, and leaves nothing behind", async () => {
  const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  const lab = await import("@/lib/lab/lab-run-server");
  const contract = await import("@/lib/lab/lab-run-contract");
  const inputs = await import("@/lib/lab/lab-inputs-server");
  const packages = await import("@/lib/comfy/ltx25-lab-packages");
  const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
  const { readGenerationReceipt } = await import("@/lib/receipts/read");
  const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
  const route = await import("@/app/api/receipts/[runId]/publishable/route");

  const FORK = packages.LTX25_LAB_I2V_PACKAGE_ID;
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === FORK);
  const start = await inputs.storeLabImageBytes(new Uint8Array(await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 9, g: 9, b: 9 } } }).png().toBuffer()), "image/png");
  const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: FORK, expectedRevision: `${entry.id}@sha256:${entry.expectedRawSha256}`, prompt: WORDS, inputs: [start.sha256],
    slotValues: { width: 1920, height: 1088, durationSeconds: 5, fps: 24 }, seeds: [4242],
  }), { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" });
  const runId = run.runId;

  const subfolder = "video/lab";
  const outputDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await fs.mkdir(outputDir, { recursive: true });
  const file = path.join(outputDir, "publishable-fixture_00001_.mp4");
  await taggedClip(file);
  const bytes = await fs.readFile(file);
  const receipt = readGenerationReceipt(runId);
  appendGenerationReceiptEvidence({
    runId, evidenceEpoch: receipt.evidenceEpoch, eventKey: "output-artifact:terminal", link: "output-artifact", state: "present",
    recordedAt: new Date().toISOString(),
    payload: { contractVersion: 1, artifactId: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, locator: { filename: path.basename(file), subfolder, type: "output" }, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, mediaKind: "video" },
  });

  const listTemp = async () => (await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("zb-publish-") && !name.startsWith("zb-publish-test-")).sort();
  const listOutput = async () => (await fs.readdir(outputDir)).sort();
  const tempBefore = await listTemp();
  const outputBefore = await listOutput();
  const get = (id, query = "") => route.GET(new Request(`http://cockpit.test/api/receipts/${id}/publishable${query}`), { params: Promise.resolve({ runId: id }) });

  const response = await get(runId);
  assert.equal(response.status, 200, await response.clone().text().catch(() => ""));
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.match(response.headers.get("content-disposition"), /attachment; filename="[0-9a-f]{8}-publishable\.mp4"/);
  assert.equal(response.headers.get("x-publish-windows-found"), "0");
  assert.ok(Number(response.headers.get("x-publish-windows-searched")) > 10, "the Run's own bound words were searched for");
  assert.match(response.headers.get("x-publish-removed"), /prompt/);
  assert.equal(response.headers.get("x-publish-audio"), "dropped");
  assert.equal(response.headers.get("x-publish-content-hashes"), (await videoPackets(file)).join(" "));
  const served = new Uint8Array(await response.arrayBuffer());
  assert.equal(findPublishLeaks(served, publishSearchWindows([WORDS])).windowsFound, 0);
  const look = await scratch();
  await fs.writeFile(path.join(look, "served.mp4"), served);
  assert.deepEqual(await streamKinds(path.join(look, "served.mp4")), ["video"], "served without its track unless asked");
  assert.deepEqual(await listOutput(), outputBefore, "the output tree is unchanged");
  assert.deepEqual(await listTemp(), tempBefore, "the temporary directory is gone");

  /* An i2v Run heard nothing (its sound came from an empty latent): its own track may be kept on request. */
  const keep = await get(runId, "?audio=keep");
  assert.equal(keep.status, 200, await keep.clone().text().catch(() => ""));
  assert.equal(keep.headers.get("x-publish-audio"), "kept");
  assert.equal(keep.headers.get("x-publish-content-hashes"), (await packets(file)).join(" "));
  await fs.writeFile(path.join(look, "kept.mp4"), new Uint8Array(await keep.arrayBuffer()));
  assert.deepEqual(await streamKinds(path.join(look, "kept.mp4")), ["video", "audio"]);
  assert.equal((await get(runId, "?audio=loud")).status, 400);
  assert.deepEqual(await listTemp(), tempBefore, "the temporary directory is gone");
  await fs.rm(look, { recursive: true, force: true });

  /* Swap the file under the receipt: the route strips only the receipt's own output. */
  await fs.writeFile(file, Buffer.concat([bytes, Buffer.from("tail")]));
  const swapped = await get(runId);
  assert.equal(swapped.status, 409);
  assert.match((await swapped.json()).error, /not the receipt's output/);
  assert.equal((await get("00000000-0000-4000-8000-000000000000")).status, 404);
});

test("which Runs could carry a sound they were given: a2v packages, audio inputs, and graphs that load sound or a clip", async () => {
  const { publishAudioInputs } = await import("@/lib/publish/publish-audio");
  const none = { packageId: null, graphs: [], inputs: [] };
  const i2v = { 1019: { class_type: "LTXVEmptyLatentAudio", inputs: {} }, 1030: { class_type: "SaveVideo", inputs: {} } };
  assert.deepEqual(publishAudioInputs({ ...none, packageId: "ltx25-i2v-two-stage", graphs: [{ graph: i2v }] }), [], "an i2v Run invents its sound");
  assert.deepEqual(publishAudioInputs({ ...none, packageId: "ltx25-i2v-bridge" }), []);
  for (const packageId of ["ltx25-a2v", "ltx25-a2v-crf12", "ltx25-lab-prism-a2v", "ltx25-lab-prism-a2v-breaktest", "ltx25-lab-a2v-modality", "ltx25-lab-a2v-adapter"]) {
    assert.equal(publishAudioInputs({ ...none, packageId }).length, 1, `${packageId} heard a song`);
  }
  assert.deepEqual(publishAudioInputs({ ...none, packageId: "ltx25-a2vx" }), [], "a2v as a whole segment, not a substring");
  assert.match(publishAudioInputs({ ...none, packageId: "x", inputs: [{ role: "song-slice", mediaKind: "audio" }] })[0], /song-slice is audio/);
  /* The graph alone, under either key a writer stores it under, at any depth. */
  const heard = publishAudioInputs({ ...none, graphs: [{ candidateGraph: { ...i2v, 1300: { class_type: "LoadAudio", inputs: { audio: "private-song.mp3" } } } }] });
  assert.deepEqual(heard, ["node 1300 (LoadAudio) reads sound or a clip from a file"]);
  assert.ok(!heard.join(" ").includes("private-song"), "a reason never names a file");
  assert.equal(publishAudioInputs({ ...none, packageId: "x", graphs: [{ graph: { 7: { class_type: "LoadVideo", inputs: {} } } }] }).length, 1, "a loaded clip can carry its soundtrack");
  assert.match(publishAudioInputs(none)[0], /cannot say what the Run heard/, "no package and no graph: unknowable, so refused");
});

test("an a2v Run's track is its song: the publishable copy leaves it out and refuses to keep it", async () => {
  const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  const lab = await import("@/lib/lab/lab-run-server");
  const contract = await import("@/lib/lab/lab-run-contract");
  const inputs = await import("@/lib/lab/lab-inputs-server");
  const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
  const { readGenerationReceipt } = await import("@/lib/receipts/read");
  const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
  const route = await import("@/app/api/receipts/[runId]/publishable/route");

  const directory = await scratch();
  /* The "song": a two-tone phrase, uploaded the way the Lab's route streams one in. */
  const songFile = path.join(directory, "song.wav");
  await ffmpeg(["-y", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=3", "-f", "lavfi", "-i", "sine=frequency=495:sample_rate=48000:duration=3", "-filter_complex", "amix=inputs=2", songFile]);
  const song = await inputs.storeLabAudioStream(new Blob([await fs.readFile(songFile)]).stream(), "audio/wav");
  const start = await inputs.storeLabImageBytes(new Uint8Array(await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 70, g: 20, b: 120 } } }).png().toBuffer()), "image/png");
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === "ltx25-a2v");
  const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: entry.id, expectedRevision: `${entry.id}@sha256:${entry.expectedRawSha256}`, prompt: WORDS, inputs: [start.sha256, song.sha256],
    slotValues: { width: 1920, height: 1088, durationSeconds: 1, fps: 24, audioStartSeconds: 0.5 }, seeds: [424242],
  }), { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" });
  const runId = run.runId;
  const receipt = readGenerationReceipt(runId);
  assert.ok(receipt.artifacts.inputs.some((binding) => binding.mediaKind === "audio"), "the fixture is a2v-shaped: its song is a receipted input");

  /* Its clip, the way the a2v graph muxes one: the picture, and the song slice itself as the track. */
  const subfolder = "video/lab";
  const outputDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await fs.mkdir(outputDir, { recursive: true });
  const file = path.join(outputDir, "publishable-a2v-fixture_00001_.mp4");
  await ffmpeg([
    "-y", "-f", "lavfi", "-i", "testsrc2=size=64x36:rate=24", "-ss", "0.5", "-t", "1", "-i", songFile,
    "-frames:v", "24", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-metadata", `prompt=${GRAPH_JSON}`, "-movflags", "use_metadata_tags", file,
  ]);
  assert.deepEqual(await streamKinds(file), ["video", "audio"], "the take carries its song");
  const bytes = await fs.readFile(file);
  const sha = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({
    runId, evidenceEpoch: receipt.evidenceEpoch, eventKey: "output-artifact:terminal", link: "output-artifact", state: "present",
    recordedAt: new Date().toISOString(),
    payload: { contractVersion: 1, artifactId: `sha256:${sha}`, locator: { filename: path.basename(file), subfolder, type: "output" }, sha256: sha, byteLength: bytes.length, mediaKind: "video" },
  });
  const get = (query = "") => route.GET(new Request(`http://cockpit.test/api/receipts/${runId}/publishable${query}`), { params: Promise.resolve({ runId }) });

  const response = await get();
  assert.equal(response.status, 200, await response.clone().text().catch(() => ""));
  await fs.writeFile(path.join(directory, "served.mp4"), new Uint8Array(await response.clone().arrayBuffer()));
  assert.deepEqual(await streamKinds(path.join(directory, "served.mp4")), ["video"], "the song does not leave with the picture");
  assert.equal(response.headers.get("x-publish-audio"), "dropped");
  assert.equal(response.headers.get("x-publish-content-hashes"), (await videoPackets(file)).join(" "), "and the picture is the take's");

  const refused = await get("?audio=keep");
  assert.equal(refused.status, 409);
  const body = await refused.json();
  assert.equal(body.code, "song-in-track");
  assert.ok(body.reasons.some((reason) => /package ltx25-a2v is audio-to-video/.test(reason)), body.reasons.join("; "));
  assert.ok(body.reasons.some((reason) => /song-slice is audio/.test(reason)), body.reasons.join("; "));
  assert.equal(await fs.readFile(file).then((after) => createHash("sha256").update(after).digest("hex")), sha, "the take itself is untouched");
  await fs.rm(directory, { recursive: true, force: true });
});
