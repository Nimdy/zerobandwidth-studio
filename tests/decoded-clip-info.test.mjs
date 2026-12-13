/**
 * A clip's decoded duration is a fact about its bytes (2026-11-19). The Director quality review's preparation decoded
 * every selected clip on every exact reading; it now remembers a COMPLETE decode under the hash it already took of the
 * bytes. First the probe had to stop answering when ffmpeg was cut off: it returned however far the decode had got.
 *
 * A fake ffmpeg (a shell script in a temporary directory, located through the same COCKPIT_PYTHON lookup production
 * uses) plays each way a probe can end. Every call is logged so a remembered answer can be told from a fresh decode.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const bin = mkdtempSync(path.join(os.tmpdir(), "zb-fake-ffmpeg-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const calls = path.join(bin, "calls.log");
writeFileSync(calls, "");
const ffmpeg = path.join(bin, "ffmpeg");
writeFileSync(ffmpeg, `#!/bin/bash
file=""; decode=0; prev=""
for a in "$@"; do [ "$prev" = "-i" ] && file="$a"; [ "$a" = "null" ] && decode=1; prev="$a"; done
name=$(basename "$file")
echo "$decode $name" >> ${JSON.stringify(calls)}
if [ $decode = 1 ]; then
  case "$name" in
    whole*.mp4|cut-banner.mp4) printf 'frame=  121 fps=0.0 q=-0.0 Lsize=N/A time=00:00:05.04 bitrate=N/A speed= 600x\\n' >&2; exit 0;;
    killed.mp4) printf 'frame=   36 fps=0.0 q=-0.0 size=N/A time=00:00:01.50 bitrate=N/A\\n' >&2; kill -KILL $$;;
    signalled.mp4) printf 'frame=   48 fps= 32 Lsize=N/A time=00:00:02.00 bitrate=N/A speed=1.33x\\nExiting normally, received signal 15.\\n' >&2; exit 255;;
    slow.mp4) printf 'frame=   12 fps=0.0 size=N/A time=00:00:00.50 bitrate=N/A\\n' >&2
      sleep 30 </dev/null >/dev/null 2>&1 & S=$!
      trap 'kill $S 2>/dev/null; exit 255' TERM
      wait $S; exit 0;;
    loud.mp4) head -c 1100000 /dev/zero | tr '\\0' 'x' >&2; printf '\\ntime=00:00:03.00\\n' >&2; exit 0;;
    novideo.mp4) printf "Stream map '0:v:0' matches no streams.\\n" >&2; exit 1;;
    late-error.mp4) printf 'frame=   96 time=00:00:04.00 bitrate=N/A\\nError while decoding stream #0:0\\n' >&2; exit 1;;
  esac
  exit 0
fi
case "$name" in
  cut-banner.mp4) printf '  Stream #0:0: Video: h264, yuv420p, 1920x1088, 24 fps\\n' >&2; kill -KILL $$;;
  *) printf '  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 960x544, 24 fps\\nAt least one output file must be specified\\n' >&2; exit 1;;
esac
`);
chmodSync(ffmpeg, 0o755);
// resolveFfmpeg asks COCKPIT_PYTHON where imageio's ffmpeg is; this one answers with the fake.
const python = path.join(bin, "locate-ffmpeg");
writeFileSync(python, `#!/bin/sh\necho ${JSON.stringify(ffmpeg)}\n`);
chmodSync(python, 0o755);
process.env.COCKPIT_PYTHON = python;

const { probeClipSeconds, probeClipInfo, probeClipMediaInfo, measureClipInfo, MediaProbeIncompleteError, probeAudioSeconds } = await import("@/lib/comfy/ffmpeg");
const { createDecodedClipInfoReader, startInOrder } = await import("@/lib/qa/decoded-clip-info");
const { identifyLocalArtifact } = await import("@/lib/projects/local-artifact-identity");

const folder = "decoded-clip-info";
mkdirSync(path.join(process.env.COMFY_OUTPUT_DIR, folder), { recursive: true });
function clip(name, bytes = `bytes of ${name}`) {
  writeFileSync(path.join(process.env.COMFY_OUTPUT_DIR, folder, name), bytes);
  return { filename: name, subfolder: folder, type: "output" };
}
const decodes = name => readFileSync(calls, "utf8").split("\n").filter(line => line === `1 ${name}`).length;
const incomplete = error => error instanceof MediaProbeIncompleteError && error.code === "media-probe-incomplete" && /Nothing was measured/.test(error.message);

test("a decode ffmpeg finished is measured; one it was stopped in measures nothing", async () => {
  assert.equal(await probeClipSeconds(clip("whole.mp4")), 5.04);
  assert.deepEqual(await measureClipInfo(clip("whole.mp4")), { info: { seconds: 5.04, width: 960, height: 544 }, complete: true });
  // Each of these printed a time= before it stopped: 1.50, 2.00, 0.50 and 3.00 s. None of them is the clip's length.
  for (const name of ["killed.mp4", "signalled.mp4", "loud.mp4"]) {
    await assert.rejects(probeClipSeconds(clip(name)), incomplete, `${name}: a decode cut off is not a duration`);
    await assert.rejects(probeClipInfo(clip(name)), incomplete);
    await assert.rejects(probeClipMediaInfo(clip(name)), incomplete);
  }
  await assert.rejects(measureClipInfo(clip("slow.mp4"), { decodeTimeoutMs: 400 }), error => incomplete(error) && /stopped at its 400 ms limit/.test(error.message),
    "the timeout: ffmpeg exits 255 itself on the SIGTERM, and only `killed` says the decode was stopped");
});

test("ffmpeg's own non-zero answers stand, and only a clean decode with a whole banner is complete", async () => {
  assert.equal(await probeClipSeconds(clip("novideo.mp4")), 0, "a file with no video stream is 0, as before");
  await assert.rejects(probeClipInfo(clip("novideo.mp4")), /no decodable video/);
  assert.equal(await probeClipSeconds(clip("late-error.mp4")), 4, "an exit code is ffmpeg's answer, read as before");
  assert.equal((await measureClipInfo(clip("late-error.mp4"))).complete, false, "but a decode that exited 1 is not remembered");
  assert.deepEqual(await measureClipInfo(clip("cut-banner.mp4")), { info: { seconds: 5.04, width: 1920, height: 1088 }, complete: false },
    "a banner probe cut off still answers leniently, as it always did, and is not complete");
});

test("the real reader decodes a clip once per content and never remembers a probe that did not finish", async () => {
  const read = createDecodedClipInfoReader();
  const whole = clip("whole-a.mp4", "the same rendered bytes"), identity = await identifyLocalArtifact(whole);
  const before = decodes("whole-a.mp4");
  assert.deepEqual(await read(whole, identity), { seconds: 5.04, width: 960, height: 544 });
  assert.deepEqual(await read(whole, identity), { seconds: 5.04, width: 960, height: 544 });
  assert.equal(decodes("whole-a.mp4") - before, 1, "the second reading of the same bytes decodes nothing");
  const copy = clip("whole-b.mp4", "the same rendered bytes");
  await read(copy, await identifyLocalArtifact(copy));
  assert.equal(decodes("whole-b.mp4"), 0, "content-addressed: the same bytes at another locator are already known");
  const changed = clip("whole-a.mp4", "re-rendered bytes at the same locator");
  await read(changed, await identifyLocalArtifact(changed));
  assert.equal(decodes("whole-a.mp4") - before, 2, "new bytes at the same locator are decoded");
  const killed = clip("killed.mp4");
  const killedIdentity = await identifyLocalArtifact(killed), killedBefore = decodes("killed.mp4");
  await assert.rejects(read(killed, killedIdentity), incomplete);
  await assert.rejects(read(killed, killedIdentity), incomplete);
  assert.equal(decodes("killed.mp4") - killedBefore, 2, "a decode that was cut off is tried again, never answered from memory");
});

function fakes(overrides = {}) {
  const log = { measured: [], identified: [] };
  const identity = (ref) => ({ sha256: ref.filename.split(".")[0].padEnd(64, "0"), byteLength: 10 });
  const d = {
    decoder: async () => "/fake/ffmpeg",
    measure: async ref => { log.measured.push(ref.filename); return { info: { seconds: 5, width: 960, height: 544 }, complete: true }; },
    identify: async ref => { log.identified.push(ref.filename); return identity(ref); },
    capacity: 3, ...overrides,
  };
  return { log, read: createDecodedClipInfoReader(d), identity, ref: name => ({ filename: name, subfolder: "x", type: "output" }) };
}

test("an incomplete, failed or raced decode is answered and forgotten", async () => {
  const partial = fakes({ measure: async ref => { partial.log.measured.push(ref.filename); return { info: { seconds: 1.5, width: 960, height: 544 }, complete: false }; } });
  const a = partial.ref("a.mp4");
  assert.equal((await partial.read(a, partial.identity(a))).seconds, 1.5, "answered as the probe answered");
  await partial.read(a, partial.identity(a));
  assert.deepEqual(partial.log.measured, ["a.mp4", "a.mp4"], "an incomplete probe is not remembered");

  let fail = true;
  const failing = fakes({ measure: async ref => { failing.log.measured.push(ref.filename); if (fail) throw new Error("clip is missing or unreadable"); return { info: { seconds: 5, width: 960, height: 544 }, complete: true }; } });
  const b = failing.ref("b.mp4");
  await assert.rejects(failing.read(b, failing.identity(b)), /missing or unreadable/);
  fail = false;
  assert.equal((await failing.read(b, failing.identity(b))).seconds, 5);
  assert.deepEqual(failing.log.measured, ["b.mp4", "b.mp4"]);

  // The file was replaced while ffmpeg read it: the bytes no longer hash as the reading's identity said.
  const raced = fakes({ identify: async ref => { raced.log.identified.push(ref.filename); return { sha256: "f".repeat(64), byteLength: 10 }; } });
  const c = raced.ref("c.mp4");
  await raced.read(c, raced.identity(c)); await raced.read(c, raced.identity(c));
  assert.deepEqual(raced.log.measured, ["c.mp4", "c.mp4"], "a decode not proven to have read the hashed bytes is not remembered");
  assert.deepEqual(raced.log.identified, ["c.mp4", "c.mp4"], "the bytes are hashed again after each decode");
});

test("the memory is bounded, forgets the least recently read, and is keyed by content and decoder", async () => {
  const f = fakes();
  for (const name of ["a.mp4", "b.mp4", "c.mp4", "a.mp4", "d.mp4"]) await f.read(f.ref(name), f.identity(f.ref(name)));
  assert.deepEqual(f.log.measured, ["a.mp4", "b.mp4", "c.mp4", "d.mp4"], "a was read again before d arrived, so b is the one forgotten");
  await f.read(f.ref("a.mp4"), f.identity(f.ref("a.mp4")));
  await f.read(f.ref("b.mp4"), f.identity(f.ref("b.mp4")));
  assert.deepEqual(f.log.measured, ["a.mp4", "b.mp4", "c.mp4", "d.mp4", "b.mp4"]);
  // The same locator with other bytes is another content; the same bytes under another decoder are decoded again.
  await f.read(f.ref("a.mp4"), { sha256: "9".repeat(64), byteLength: 10 });
  assert.equal(f.log.measured.at(-1), "a.mp4");
  let decoder = "/fake/ffmpeg";
  const g = fakes({ decoder: async () => decoder });
  await g.read(g.ref("a.mp4"), g.identity(g.ref("a.mp4")));
  decoder = "/another/ffmpeg";
  await g.read(g.ref("a.mp4"), g.identity(g.ref("a.mp4")));
  assert.deepEqual(g.log.measured, ["a.mp4", "a.mp4"]);
});

test("work started in order runs a few at a time, and settling starts nothing more", async () => {
  let active = 0, peak = 0;
  const started = [];
  const gates = new Map();
  const work = item => { started.push(item); active++; peak = Math.max(peak, active);
    return new Promise((resolve, reject) => gates.set(item, () => { active--; item === 2 ? reject(new Error("two failed")) : resolve(item * 10); })); };
  const run = startInOrder([0, 1, 2, 3, 4, 5, 6], 3, work);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2]);
  gates.get(1)(); gates.get(0)();
  assert.equal(await run.results[0], 0); assert.equal(await run.results[1], 10);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2, 3, 4], "in order, never more than three at once");
  gates.get(2)();
  await assert.rejects(run.results[2], /two failed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peak, 3);
  const settled = run.settle();
  for (const item of [3, 4, 5]) gates.get(item)?.();
  await settled;
  assert.equal(active, 0, "settle waits for the work in flight");
  assert.ok(!started.includes(6), "and starts nothing after it was asked to settle");
  await assert.rejects(run.results[6], /Not started/);
});

/* 2026-11-20: probeAudioSeconds had the same defect; a song or voice sample would have been recorded at a cut-off length. */
test("an audio decode that was stopped measures nothing; one that ran to its end, or exited with its own answer, measures as before", async () => {
  const at = (name) => path.join(process.env.COMFY_OUTPUT_DIR, folder, clip(name).filename);
  assert.equal(await probeAudioSeconds(at("whole-audio.mp4")), 5.04);
  for (const name of ["signalled.mp4", "killed.mp4"]) await assert.rejects(probeAudioSeconds(at(name)), (error) => error instanceof MediaProbeIncompleteError, name);
  assert.equal(await probeAudioSeconds(at("novideo.mp4")), 0, "ffmpeg's own non-zero answer still reads as before");
});
