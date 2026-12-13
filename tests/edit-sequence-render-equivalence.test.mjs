/**
 * THE MASTER'S GRAPH, MADE TO SCALE WITH THE FILM, DRAWS THE SAME BYTES (2026-11-19).
 *
 * Take 2 of Four Seasons (36 clips, 3:00) took 55 minutes to export: every layer was padded with transparent black to
 * the whole film and summed by a chain of per-pixel `blend` expressions, so each output frame pushed all 36 clips
 * through 35 blends. `editSequenceRenderFilter` now lays each track's layers end to end in lanes (one lane for hard
 * cuts, two where pre-roll joins overlap) and premultiplies the steady stretch of each layer through an exact table.
 *
 * The bar is byte-identical decoded frames. `referenceFilter` below is the graph exactly as it was at a58175c (video
 * and sound; titles and draft proxies are unchanged plumbing), and both graphs run here on one sequence that has every
 * case take 2 lacks: dissolves (pre-roll joins), fades in and out with curve offsets, opacity, a hold, a retime, a gap,
 * a letterboxed and a partly off-canvas transform box, a source with partial alpha and detail in its last column and
 * row, two picture tracks and a second lane. Their `[outv]` frames (before any encoder) must hash the same, frame by
 * frame. CPU only; isolated data (tests/setup.mjs).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { editDuckExpression, editEnvelopeSteadyFrames, editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { timelineEditVideoFilter } from "@/lib/projects/timeline-edit-render";

const run = promisify(execFile), bin = await resolveFfmpeg();

/* ─────────────────────────── the graph as it was at a58175c ─────────────────────────── */

const number = (value) => value.toFixed(12).replace(/\.?0+$/, "") || "0";
function activeTracks(plan) {
  const solo = new Set(plan.tracks.filter(row => row.track.solo && !row.track.muted).map(row => row.track.kind));
  return plan.tracks.filter(row => !row.track.muted && (!solo.has(row.track.kind) || row.track.solo));
}
function envelope(entry, next, localFrame) {
  const handle = entry.startFrame - entry.prerollStartFrame, duration = entry.endFrame - entry.startFrame;
  const body = `(${localFrame}-${handle})`;
  const fadeIn = entry.instance.fadeInFrames ? `min(1,(${body}+${entry.instance.fadeInOffsetFrames ?? 0})/${entry.instance.fadeInFrames})` : "1";
  const fadeOut = entry.instance.fadeOutFrames ? `min(1,(${duration}-${body}+${entry.instance.fadeOutOffsetFrames ?? 0})/${entry.instance.fadeOutFrames})` : "1";
  const fade = `if(lt(${body},0),1,min(${fadeIn},${fadeOut}))`;
  const incoming = handle ? `min(1,${localFrame}/${handle})` : "1";
  const overlap = next?.instance.overlapFrames ?? 0;
  const outgoing = overlap && next ? `min(1,(${next.startFrame - entry.prerollStartFrame}-${localFrame})/${overlap})` : "1";
  return `max(0,${fade}*${incoming}*${outgoing})`;
}
function referenceFilter(plan, sourceIndexes) {
  const filters = [], audio = [], tracks = activeTracks(plan), fps = plan.fps;
  const uses = new Map();
  let serial = 0;
  const entries = tracks.flatMap(({ track, entries }) => entries.map((entry, index) => {
    const prefix = `e${serial++}`, use = uses.get(entry.source.id) ?? { video: [], audio: [] };
    use[track.kind].push(prefix + "input"); uses.set(entry.source.id, use);
    return { track, entry, next: entries[index + 1], prefix };
  }));
  for (const [id, use] of uses) {
    for (const kind of ["video", "audio"]) if (use[kind].length) {
      const input = sourceIndexes.get(id);
      filters.push(`[${input}:${kind === "video" ? "v" : "a"}:0]${kind === "video" ? "split" : "asplit"}=${use[kind].length}${use[kind].map(label => `[${label}]`).join("")}`);
    }
  }
  const trackOutputs = new Map();
  for (const { track, entry, next, prefix } of entries) {
    const handle = entry.startFrame - entry.prerollStartFrame, frames = entry.endFrame - entry.prerollStartFrame;
    if (track.kind === "video") {
      const clock = entry.edit.source, input = `[${prefix}input]settb=${clock.fpsDenominator}/${clock.fpsNumerator},setpts=N,`;
      filters.push(timelineEditVideoFilter(entry.edit).replace(/\[([a-z]+)\]/g, (_, name) => `[${prefix}${name}]`).replaceAll("[0:v:0]", input));
      const box = entry.instance.transform ?? { x: 0, y: 0, width: plan.width, height: plan.height };
      filters.push(`[${prefix}outv]format=rgba,scale=${box.width}:${box.height}:force_original_aspect_ratio=decrease,` +
        `pad=${box.width}:${box.height}:(ow-iw)/2:(oh-ih)/2:color=black@0[${prefix}box]`);
      filters.push(`color=black@0:s=${plan.width}x${plan.height}:r=${fps},format=rgba,trim=end_frame=${frames},setpts=N/(${fps}*TB)[${prefix}canvas]`);
      filters.push(`[${prefix}canvas][${prefix}box]overlay=x=${box.x}:y=${box.y}:format=rgb:alpha=straight:shortest=1:repeatlast=0,format=gbrap[${prefix}placed]`);
      const factor = `${number(entry.instance.opacity)}*(${envelope(entry, next, "N")})`;
      filters.push(`[${prefix}placed]geq=r='r(X,Y)*alpha(X,Y)/255*(${factor})':g='g(X,Y)*alpha(X,Y)/255*(${factor})':` +
        `b='b(X,Y)*alpha(X,Y)/255*(${factor})':a='alpha(X,Y)*(${factor})',` +
        `tpad=start_mode=add:start=${entry.prerollStartFrame}:stop_mode=add:stop=${plan.durationFrames - entry.endFrame}:color=black@0,` +
        `trim=end_frame=${plan.durationFrames},setpts=N/(${fps}*TB),format=gbrap[${prefix}layer]`);
      const outputs = trackOutputs.get(track.id) ?? []; outputs.push(prefix + "layer"); trackOutputs.set(track.id, outputs);
    } else {
      const start = entry.instance.inFrame * entry.source.fpsDenominator / entry.source.fpsNumerator - handle / fps;
      const end = entry.instance.outFrame * entry.source.fpsDenominator / entry.source.fpsNumerator;
      const ducked = track.duck ? `*${editDuckExpression(plan, track, `((n*${fps}/48000)+${entry.prerollStartFrame})`, entry.prerollStartFrame, entry.endFrame)}` : "";
      const gain = `${number(entry.instance.gain * track.gain)}*(${envelope(entry, next, `(n*${fps}/48000)`)})${ducked}`;
      filters.push(`[${prefix}input]${entry.source.kind === "audio" ? "asetpts=N/SR/TB," : ""}` +
        `atrim=start=${number(start)}:end=${number(end)},asetpts=PTS-${number(start)}/TB,aresample=48000:first_pts=0,` +
        `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${number(frames / fps)},` +
        `aeval=exprs='val(0)*(${gain})|val(1)*(${gain})':c=stereo,` +
        `adelay=delays=${Math.ceil(entry.prerollStartFrame * 48000 / fps)}S:all=1,asetpts=N/SR/TB,apad,atrim=duration=${number(plan.durationFrames / fps)}[${prefix}audio]`);
      audio.push(prefix + "audio");
    }
  }
  filters.push(`color=black:s=${plan.width}x${plan.height}:r=${fps},format=gbrap,trim=end_frame=${plan.durationFrames},setpts=N/(${fps}*TB)[base0]`);
  let base = "base0", layerNumber = 0;
  for (const { track } of tracks.filter(row => row.track.kind === "video")) {
    const layers = trackOutputs.get(track.id) ?? [];
    if (!layers.length) continue;
    let mix = layers[0];
    for (const layer of layers.slice(1)) {
      const label = `mix${layerNumber++}`;
      filters.push(`[${mix}][${layer}]blend=all_expr='A+B':shortest=1[${label}]`); mix = label;
    }
    const label = `base${++layerNumber}`;
    filters.push(`[${base}][${mix}]overlay=format=rgb:alpha=premultiplied:shortest=1:repeatlast=0[${label}]`); base = label;
  }
  filters.push(`[${base}]format=yuv420p[outv]`);
  if (audio.length) filters.push(`${audio.map(label => `[${label}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest:dropout_transition=0,aformat=channel_layouts=stereo,atrim=duration=${number(plan.durationFrames / fps)}[outa]`);
  else filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${number(plan.durationFrames / fps)}[outa]`);
  return filters.join(";\n");
}

/* ─────────────────────────── fixtures ─────────────────────────── */

/** A lossless take from a lavfi source, probed as the editor probes a take. */
async function source(filter, { pixFmt = "yuv420p", frames = 48, audio = false } = {}) {
  const id = randomUUID(), ref = { filename: `${id}.mkv`, subfolder: "edit-sequence-equivalence", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", filter, ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=550:sample_rate=48000:duration=2"] : []),
    "-frames:v", String(frames), "-c:v", "ffv1", "-threads", "2", "-pix_fmt", pixFmt, ...(audio ? ["-c:a", "pcm_s16le", "-shortest"] : []), refToPath(ref)]);
  return probeEditSequenceSource({ key: id, label: id, kind: "video", shotId: null, takeRunId: null, ref }, id);
}
const track = (id, kind = "video", order = 0) => ({ id, kind, label: id, order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0,
  fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });

/** Decode a graph's `[outv]` and `[outa]` to per-frame hashes: the frames as they reach the encoder. */
async function framemd5(graph, sources) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zb-equivalence-"));
  try {
    const script = path.join(dir, "graph.ffmpeg");
    await writeFile(script, graph);
    const { stdout } = await run(bin, ["-nostdin", "-v", "error", ...sources.flatMap(row => ["-threads", "2", "-i", refToPath(row.ref)]), "-filter_complex_threads", "2",
      "-filter_complex_script", script, "-map", "[outv]", "-map", "[outa]", "-f", "framemd5", "-"], { maxBuffer: 1 << 26 });
    return stdout.split("\n").filter(line => line && !line.startsWith("#"));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const count = (graph, pattern) => graph.match(pattern)?.length ?? 0;
/** A lane: layers end to end, then transparent black to the end of the film (a hold's or pre-roll's own concat is not one). */
const LANE = /concat=n=\d+:v=1:a=0,tpad=stop_mode=add/g;

test("the lane graph decodes to the same bytes as the whole-film graph through dissolves, fades, opacity, holds, retimes, gaps, boxes and partial alpha", async () => {
  // Detail everywhere, including the last column and row, so a wrong edge or a wrong premultiply shows in the hash.
  const pattern = await source("testsrc2=s=96x54:r=24", { audio: true });
  const narrow = await source("rgbtestsrc=s=80x60:r=24,format=yuv420p");
  const alpha = await source("testsrc2=s=96x54:r=24,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='mod(X*7+Y*3+N*5,256)'", { pixFmt: "yuva420p" });
  const noise = await source("cellauto=s=96x54:r=24:rule=110,format=yuv420p");
  const sequence = { version: 1, id: randomUUID(), name: "Equivalence", fps: 24, width: 96, height: 54,
    sources: [pattern, narrow, alpha, noise], tracks: [track("v1"), track("v2", "video", 1), track("a1", "audio")], instances: [
      // V1: a fade in, then a dissolve into a pillarboxed take at 60 %; a gap; a held take that fades out and dissolves into
      // the pattern again; then a hard cut into a take whose fade-in curve starts part way (a split's offset).
      clip("open", pattern.id, "v1", 0, 0, 30, { fadeInFrames: 6 }),
      clip("pillar", narrow.id, "v1", 30, 10, 40, { overlapFrames: 8, opacity: 0.6 }),
      clip("held", noise.id, "v1", 66, 0, 20, { holdFrames: 6, fadeOutFrames: 5, fadeOutOffsetFrames: 1 }),
      clip("return", pattern.id, "v1", 92, 20, 44, { overlapFrames: 10 }),
      clip("cut", narrow.id, "v1", 116, 0, 12, { fadeInFrames: 6, fadeInOffsetFrames: 3 }),
      // V2: a partial-alpha take in a box, faded and at 70 %; a slowed take in a box hanging off the left edge.
      clip("inset", alpha.id, "v2", 10, 0, 40, { transform: { x: 8, y: 4, width: 48, height: 40 }, opacity: 0.7, fadeInFrames: 4, fadeOutFrames: 4 }),
      clip("slow", narrow.id, "v2", 50, 0, 20, { transform: { x: -10, y: 10, width: 60, height: 30 }, retimeRepeat: 2 }),
      clip("sound", pattern.id, "a1", 0, 0, 48, { fadeInFrames: 4 }),
    ] };
  const plan = planEditSequence(sequence), indexes = new Map(sequence.sources.map((row, index) => [row.id, index]));
  const graph = editSequenceRenderFilter(plan, indexes);
  // The shape that makes it fast: V1's dissolves need two lanes and one sum, V2 needs one; whole layers steady or not.
  assert.equal(count(graph, /blend=/g), 1, "one sum, for V1's second lane only");
  assert.equal(count(graph, LANE), 3, "two lanes on V1, one on V2");
  assert.ok(count(graph, /lut2=/g) >= 7 && count(graph, /geq=/g) >= 6, "steady stretches through the table, fades and joins through geq");
  const [before, after] = await Promise.all([framemd5(referenceFilter(plan, indexes), sequence.sources), framemd5(graph, sequence.sources)]);
  assert.equal(before.filter(line => line.startsWith("0,")).length, plan.durationFrames);
  assert.equal(after.length, before.length);
  for (const [n, line] of before.entries()) assert.equal(after[n], line, `stream line ${n} differs`);
});

test("a track of hard cuts is one lane with no sum however many clips it has, and dissolves on every cut make exactly two", () => {
  const take = { id: "take", label: "take", kind: "video", shotId: null, hasAudio: false, ref: { filename: "take.mp4", subfolder: "x", type: "output" }, clipRunId: null,
    sha256: "a".repeat(64), byteLength: 1, frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 };
  for (const clips of [2, 12, 36]) {
    const cuts = Array.from({ length: clips }, (_, n) => clip(`c${n}`, "take", "v1", n * 100, 0, 100));
    const dissolves = Array.from({ length: clips }, (_, n) => clip(`d${n}`, "take", "v1", n * 100, n ? 12 : 0, n ? 112 : 100, n ? { overlapFrames: 12 } : {}));
    for (const [instances, lanes] of [[cuts, 1], [dissolves, 2]]) {
      const plan = planEditSequence({ version: 1, id: "s", name: "s", fps: 24, width: 64, height: 36, sources: [take], tracks: [track("v1")], instances });
      const graph = editSequenceRenderFilter(plan, new Map([["take", 0]]));
      assert.equal(count(graph, LANE), lanes, `${clips} clips`);
      assert.equal(count(graph, /blend=/g), lanes - 1, `${clips} clips`);
      assert.equal(count(graph, new RegExp(`trim=end_frame=${plan.durationFrames}(?![0-9])`, "g")), lanes + 1, "only the lanes and the black base run the whole film");
    }
  }
});

test("the steady stretch is exactly where the factor the geq evaluates is 1", () => {
  // The factor as ffmpeg's expression engine computes it: the same doubles, the same order.
  const factor = (entry, next, N) => {
    const handle = entry.startFrame - entry.prerollStartFrame, duration = entry.endFrame - entry.startFrame, body = N - handle, instance = entry.instance;
    const fadeIn = instance.fadeInFrames ? Math.min(1, (body + (instance.fadeInOffsetFrames ?? 0)) / instance.fadeInFrames) : 1;
    const fadeOut = instance.fadeOutFrames ? Math.min(1, (duration - body + (instance.fadeOutOffsetFrames ?? 0)) / instance.fadeOutFrames) : 1;
    const fade = body < 0 ? 1 : Math.min(fadeIn, fadeOut), incoming = handle ? Math.min(1, N / handle) : 1;
    const overlap = next?.instance.overlapFrames ?? 0, outgoing = overlap && next ? Math.min(1, (next.startFrame - entry.prerollStartFrame - N) / overlap) : 1;
    return Math.max(0, fade * incoming * outgoing);
  };
  const take = { id: "take", label: "take", kind: "video", shotId: null, hasAudio: false, ref: { filename: "take.mp4", subfolder: "x", type: "output" }, clipRunId: null,
    sha256: "a".repeat(64), byteLength: 1, frameCount: 400, fpsNumerator: 24, fpsDenominator: 1 };
  let checked = 0;
  for (const fadeIn of [0, 1, 7, 30]) for (const fadeOut of [0, 1, 9, 30]) for (const overlap of [0, 1, 6, 24]) for (const offset of [0, 2, 11]) {
    const first = clip("a", "take", "v1", 0, 0, 40, { fadeInFrames: fadeIn, fadeOutFrames: fadeOut, fadeOutOffsetFrames: offset });
    const second = clip("b", "take", "v1", 40, 30, 70, { overlapFrames: overlap, fadeInFrames: fadeIn, fadeInOffsetFrames: offset, fadeOutFrames: fadeOut });
    const third = clip("c", "take", "v1", 80, 60, 70, { overlapFrames: Math.min(overlap, 10) });
    let plan;
    try { plan = planEditSequence({ version: 1, id: "s", name: "s", fps: 24, width: 64, height: 36, sources: [take], tracks: [track("v1")], instances: [first, second, third] }); }
    catch { continue; }
    const entries = plan.tracks[0].entries;
    for (const [index, entry] of entries.entries()) {
      const next = entries[index + 1], steady = editEnvelopeSteadyFrames(entry, next), frames = entry.endFrame - entry.prerollStartFrame;
      for (let N = 0; N < frames; N++) {
        assert.equal(factor(entry, next, N) === 1, !!steady && N >= steady.from && N < steady.to, `${entry.instance.id} frame ${N}: fade ${fadeIn}/${fadeOut} overlap ${overlap} offset ${offset}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 10000, `checked ${checked} frames`);
});
