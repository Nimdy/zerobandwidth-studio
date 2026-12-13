/**
 * THE CUT'S EXPORTS, WRITTEN (P8, spec §4.8), through the real store, sequence owner, media gate, ffmpeg and export
 * route with isolated data (tests/setup.mjs):
 *
 *  - the PREVIEW is the master's graph on the same plan at 960 px: decoded, it shows the same native frame at every output
 *    frame as the master does, plus a draft slate the master does not have;
 *  - the INTERCHANGE bundle holds every take byte for byte, its manifest's SHA-256s and Run ids are the takes', a stock
 *    `tar` reads it, and each format in it reads back as the cut;
 *  - the PROJECT ARCHIVE lists only files the project names inside its own media roots: never an audit document, a
 *    secret, a link out, a parent folder; its size is said before the press;
 *  - a 9:16 cut is a new named version of the same takes, the 16:9 one stays restorable, an old master is untouched;
 *  - exports run one at a time, refuse a cut that moved, and never write the project. CPU only; no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { addShot, createProject, getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { editSequenceDigest } from "@/lib/projects/edit-sequence-authority";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { editMediaCacheDir, resetEditMediaGate } from "@/lib/projects/edit-media-server";
import { editInterchangeDifferences, readEditEdl, readEditFcp7Xml, readEditFcpxml, readEditOtio } from "@/lib/projects/edit-interchange";
import {
  editArchiveReading, editExportProjectDir, editInterchangeMediaFor, listEditExports, planProjectArchive, readEditTar, resetEditExportGate,
  writeEditInterchange, writeEditPreview, writeProjectArchive,
} from "@/lib/projects/edit-export-server";
import * as route from "@/app/api/projects/[projectId]/edit-sequence/export/route";

const run = promisify(execFile), bin = await resolveFfmpeg();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** A take whose every frame says its own index in its brightness (16 + 8·N), with a tone. */
async function take(name, tone, frames = 30) {
  const ref = { filename: `${name}-${randomUUID()}.mp4`, subfolder: "p8-takes", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `nullsrc=s=320x180:r=24,geq=lum='16+8*N':cb=128:cr=128`, "-f", "lavfi", "-i", `sine=frequency=${tone}:sample_rate=48000:duration=${frames / 24}`,
    "-frames:v", String(frames), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-threads", "2", "-c:a", "aac", "-shortest", refToPath(ref)]);
  return ref;
}
/** A project of two shots with takes, and a cut of them: a hold, a dissolve out of it, linked sound and a title. */
async function cutProject(name) {
  const project = await createProject({ name }), refs = [await take("open", 330), await take("land", 440)], shots = [];
  for (const [n, ref] of refs.entries()) {
    const shot = await addShot(project.id, { label: n ? "The landing" : "The opening", prompt: "The artist's words.", sceneNumber: 2 });
    await updateShot(project.id, shot.id, { clip: ref, clipRunId: `run-${n + 1}`, durationSeconds: 1.25, status: "completed", stage: "done" });
    shots.push(shot);
  }
  const command = async (payload) => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  await command({ action: "create", from: "empty", name: "First cut" });
  const ids = [];
  for (const shot of shots) {
    const reading = await getEditSequenceReading(project.id), imported = await command({ action: "import-source", sourceKey: reading.sources.find((row) => row.shotId === shot.id).key });
    ids.push(imported.importedSourceId);
  }
  const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
  await command({ action: "commands", commands: [
    { kind: "insert", instance: clip("i1", ids[0], "v1", 0, 2, 14, { holdFrames: 3, linkedId: "g1" }) },
    { kind: "insert", instance: clip("i1s", ids[0], "a1", 0, 2, 14, { linkedId: "g1" }) },
    { kind: "insert", instance: clip("i2", ids[1], "v1", 15, 6, 18, { overlapFrames: 2 }) },
    { kind: "title", title: { id: "t1", kind: "title", trackId: "v2", text: "Hi", startFrame: 4, durationFrames: 6, color: "#FFFFFF" } },
  ] });
  return { project: await getProjectReadOnly(project.id), refs, shots, command };
}
/** Every frame of a video, small and grey: one row of bytes per frame. */
async function frames(file, width, height, crop = null) {
  const filter = `${crop ? `crop=${crop},` : ""}scale=${width}:${height}:flags=area,format=gray`;
  const { stdout } = await run(bin, ["-v", "error", "-i", file, "-vf", filter, "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 26 });
  const size = width * height, out = [];
  for (let at = 0; at + size <= stdout.length; at += size) out.push(stdout.subarray(at, at + size));
  return out;
}
const exportFile = (projectId, record) => path.join(editExportProjectDir(projectId), record.id, record.file);
const withoutTime = ({ updatedAt: _u, ...rest }) => rest;

test("the preview is the master's graph on the same plan at 960 px: the same native frame at every output frame, slated draft", async () => {
  resetEditMediaGate(); resetEditExportGate();
  const { project, command, refs } = await cutProject("P8 preview");
  const before = await getProjectReadOnly(project.id);
  const entryId = before.editor.cursor, sequence = (await getEditSequenceReading(project.id)).sequence;
  const record = await writeEditPreview(project.id, entryId);
  assert.deepEqual(withoutTime(await getProjectReadOnly(project.id)), withoutTime(before), "a preview never writes the project");
  assert.equal(record.entryId, entryId);
  assert.equal(record.sequenceSha256, editSequenceDigest(sequence));
  assert.equal(path.relative(path.resolve(process.env.COMFY_OUTPUT_DIR), exportFile(project.id, record)).startsWith(".."), true, "never inside ComfyUI's tree");
  /* Proxies were made for both pictures and the preview read them. */
  for (const source of sequence.sources) assert.ok((await readdir(path.join(editMediaCacheDir(), source.sha256.slice(0, 2)))).some((name) => name.startsWith(`${source.sha256}.`) && name.endsWith(".proxy.mp4")));
  const master = (await command({ action: "export" })).editor.exports.at(-1);
  const preview = exportFile(project.id, record), full = refToPath(master.ref);
  const banner = await run(bin, ["-hide_banner", "-i", preview]).catch((error) => error.stderr);
  assert.match(banner, /Video: h264[^\n]* 960x540/);
  /* Away from the title and the slate (the bottom-right corner), each output frame's brightness names the same native frame. */
  const corner = "iw/4:ih/4:iw*3/4:ih*3/4", small = await frames(preview, 4, 4, corner), big = await frames(full, 4, 4, corner);
  assert.equal(small.length, 27); assert.equal(big.length, 27);
  /* Brightness to native frame, calibrated on the take itself through the same decode (both takes share the ramp). */
  const mean = (row) => row.reduce((sum, value) => sum + value, 0) / row.length, ramp = (await frames(refToPath(refs[0]), 4, 4, corner)).map(mean);
  const index = (row) => { const value = mean(row); return ramp.reduce((best, level, n) => Math.abs(level - value) < Math.abs(ramp[best] - value) ? n : best, 0); };
  const plan = planEditSequence(sequence);
  for (let frame = 0; frame < 27; frame++) {
    const inDissolve = frame >= 13 && frame < 15;
    if (!inDissolve) {
      const entry = plan.tracks.find((row) => row.track.id === "v1").entries.find((row) => frame >= row.startFrame && frame < row.endFrame);
      const native = frame - entry.startFrame < entry.retainedFrames ? entry.instance.inFrame + frame - entry.startFrame : entry.instance.outFrame - 1;
      assert.equal(index(big[frame]), native, `master frame ${frame}`);
      assert.equal(index(small[frame]), native, `preview frame ${frame}`);
    } else assert.ok(Math.abs(mean(big[frame]) - mean(small[frame])) < 6, `the dissolve mixes the same frames at ${frame}`);
  }
  /* The slate: the preview's top-left corner carries white words the master does not. */
  const slate = "iw/3:ih/12:0:0", [a] = await frames(preview, 160, 16, slate), [b] = await frames(full, 160, 16, slate);
  assert.ok(Math.max(...a.map((value, i) => Math.abs(value - b[i]))) > 60, "the draft slate is burnt in");
});

test("the preview reads its pictures from the proxies and its sound from the exact bytes, through the master's graph", () => {
  const source = (id, kind) => ({ id, label: id, kind, shotId: null, hasAudio: true, ref: { filename: `${id}`, subfolder: "", type: "output" }, clipRunId: null,
    sha256: id[0].repeat(64), byteLength: 1, frameCount: kind === "audio" ? 48000 : 48, fpsNumerator: kind === "audio" ? 48000 : 24, fpsDenominator: 1 });
  const track = (id, kind) => ({ id, kind, label: id, order: 0, muted: false, solo: false, locked: false, gain: 1 });
  const plan = planEditSequence({ version: 1, id: "c", name: "c", fps: 24, width: 64, height: 36, sources: [source("a", "video")], tracks: [track("v1", "video"), track("a1", "audio")],
    instances: [{ id: "p", sourceId: "a", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 24, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 },
      { id: "s", sourceId: "a", trackId: "a1", startFrame: 0, inFrame: 0, outFrame: 24, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] });
  const master = editSequenceRenderFilter(plan, new Map([["a", 0]]));
  assert.equal(editSequenceRenderFilter(plan, new Map([["a", 0]]), undefined, new Map()), master, "with no proxy the graph is the master's, byte for byte");
  const draft = editSequenceRenderFilter(plan, new Map([["a", 1]]), undefined, new Map([["a", 0]]));
  assert.match(draft, /^\[0:v:0\]split=1/m); assert.match(draft, /^\[1:a:0\]asplit=1/m);
  assert.equal(draft.replace("[0:v:0]", "[X]").replace("[1:a:0]", "[Y]"), master.replace("[0:v:0]", "[X]").replace("[0:a:0]", "[Y]"), "only the inputs differ");
});

test("the interchange bundle holds every take byte for byte with a manifest of their SHA-256s and Runs, and each format reads back as the cut", async () => {
  resetEditMediaGate(); resetEditExportGate();
  const { project, refs } = await cutProject("P8 interchange");
  const before = await getProjectReadOnly(project.id), sequence = (await getEditSequenceReading(project.id)).sequence;
  const record = await writeEditInterchange(project.id, before.editor.cursor);
  assert.deepEqual(withoutTime(await getProjectReadOnly(project.id)), withoutTime(before), "an interchange never writes the project");
  const bundle = exportFile(project.id, record), members = await readEditTar(bundle), base = record.file.replace(/\.tar$/, "");
  assert.deepEqual(members.map((row) => row.path).filter((name) => !name.includes("/media/")).sort(),
    ["cut-premiere.xml", "cut.edl", "cut.fcpxml", "cut.otio", "manifest.json"].map((name) => `${base}/${name}`));
  /* A stock tar reads it, and what it unpacks is the takes' exact bytes. */
  const out = await mkdtemp(path.join(os.tmpdir(), "p8-unpack-"));
  await run("tar", ["-xf", bundle, "-C", out]);
  const manifest = JSON.parse(await readFile(path.join(out, base, "manifest.json"), "utf8"));
  const takes = await Promise.all(refs.map((ref) => readFile(refToPath(ref))));
  assert.equal(manifest.files.length, 2);
  assert.deepEqual(manifest.files.map((row) => row.path).sort(), manifest.files.map((row) => row.path).sort().filter((name) => /^media\/S2-0[12]_t1_[0-9a-f]{8}\.mp4$/.test(name)));
  for (const row of manifest.files) {
    const bytes = await readFile(path.join(out, base, row.path)), n = takes.findIndex((value) => value.equals(bytes));
    assert.notEqual(n, -1, `${row.path} is a take, byte for byte`);
    assert.deepEqual([row.sha256, row.byteLength, row.runId], [sha256(takes[n]), takes[n].length, `run-${n + 1}`]);
    assert.equal(row.path.slice(-12, -4), row.sha256.slice(0, 8));
  }
  const input = { sequence, plan: planEditSequence(sequence), media: editInterchangeMediaFor(await getProjectReadOnly(project.id), sequence) };
  const text = (name) => readFile(path.join(out, base, name), "utf8");
  assert.deepEqual(editInterchangeDifferences(input, "otio", readEditOtio(await text("cut.otio"))), []);
  assert.deepEqual(editInterchangeDifferences(input, "fcpxml", readEditFcpxml(await text("cut.fcpxml"))), []);
  assert.deepEqual(editInterchangeDifferences(input, "fcp7", readEditFcp7Xml(await text("cut-premiere.xml"))), []);
  assert.deepEqual(editInterchangeDifferences(input, "edl", readEditEdl(await text("cut.edl"), 24)), []);
  for (const row of manifest.formats) assert.equal(sha256(await readFile(path.join(out, base, row.path))), row.sha256);
  /* The route serves it whole and by ranges, and lists it. */
  const whole = await route.GET(new Request(`http://local/api/projects/${project.id}/edit-sequence/export?file=${record.id}`), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(whole.status, 200);
  assert.equal(sha256(Buffer.from(await whole.arrayBuffer())), record.sha256);
  const part = await route.GET(new Request(`http://local/x?file=${record.id}`, { headers: { range: "bytes=0-511" } }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(part.status, 206); assert.equal((await part.arrayBuffer()).byteLength, 512);
  const listing = await (await route.GET(new Request("http://local/x"), { params: Promise.resolve({ projectId: project.id }) })).json();
  assert.deepEqual(listing.exports.map((row) => row.id), [record.id]);
  assert.equal(listing.cut.entryId, before.editor.cursor);
});

test("the archive lists only files the project names inside its own media roots: never an audit document, a secret, a link out or a parent folder", async () => {
  resetEditExportGate();
  const folder = path.join(process.env.COMFY_OUTPUT_DIR, "p8-archive");
  await mkdir(folder, { recursive: true });
  const put = async (name, body = "x") => { await writeFile(path.join(folder, name), body); return { filename: name, subfolder: "p8-archive", type: "output" }; };
  const good = await put("ComfyUI_00042_.mp4", "the take's bytes");
  const audit = await put("CLAUDE_CLEAN_INSTALL_SOURCE_AUDIT.md"), grok = await put("GROK_DGX_INFRASTRUCTURE_RECOVERY_AUDIT.md"), env = await put(".env", "TOKEN=1"), key = await put("id_rsa");
  const outside = path.join(path.dirname(process.env.COMFY_OUTPUT_DIR), "outside.mp4");
  await writeFile(outside, "not the project's");
  await symlink(outside, path.join(folder, "linked.mp4"));
  await writeFile(path.join(folder, "twice.mp4"), "linked twice"); await link(path.join(folder, "twice.mp4"), path.join(folder, "twice-again.mp4"));
  const ref = (filename, subfolder = "p8-archive") => ({ filename, subfolder, type: "output" });
  const base = await createProject({ name: "P8 fence" });
  const project = { ...base, shots: [{ id: "shot-x", index: 1, label: "x", keyframe: audit, clip: good, originalClip: env, audio: key, referenceImage: ref("linked.mp4"), output: ref("twice.mp4"),
    takes: [{ clip: ref("secret.mp4", "../.."), createdAt: "2026-11-18T00:00:00.000Z" }, { clip: ref("gone.mp4"), createdAt: "2026-11-18T00:00:01.000Z" }] }],
    song: { ref: grok, name: "x", durationSeconds: 1, source: "upload", attachedAt: "2026-11-18T00:00:00.000Z" } };
  const plan = await planProjectArchive(project);
  const files = plan.members.filter((row) => row.kind === "file");
  assert.deepEqual(files.map((row) => row.ref.filename), ["ComfyUI_00042_.mp4"], "only the take");
  assert.deepEqual(plan.leftOut.map((row) => row.name.split("/").pop()).sort(),
    [".env", "CLAUDE_CLEAN_INSTALL_SOURCE_AUDIT.md", "GROK_DGX_INFRASTRUCTURE_RECOVERY_AUDIT.md", "gone.mp4", "id_rsa", "linked.mp4", "secret.mp4", "twice.mp4"]);
  for (const row of plan.members) assert.doesNotMatch(row.path, /AUDIT|\.env|id_rsa|linked|secret|twice/);
  assert.deepEqual(plan.members.filter((row) => row.kind === "json").map((row) => row.path), ["project.json", "pins.json"]);
});

test("the archive is written as one tar with a manifest; its size is said before the press", async () => {
  resetEditExportGate();
  const { project, refs } = await cutProject("P8 archive");
  const before = await getProjectReadOnly(project.id), estimate = await editArchiveReading(project.id);
  const response = await route.POST(new Request("http://local/x", { method: "POST", body: JSON.stringify({ kind: "archive" }) }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 200);
  const { record } = await response.json(), bundle = exportFile(project.id, record);
  assert.deepEqual(withoutTime(await getProjectReadOnly(project.id)), withoutTime(before), "an archive never writes the project");
  assert.ok(Math.abs(record.byteLength - estimate.bytes) <= 8192 + record.byteLength * 0.05, `said ${estimate.bytes}, wrote ${record.byteLength}`);
  const { stdout } = await run("tar", ["-tf", bundle]);
  const listed = stdout.trim().split("\n"), root = listed[0].split("/")[0];
  assert.ok(listed.includes(`${root}/project.json`) && listed.includes(`${root}/pins.json`) && listed.includes(`${root}/manifest.json`));
  const out = await mkdtemp(path.join(os.tmpdir(), "p8-archive-"));
  await run("tar", ["-xf", bundle, "-C", out]);
  const manifest = JSON.parse(await readFile(path.join(out, root, "manifest.json"), "utf8"));
  for (const row of manifest.files) assert.equal(sha256(await readFile(path.join(out, root, row.path))), row.sha256, row.path);
  for (const ref of refs) {
    const bytes = await readFile(refToPath(ref));
    assert.ok(manifest.files.some((row) => row.sha256 === sha256(bytes) && row.path.startsWith("takes/")), `${ref.filename} is in the archive byte for byte`);
  }
  assert.equal(JSON.parse(await readFile(path.join(out, root, "project.json"), "utf8")).id, project.id);
  assert.deepEqual(manifest.leftOut, []);
});

test("a 9:16 cut is a new named version of the same takes: nothing renders, the 16:9 version and its master stay", async () => {
  resetEditExportGate();
  const { project, command } = await cutProject("P8 aspect");
  const master = (await command({ action: "export" })).editor.exports[0];
  const before = await getEditSequenceReading(project.id), outputs = await readdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });
  const after = await command({ action: "aspect-version", aspect: "9:16", name: "First cut · 9:16" });
  assert.deepEqual([after.sequence.width, after.sequence.height], [1080, 1920]);
  assert.deepEqual(after.sequence.sources, before.sequence.sources, "the same frozen takes");
  assert.deepEqual(after.plan.tracks.flatMap((row) => row.entries.map((entry) => [entry.instance.id, entry.startFrame, entry.endFrame])),
    before.plan.tracks.flatMap((row) => row.entries.map((entry) => [entry.instance.id, entry.startFrame, entry.endFrame])), "no frame moves");
  assert.deepEqual(after.sequence.instances.find((row) => row.id === "i1").transform, { x: -1167, y: 0, width: 3413, height: 1920 });
  assert.deepEqual(after.editor.versions.map((row) => [row.name, row.entryId]), [["First cut · 16:9", before.editor.cursor], ["First cut · 9:16", after.editor.cursor]]);
  assert.deepEqual(await readdir(process.env.COMFY_OUTPUT_DIR, { recursive: true }), outputs, "nothing was rendered or written beside the takes");
  assert.deepEqual(after.editor.exports, [master], "the old master is untouched");
  assert.deepEqual(await identifyLocalArtifact(master.ref), { sha256: master.sha256, byteLength: master.byteLength });
  const restored = await command({ action: "restore-version", versionId: after.editor.versions[0].id });
  assert.deepEqual(restored.sequence, before.sequence, "the 16:9 cut comes back exactly");
  await assert.rejects(command({ action: "aspect-version", aspect: "16:9", name: "Again" }), /already 16:9/);
});

test("exports run one at a time and refuse a cut that has moved; neither refusal writes anything", async () => {
  resetEditMediaGate(); resetEditExportGate();
  const { project, command } = await cutProject("P8 refusals");
  const cursor = (await getProjectReadOnly(project.id)).editor.cursor;
  await command({ action: "commands", commands: [{ kind: "rename", name: "Second cut" }] });
  await assert.rejects(writeEditPreview(project.id, cursor), (error) => error.status === 409 && /changed since you pressed/.test(error.message));
  const now = (await getProjectReadOnly(project.id)).editor.cursor;
  const first = writeEditInterchange(project.id, now);
  await assert.rejects(writeProjectArchive(project.id), (error) => error.status === 409 && /one at a time/.test(error.message));
  const refused = await route.POST(new Request("http://local/x", { method: "POST", body: JSON.stringify({ kind: "preview", entryId: now }) }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(refused.status, 409);
  await first;
  assert.deepEqual((await listEditExports(project.id)).map((row) => row.kind), ["interchange"]);
  const bad = await route.POST(new Request("http://local/x", { method: "POST", body: JSON.stringify({ kind: "everything" }) }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(bad.status, 400);
  assert.deepEqual((await readdir(editExportProjectDir(project.id))).filter((name) => name.endsWith(".partial")), [], "no half-written export is left");
});
