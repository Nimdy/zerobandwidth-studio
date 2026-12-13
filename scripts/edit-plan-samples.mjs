#!/usr/bin/env node
/**
 * WHAT A MASTER SHOULD SHOW, FRAME BY FRAME AND SOUND BY SOUND, READ FROM ITS OWN PLAN.
 *
 * The input of `lib/qa/edit_master_agreement.py`. A master records the exact plan it was rendered from
 * (`EditSequenceExport.plan`, lib/projects/edit-sequence-state.ts), and the Program monitor plays the same plan through
 * `sampleEditSequence`. This prints that sampler's answer for the frames and sound the instrument checks, with every
 * source the plan plays resolved to a file and its frozen identity, so the instrument can rebuild the expected picture
 * from the takes' own frames and compare it with the master's.
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --import ./scripts/register-path-aliases.mjs scripts/edit-plan-samples.mjs \
 *     --reading edit-sequence.json [--export <exportId>] --output-root <ComfyUI output dir> [--frames auto|all|N,N-M] [--out samples.json]
 *
 * `--reading` is the body of `GET /api/projects/<id>/edit-sequence` (saved, never fetched here); the export defaults to
 * the newest. Run it from the repository root. It reads files only and writes only `--out`.
 *
 * The frames: `auto` checks each picture's first, middle and last frame, the frame before every cut and every frame of
 * every dissolve; `all` checks every frame. Each checked frame brings its neighbours, whose expected pictures the
 * instrument needs to say whether the master is one frame early or late. The sound: every stretch where the same layers
 * play at the same gains for at least half a second, and every stretch where nothing plays.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { editActiveTrackIds, sampleEditSequence } from "@/lib/projects/edit-sequence";
import { editTitlesAt } from "@/lib/projects/edit-titles";

/** A sound stretch must play this long (output frames) to be fitted, after this many frames are left off each end. */
const AUDIO_MIN_FRAMES = 12, AUDIO_TRIM_FRAMES = 2, AUDIO_MAX_FRAMES = 72;

function parseFrames(spec, plan) {
  if (spec === "all") return Array.from({ length: plan.durationFrames }, (_, frame) => frame);
  if (spec === "auto") {
    const frames = new Set(), active = editActiveTrackIds(plan.tracks.map(row => row.track));
    for (const { track, entries } of plan.tracks) if (track.kind === "video" && active.has(track.id)) entries.forEach((entry, index) => {
      for (const frame of [entry.startFrame, Math.floor((entry.startFrame + entry.endFrame - 1) / 2), entry.endFrame - 1]) frames.add(frame);
      for (let frame = entry.prerollStartFrame; frame < entry.startFrame; frame++) frames.add(frame);
      if (index > 0) frames.add(entry.prerollStartFrame - 1);
    });
    return [...frames].filter(frame => frame >= 0 && frame < plan.durationFrames).sort((a, b) => a - b);
  }
  const frames = new Set();
  for (const part of spec.split(",")) {
    const [from, to = from] = part.split("-").map(Number);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > to) throw new Error(`Not a frame or range: ${part}`);
    for (let frame = from; frame <= to; frame++) if (frame >= 0 && frame < plan.durationFrames) frames.add(frame);
  }
  return [...frames].sort((a, b) => a - b);
}

/** The picture layers at one frame, in the instrument's terms. */
function pictureAt(plan, sequence, frame) {
  const sample = sampleEditSequence(plan, frame);
  return { frame, titles: sequence ? editTitlesAt(sequence, frame).length : 0,
    video: sample.video.map(track => ({ trackId: track.trackId, order: track.order, layers: track.layers.map(layer => ({ instanceId: layer.instanceId, sourceId: layer.sourceId,
      sourceFrame: layer.sourceFrame, weight: layer.weight, opacity: layer.opacity, transform: { ...layer.transform } })) })) };
}
const soundKey = (plan, frame) => sampleEditSequence(plan, frame).audio.map(layer => `${layer.instanceId}:${layer.gain}`).sort().join("|");

/** Where the visible pictures change, the frames each dissolve spans, and the stretches of steady sound or silence. */
function structure(plan) {
  const boundaries = [], dissolves = [];
  let previous = null;
  for (let frame = 0; frame < plan.durationFrames; frame++) {
    const visible = sampleEditSequence(plan, frame).video.flatMap(track => track.layers.map(layer => layer.instanceId)).sort().join("|");
    if (previous !== null && visible !== previous) boundaries.push(frame);
    previous = visible;
  }
  const active = editActiveTrackIds(plan.tracks.map(row => row.track));
  for (const { track, entries } of plan.tracks) if (track.kind === "video" && active.has(track.id)) for (const entry of entries) {
    if (entry.startFrame > entry.prerollStartFrame) dissolves.push({ trackId: track.id, incoming: entry.instance.id, startFrame: entry.prerollStartFrame, endFrame: entry.startFrame });
  }
  const stretches = [];
  let from = 0, key = plan.durationFrames ? soundKey(plan, 0) : "";
  for (let frame = 1; frame <= plan.durationFrames; frame++) {
    const next = frame < plan.durationFrames ? soundKey(plan, frame) : null;
    if (next === key) continue;
    stretches.push({ from, to: frame, key }); from = frame; key = next;
  }
  const windows = [], silences = [];
  for (const stretch of stretches) {
    const start = stretch.from + AUDIO_TRIM_FRAMES, end = Math.min(stretch.to - AUDIO_TRIM_FRAMES, start + AUDIO_MAX_FRAMES);
    if (end - start < AUDIO_MIN_FRAMES - 2 * AUDIO_TRIM_FRAMES) continue;
    if (!stretch.key) { silences.push({ startFrame: start, endFrame: end }); continue; }
    const layers = sampleEditSequence(plan, start).audio.map(layer => ({ instanceId: layer.instanceId, trackId: layer.trackId, sourceId: layer.sourceId,
      sourceSeconds: layer.sourceSeconds, gain: layer.gain }));
    windows.push({ startFrame: start, endFrame: end, layers });
  }
  return { boundaries, dissolves, windows, silences };
}

/**
 * The instrument's input for one plan. `sources` maps each source id the plan plays to its file; `sequence` (the history
 * entry the master was cut from) lets a frame with titles say so, since the instrument rebuilds pictures, not text.
 */
export function editPlanSamples({ plan, sequence = null, sourcePath, frames = "auto", exportRecord = null }) {
  const checked = parseFrames(frames, plan), wanted = new Set();
  for (const frame of checked) for (const near of [frame - 1, frame, frame + 1]) if (near >= 0 && near < plan.durationFrames) wanted.add(near);
  const sources = {};
  for (const { entries } of plan.tracks) for (const { source } of entries) sources[source.id] ??= { path: sourcePath(source), kind: source.kind, label: source.label,
    sha256: source.sha256, byteLength: source.byteLength, frameCount: source.frameCount, fpsNumerator: source.fpsNumerator, fpsDenominator: source.fpsDenominator, hasAudio: source.hasAudio };
  const shape = structure(plan);
  return { version: 1, kind: "edit-plan-samples", sequenceId: plan.sequenceId, exportId: exportRecord?.id ?? null, exportSha256: exportRecord?.sha256 ?? null,
    width: plan.width, height: plan.height, fps: plan.fps, durationFrames: plan.durationFrames, sources, checked,
    frames: [...wanted].sort((a, b) => a - b).map(frame => pictureAt(plan, sequence, frame)), ...shape };
}

function option(argv, name, fallback) {
  const at = argv.indexOf(name);
  return at < 0 ? fallback : argv[at + 1];
}
async function main(argv) {
  const readingFile = option(argv, "--reading"), outputRoot = option(argv, "--output-root"), out = option(argv, "--out");
  if (!readingFile || !outputRoot) throw new Error("usage: edit-plan-samples.mjs --reading <edit-sequence GET body> --output-root <dir> [--export <id>] [--frames auto|all|N,N-M] [--out file]");
  const reading = JSON.parse(readFileSync(readingFile, "utf8")), exports = reading.editor?.exports ?? [];
  const wanted = option(argv, "--export"), record = wanted ? exports.find(row => row.id === wanted) : exports.at(-1);
  if (!record) throw new Error(wanted ? `No export ${wanted} in this reading.` : "This reading has no export.");
  const entry = reading.editor.history.find(row => row.id === record.entryId) ?? null;
  const root = path.resolve(outputRoot);
  const sourcePath = source => {
    if (source.ref.type !== "output") throw new Error(`Source ${source.id} is not in the output folder.`);
    const file = path.resolve(root, source.ref.subfolder ?? "", source.ref.filename);
    if (!file.startsWith(`${root}${path.sep}`)) throw new Error(`Source ${source.id} resolves outside the output folder.`);
    return file;
  };
  const samples = editPlanSamples({ plan: record.plan, sequence: entry?.sequence ?? null, sourcePath, frames: option(argv, "--frames", "auto"), exportRecord: record });
  const text = `${JSON.stringify(samples)}\n`;
  if (out) writeFileSync(out, text, { flag: "wx" }); else process.stdout.write(text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
