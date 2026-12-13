import "server-only";
import { spawn } from "node:child_process";
import { constants as fsConstants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { enhanceThreads, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { stitchTimeoutMs, stitchVideoEncodeArgs } from "@/lib/comfy/encode-args";
import { currentEncodeProfile } from "@/lib/system/hardware/encode-profile";
import { editDuckSpans, editPictureFit, planEditSequence, type EditPictureSize, type EditPlanEntry, type EditSequence, type EditSequencePlan, type EditSource, type EditTrack,
  type EditTransform } from "./edit-sequence";
import { probeEditPictureSize, verifyEditSequenceSource } from "./edit-sequence-media";
import { editDraftSlate, editPreviewSequence } from "./edit-export";
import { editFfmpegProgressReader, type EditExportProgressCounter } from "./edit-export-progress";
import { editTitleScript } from "./edit-titles";
import { readExactLocalArtifactBytes } from "./local-artifact-identity";
import { timelineEditVideoFilter } from "./timeline-edit-render";
import type { ComfyRef } from "./types";
import { EditSequenceRefusalError } from "./edit-sequence-state";

const number = (value: number): string => value.toFixed(12).replace(/\.?0+$/, "") || "0";
/** Where the export's title face lives on a Debian/Ubuntu host; without it libass asks fontconfig for the same family. */
const EDIT_TITLE_FONTS_DIR = "/usr/share/fonts/truetype/dejavu";

/**
 * THE DUCK AS AN FFMPEG EXPRESSION (P6) of the absolute output frame `at`: the same spans and the same linear ramps as
 * `editDuckDepth`, limited to the spans that can reach [from, to), so a long cut does not evaluate every voice clip per sample.
 */
export function editDuckExpression(plan: EditSequencePlan, track: EditTrack, at: string, from: number, to: number): string {
  if (!track.duck) return "1";
  const ramp = track.duck.rampFrames;
  const spans = editDuckSpans(plan, track).filter(span => span.endFrame + ramp > from && span.startFrame - ramp < to);
  if (!spans.length) return "1";
  const depth = spans.map(span => ramp > 0 ? `clip(min((${at}-${span.startFrame - ramp})/${ramp},(${span.endFrame + ramp}-${at})/${ramp}),0,1)`
    : `gte(${at},${span.startFrame})*lt(${at},${span.endFrame})`).reduce((sum, term) => `max(${sum},${term})`);
  return `(1-${number(1 - track.duck.gain)}*${depth})`;
}
function activeTracks(plan: EditSequencePlan) {
  const solo = new Set(plan.tracks.filter(row => row.track.solo && !row.track.muted).map(row => row.track.kind));
  return plan.tracks.filter(row => !row.track.muted && (!solo.has(row.track.kind) || row.track.solo));
}
/** The same continuous ordinary fade and pre-roll join envelopes as the shared sampler. */
function envelope(entry: EditPlanEntry, next: EditPlanEntry | undefined, localFrame: string): string {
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
/**
 * WHERE `envelope` IS EXACTLY 1, as local frames [from, to) of the layer, or null. Every term above is `min(1, p/q)` with
 * whole numbers p and a positive q, which is 1 exactly when p >= q (a correctly rounded quotient of p < q stays below 1),
 * and the ordinary fade is read only once the body has begun; so this is integer arithmetic on the same numbers, and
 * the frames between are one interval (the fade-in and incoming join only rise, the fade-out and outgoing join only fall).
 */
export function editEnvelopeSteadyFrames(entry: EditPlanEntry, next: EditPlanEntry | undefined): { readonly from: number; readonly to: number } | null {
  const handle = entry.startFrame - entry.prerollStartFrame, duration = entry.endFrame - entry.startFrame, frames = handle + duration;
  const { fadeInFrames: fadeIn, fadeOutFrames: fadeOut } = entry.instance, overlap = next?.instance.overlapFrames ?? 0;
  const from = Math.max(0, handle, fadeIn ? handle + fadeIn - (entry.instance.fadeInOffsetFrames ?? 0) : 0);
  const to = Math.min(frames, fadeOut ? handle + duration + (entry.instance.fadeOutOffsetFrames ?? 0) - fadeOut + 1 : frames,
    overlap && next ? next.startFrame - entry.prerollStartFrame - overlap + 1 : frames);
  return from < to ? { from, to } : null;
}
/**
 * ONE LAYER, PREMULTIPLIED: colour times alpha over 255 times the layer's factor, and alpha times the factor, each
 * truncated to 8 bits, exactly as the `geq` this graph has always run. That `geq` reads pixels with its default bilinear
 * lookup, which clamps to the second-last column and row, so a layer's last column and last row repeat the ones beside
 * them; the exact replacements below keep that too.
 *
 * Where the factor moves (a fade, a pre-roll join) the frames go through that `geq`, its frame number offset to the run.
 * Where it is constant, the same arithmetic is a table of (colour, alpha) pairs (`lut2` against the alpha plane copied
 * into every plane), evaluated by the same expression engine on the same doubles, then `fillborders=smear` repeats the
 * last column and row as the clamp did: the same bytes at a fraction of the cost. Returns the runs' labels in order.
 */
function premultipliedLayer(filters: string[], prefix: string, entry: EditPlanEntry, next: EditPlanEntry | undefined, gapFrames: number): string[] {
  const frames = entry.endFrame - entry.prerollStartFrame, opacity = number(entry.instance.opacity), steady = editEnvelopeSteadyFrames(entry, next);
  const runs = !steady ? [{ from: 0, to: frames, steady: false }] : [{ from: 0, to: steady.from, steady: false }, { ...steady, steady: true }, { from: steady.to, to: frames, steady: false }]
    .filter(run => run.from < run.to);
  if (runs.length > 1) filters.push(`[${prefix}placed]split=${runs.length}${runs.map((_, index) => `[${prefix}run${index}in]`).join("")}`);
  return runs.map((run, index) => {
    const input = runs.length > 1 ? `[${prefix}run${index}in]trim=start_frame=${run.from}:end_frame=${run.to},` : `[${prefix}placed]`;
    const pad = index === 0 ? `,tpad=start_mode=add:start=${gapFrames}:color=black@0` : "", label = `${prefix}run${index}`;
    if (run.steady) {
      const premultiply = `x*y/255*(${opacity})`;
      filters.push(`${input}split[${prefix}colour${index}][${prefix}alpha${index}];[${prefix}alpha${index}]shuffleplanes=3:3:3:3[${prefix}alphas${index}];` +
        `[${prefix}colour${index}][${prefix}alphas${index}]lut2=c0='${premultiply}':c1='${premultiply}':c2='${premultiply}':c3='x*(${opacity})',` +
        `fillborders=right=1:bottom=1:mode=smear${pad}[${label}]`);
    } else {
      const factor = `${opacity}*(${envelope(entry, next, run.from ? `(N+${run.from})` : "N")})`;
      filters.push(`${input}geq=r='r(X,Y)*alpha(X,Y)/255*(${factor})':g='g(X,Y)*alpha(X,Y)/255*(${factor})':` +
        `b='b(X,Y)*alpha(X,Y)/255*(${factor})':a='alpha(X,Y)*(${factor})'${pad}[${label}]`);
    }
    return label;
  });
}

/**
 * HOW ONE PICTURE MEETS ITS BOX in the master's graph, as the shared owner decides it (`editPictureFit`, which the Program
 * canvas reads too): a picture of the box's shape is scaled to COVER the box and centre-cropped to it, exactly the part
 * the canvas draws; any other picture, or one whose size is not known, is CONTAINED with transparent padding, the graph
 * text every master used before 2026-11-23, so a portrait placement, or a picture-in-picture box of another shape,
 * renders the bytes it did. A picture-in-picture box of the take's own shape covers, as the whole frame does.
 * `size` is the pixel size of the input the picture is read from (the take, or the draft's proxy).
 */
export function editPictureFitFilter(size: EditPictureSize | undefined, box: EditTransform): string {
  return size && editPictureFit(size, box).cover ? `scale=${box.width}:${box.height}:force_original_aspect_ratio=increase,crop=${box.width}:${box.height}`
    : `scale=${box.width}:${box.height}:force_original_aspect_ratio=decrease,pad=${box.width}:${box.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
}

/** One FFmpeg graph consumes the exact plan used by preview. Track joins add
 * premultiplied colour AND alpha; only then are independent tracks composited.
 *
 * WORK IN PROPORTION TO THE FILM, NOT CLIPS TIMES FILM (2026-11-19). Each layer used to be padded with transparent black
 * to the whole film and every layer of a track summed by a chain of per-pixel `blend` expressions, so every output frame
 * carried every clip: take 2 of Four Seasons (36 clips, 3:00) spent 0.47 s filtering each frame before x264 saw it, and
 * its export took 55 minutes. This graph filters the whole of take 2 in 86 s on the Spark
 * (the measurements are in docs/RIG_DGX_SPARK.md, "How this rig encodes").
 * Layers on one track meet only at a pre-roll join, so each takes the first LANE of its track that is clear by its
 * pre-roll: a lane is its layers one after another (`concat`) with transparent black in the gaps, and lanes are summed
 * as before. A track of hard cuts is one lane and no sum. Adding transparent black is adding zero, so every frame keeps
 * the same bytes; `tests/edit-sequence-render-equivalence.test.mjs` decodes both graphs and compares them.
 *
 * `pictureIndexes` (P8's draft preview) reads a source's PICTURE from another input, its frame-exact proxy (one proxy
 * frame per native frame on the same clock, `edit-media-server.ts`), while its sound still comes from `sourceIndexes`.
 * Absent, every stream comes from `sourceIndexes` and the graph is exactly the master's.
 *
 * `pictureSizes` names, by source id, the pixel size of the input each picture is read from, so it is fitted to its box by
 * the shared rule (`editPictureFitFilter`). Both renderers below read every size; a picture missing from it is contained. */
export function editSequenceRenderFilter(plan: EditSequencePlan, sourceIndexes: ReadonlyMap<string, number>, titles?: { readonly script: string; readonly fontsDir?: string },
  pictureIndexes?: ReadonlyMap<string, number>, pictureSizes?: ReadonlyMap<string, EditPictureSize>): string {
  const filters: string[] = [], audio: string[] = [], tracks = activeTracks(plan), fps = plan.fps;
  const uses = new Map<string, { video: string[]; audio: string[] }>();
  let serial = 0;
  const entries = tracks.flatMap(({ track, entries }) => entries.map((entry, index) => {
    const prefix = `e${serial++}`, use = uses.get(entry.source.id) ?? { video: [], audio: [] };
    use[track.kind].push(prefix + "input"); uses.set(entry.source.id, use);
    return { track, entry, next: entries[index + 1], prefix };
  }));
  for (const [id, use] of uses) {
    for (const kind of ["video", "audio"] as const) if (use[kind].length) {
      const input = (kind === "video" ? pictureIndexes?.get(id) : undefined) ?? sourceIndexes.get(id);
      if (input === undefined) throw new EditSequenceRefusalError("The sequence source has no exact private input.");
      filters.push(`[${input}:${kind === "video" ? "v" : "a"}:0]${kind === "video" ? "split" : "asplit"}=${use[kind].length}${use[kind].map(label => `[${label}]`).join("")}`);
    }
  }
  const lanes = new Map<string, { endFrame: number; layers: string[] }[]>();
  for (const { track, entry, next, prefix } of entries) {
    const handle = entry.startFrame - entry.prerollStartFrame, frames = entry.endFrame - entry.prerollStartFrame;
    if (track.kind === "video") {
      // EVERY PICTURE IS RESTAMPED FROM ITS FRAME INDEX on its own clock (P6), in a time base of exactly one native frame,
      // so the shared rate conversion reads the native frame the preview's sampler names. A container that rounds its
      // timestamps to milliseconds (Matroska) otherwise showed a clip's next frame one output frame late at some In
      // points, and a retimed clock stretched in such a time base rounded again; a take with exact timestamps (the LTX
      // MP4s, 1/12288) restamps to the times it already had and renders as before. A retimed picture (P5) is the same
      // source on a clock `retimeRepeat` times slower (`entry.edit.source` is that clock), so its frame-indexed trims stay
      // put and each frame repeats exactly.
      const clock = entry.edit.source, input = `[${prefix}input]settb=${clock.fpsDenominator}/${clock.fpsNumerator},setpts=N,`;
      filters.push(timelineEditVideoFilter(entry.edit).replace(/\[([a-z]+)\]/g, (_, name) => `[${prefix}${name}]`).replaceAll("[0:v:0]", input));
      const box = entry.instance.transform ?? { x: 0, y: 0, width: plan.width, height: plan.height };
      filters.push(`[${prefix}outv]format=rgba,${editPictureFitFilter(pictureSizes?.get(entry.source.id), box)}[${prefix}box]`);
      filters.push(`color=black@0:s=${plan.width}x${plan.height}:r=${fps},format=rgba,trim=end_frame=${frames},setpts=N/(${fps}*TB)[${prefix}canvas]`);
      filters.push(`[${prefix}canvas][${prefix}box]overlay=x=${box.x}:y=${box.y}:format=rgb:alpha=straight:shortest=1:repeatlast=0,format=gbrap[${prefix}placed]`);
      // The layer joins the first lane of its track that is clear by its pre-roll, after transparent black for the gap.
      const trackLanes = lanes.get(track.id) ?? [];
      let lane = trackLanes.find(row => row.endFrame <= entry.prerollStartFrame);
      if (!lane) { lane = { endFrame: 0, layers: [] }; trackLanes.push(lane); lanes.set(track.id, trackLanes); }
      lane.layers.push(...premultipliedLayer(filters, prefix, entry, next, entry.prerollStartFrame - lane.endFrame)); lane.endFrame = entry.endFrame;
    } else {
      const start = entry.instance.inFrame * entry.source.fpsDenominator / entry.source.fpsNumerator - handle / fps;
      const end = entry.instance.outFrame * entry.source.fpsDenominator / entry.source.fpsNumerator;
      const ducked = track.duck ? `*${editDuckExpression(plan, track, `((n*${fps}/48000)+${entry.prerollStartFrame})`, entry.prerollStartFrame, entry.endFrame)}` : "";
      const gain = `${number(entry.instance.gain * track.gain)}*(${envelope(entry, next, `(n*${fps}/48000)`)})${ducked}`;
      // adelay adds real silent samples. Rebuild its zero-based sample clock
      // before amix; retained input timestamps otherwise move a placed clip.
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
    const trackLanes = lanes.get(track.id) ?? [];
    if (!trackLanes.length) continue;
    const layers = trackLanes.map((lane, index) => {
      const label = `lane${layerNumber}x${index}`;
      filters.push(`${lane.layers.map(layer => `[${layer}]`).join("")}concat=n=${lane.layers.length}:v=1:a=0,` +
        `tpad=stop_mode=add:stop=${plan.durationFrames - lane.endFrame}:color=black@0,trim=end_frame=${plan.durationFrames},` +
        `settb=1/${fps},setpts=N/(${fps}*TB),format=gbrap[${label}]`);
      return label;
    });
    let mix = layers[0];
    for (const layer of layers.slice(1)) {
      const label = `mix${layerNumber++}`;
      filters.push(`[${mix}][${layer}]blend=all_expr='A+B':shortest=1[${label}]`); mix = label;
    }
    const label = `base${++layerNumber}`;
    filters.push(`[${base}][${mix}]overlay=format=rgb:alpha=premultiplied:shortest=1:repeatlast=0[${label}]`); base = label;
  }
  /* Titles (P6) are burnt in last, over every picture track, from the script `editTitleScript` wrote for this sequence. */
  if (titles && !/^[A-Za-z0-9/._-]+$/.test(titles.script + (titles.fontsDir ?? ""))) throw new EditSequenceRefusalError("The title script needs a plain private path.");
  filters.push(`[${base}]format=yuv420p${titles ? `,ass=filename=${titles.script}${titles.fontsDir ? `:fontsdir=${titles.fontsDir}` : ""}` : ""}[outv]`);
  if (audio.length) filters.push(`${audio.map(label => `[${label}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest:dropout_transition=0,aformat=channel_layouts=stereo,atrim=duration=${number(plan.durationFrames / fps)}[outa]`);
  else filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${number(plan.durationFrames / fps)}[outa]`);
  return filters.join(";\n");
}

/** The takes and sounds a master reads, once each: every source an unmuted (or soloed) track plays. */
export function editSequenceRenderSources(sequence: EditSequence): ReadonlyMap<string, EditSource> {
  return new Map(activeTracks(planEditSequence(sequence)).flatMap(row => row.entries).map(entry => [entry.source.id, entry.source]));
}
/** The sources a playing picture track shows: the ones whose pixel size the graph's fit needs. */
function pictureSourceIds(plan: EditSequencePlan): ReadonlySet<string> {
  return new Set(activeTracks(plan).filter(row => row.track.kind === "video").flatMap(row => row.entries.map(entry => entry.source.id)));
}

/**
 * Run the master's ffmpeg with `-progress` on its stdout, passing each frame count it reports on; refused on a
 * non-zero exit, and stopped at its ceiling. Its stderr is kept only for the refusal's last lines.
 */
function runMasterFfmpeg(bin: string, args: readonly string[], timeoutMs: number, onFrames: (frames: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "", settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error(`The master's encode ran past its ${Math.round(timeoutMs / 60000)}-minute ceiling and was stopped.`)); }, timeoutMs);
    child.stdout.on("data", editFfmpegProgressReader(onFrames));
    child.stderr.on("data", (chunk: Buffer) => { stderr = `${stderr}${chunk.toString("utf8")}`.slice(-16000); });
    child.on("error", error => finish(new Error(`ffmpeg could not start: ${error.message}`)));
    child.on("close", (code, signal) => finish(code === 0 ? null
      : new Error(`The master's encode failed (${signal ?? `exit ${code}`})${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-3).join(" ")}` : "."}`)));
  });
}

/** Produce one new, unpublished master. The existing exporter owns the final
 * project/source CAS and publication; this function never changes a project.
 * `progress`, when given, hears each take checked and each frame ffmpeg writes (the export panel's "how far"). */
export async function renderEditSequence(sequence: EditSequence, slug: string, exportId: string, progress?: EditExportProgressCounter): Promise<ComfyRef> {
  const plan = planEditSequence(sequence);
  if (plan.durationFrames === 0) throw new EditSequenceRefusalError("Add footage or sound to the sequence before exporting.");
  if (plan.width % 2 || plan.height % 2) throw new EditSequenceRefusalError("The delivery canvas must have even dimensions for the existing H.264 encoder.");
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(exportId)) throw new EditSequenceRefusalError("A fresh reserved export identity is required.");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-sequence-export-"));
  try {
    const sources = editSequenceRenderSources(sequence), pictures = pictureSourceIds(plan);
    const indexes = new Map<string, number>(), sizes = new Map<string, EditPictureSize>(), inputs: string[] = [];
    for (const [id, source] of sources) {
      await verifyEditSequenceSource(source);
      progress?.checked();
      const exact = await readExactLocalArtifactBytes(source.ref, { sha256: source.sha256, byteLength: source.byteLength });
      const file = path.join(temporary, `source-${indexes.size}`);
      await fs.writeFile(file, exact.bytes, { flag: "wx", mode: 0o600 });
      /* The size of the very bytes the graph decodes, so each picture is fitted by the shared rule. */
      const size = pictures.has(id) ? await probeEditPictureSize(file) : null;
      if (size) sizes.set(id, size);
      indexes.set(id, indexes.size); inputs.push("-threads", "2", "-i", file);
    }
    const graph = path.join(temporary, "sequence.ffmpeg"), script = editTitleScript(sequence);
    let titles: { script: string; fontsDir?: string } | undefined;
    if (script) {
      titles = { script: path.join(temporary, "titles.ass") };
      await fs.writeFile(titles.script, script, { flag: "wx", mode: 0o600 });
      if (await fs.access(EDIT_TITLE_FONTS_DIR).then(() => true, () => false)) titles.fontsDir = EDIT_TITLE_FONTS_DIR;
    }
    await fs.writeFile(graph, editSequenceRenderFilter(plan, indexes, titles, undefined, sizes), { flag: "wx", mode: 0o600 });
    const subfolder = `export/${slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export"}/${exportId}`;
    const directory = path.join(OUTPUT_DIR, subfolder);
    await fs.mkdir(directory, { recursive: true });
    const ref: ComfyRef = { filename: "sequence.mp4", subfolder, type: "output" };
    const profile = currentEncodeProfile(), threads = enhanceThreads(), bin = await resolveFfmpeg();
    progress?.writing(plan.durationFrames);
    /* `-progress pipe:1` reports the frames written on stdout and `-nostats` keeps that count off stderr; neither changes a byte written. */
    await runMasterFfmpeg(bin, ["-nostdin", "-nostats", "-progress", "pipe:1", "-n", ...inputs, "-filter_complex_threads", String(threads), "-filter_complex_script", graph,
      "-map", "[outv]", "-map", "[outa]", ...stitchVideoEncodeArgs(profile, threads), "-c:a", "aac", "-b:a", "192k",
      "-r", String(plan.fps), "-frames:v", String(plan.durationFrames), "-t", number(plan.durationFrames / plan.fps), "-movflags", "+faststart", path.join(temporary, ref.filename)],
    stitchTimeoutMs(profile, plan.durationFrames), frames => progress?.wrote(frames));
    progress?.finishing();
    await fs.copyFile(path.join(temporary, ref.filename), path.join(directory, ref.filename), fsConstants.COPYFILE_EXCL);
    return ref;
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

/** The draft preview's encoder: quick, two threads, small. */
const DRAFT_ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-threads", "2", "-c:a", "aac", "-b:a", "128k"] as const;
/** A ceiling for one draft: three minutes, or four tenths of a second per output frame for a long cut. */
export const editDraftTimeoutMs = (frames: number) => Math.max(180_000, Math.ceil(frames * 400));

/**
 * THE DRAFT PREVIEW (P8, spec §4.8): the master's graph (`editSequenceRenderFilter`) over the SAME plan scaled to 960 px on
 * its long side (`editPreviewSequence`: only the canvas and the placements change, every frame number stays), with each
 * picture read from its frame-exact proxy where one was made and the exact take otherwise, the sound from the exact
 * bytes, and the titles plus a "Draft" slate burnt in by the same libass pass. ffmpeg runs niced on two threads and is
 * killed at its ceiling (`editMediaFfmpeg`). Writes `output` only; the project is never touched. `progress`, when given,
 * hears each frame ffmpeg writes.
 */
export async function renderEditSequenceDraft(sequence: EditSequence, output: string, options: { readonly proxies: ReadonlyMap<string, Uint8Array>; readonly slate: string;
  readonly progress?: EditExportProgressCounter }): Promise<{ width: number; height: number; frames: number; proxies: number }> {
  const { editMediaFfmpeg } = await import("./edit-media-server");
  const draft = editPreviewSequence(sequence), plan = planEditSequence(draft);
  if (plan.durationFrames === 0) throw new EditSequenceRefusalError("Add footage or sound to the sequence before previewing it.");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-sequence-draft-"));
  try {
    const used = activeTracks(plan).flatMap(row => row.entries.map(entry => ({ kind: row.track.kind, source: entry.source })));
    const sources = new Map(used.map(row => [row.source.id, row.source]));
    const sourceIndexes = new Map<string, number>(), pictureIndexes = new Map<string, number>(), sizes = new Map<string, EditPictureSize>(), inputs: string[] = [];
    let index = 0, proxies = 0;
    /* Each picture is fitted by the size of the input it is read from: its proxy where there is one, else its take. */
    const measure = async (id: string, file: string) => { const size = await probeEditPictureSize(file); if (size) sizes.set(id, size); };
    for (const [id, source] of sources) {
      const picture = used.some(row => row.source.id === id && row.kind === "video"), sound = used.some(row => row.source.id === id && row.kind === "audio");
      const proxy = picture ? options.proxies.get(source.sha256) : undefined;
      if (proxy) {
        const file = path.join(temporary, `proxy-${index}.mp4`);
        await fs.writeFile(file, proxy, { flag: "wx", mode: 0o600 });
        await measure(id, file);
        pictureIndexes.set(id, index++); inputs.push("-threads", "2", "-i", file); proxies++;
      }
      if (sound || !proxy) {
        await verifyEditSequenceSource(source);
        const exact = await readExactLocalArtifactBytes(source.ref, { sha256: source.sha256, byteLength: source.byteLength });
        const file = path.join(temporary, `source-${index}`);
        await fs.writeFile(file, exact.bytes, { flag: "wx", mode: 0o600 });
        if (picture && !proxy) await measure(id, file);
        sourceIndexes.set(id, index++); inputs.push("-threads", "2", "-i", file);
      }
    }
    const fontsDir = await fs.access(EDIT_TITLE_FONTS_DIR).then(() => EDIT_TITLE_FONTS_DIR, () => undefined);
    const titles = { script: path.join(temporary, "titles.ass"), ...(fontsDir ? { fontsDir } : {}) };
    await fs.writeFile(titles.script, editDraftSlate(editTitleScript(draft), draft, plan.durationFrames, options.slate), { flag: "wx", mode: 0o600 });
    const graph = path.join(temporary, "sequence.ffmpeg");
    await fs.writeFile(graph, editSequenceRenderFilter(plan, sourceIndexes, titles, pictureIndexes, sizes), { flag: "wx", mode: 0o600 });
    const encoded = path.join(temporary, "preview.mp4");
    options.progress?.writing(plan.durationFrames);
    await editMediaFfmpeg(["-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-n", ...inputs, "-filter_complex_threads", "2", "-filter_complex_script", graph,
      "-map", "[outv]", "-map", "[outa]", ...DRAFT_ENCODE, "-r", String(plan.fps), "-frames:v", String(plan.durationFrames), "-t", number(plan.durationFrames / plan.fps),
      "-movflags", "+faststart", encoded], { timeoutMs: editDraftTimeoutMs(plan.durationFrames), onStdout: editFfmpegProgressReader(frames => options.progress?.wrote(frames)) });
    options.progress?.finishing();
    await fs.copyFile(encoded, output, fsConstants.COPYFILE_EXCL);
    return { width: plan.width, height: plan.height, frames: plan.durationFrames, proxies };
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
