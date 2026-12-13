/**
 * THE CUT AS INTERCHANGE (P8, spec §1.1 and §4.8): OpenTimelineIO, FCPXML, FCP7 XML (for Premiere) and a CMX3600 EDL,
 * each written from the SAME plan the preview plays and the master renders, each carrying the scene and shot ids, and
 * each pointing at a media folder of the exact takes the cut plays (`media/S2-05_t3_<sha8>.mp4`).
 *
 * The model is already shaped like OTIO (spec §1.1): a stack of tracks of clips, gaps and transitions, every clip with
 * its scene, shot, take Run and SHA-256. The translation, the same in every format that can say it:
 *
 *  - A HOLD (`holdFrames`) is a second clip of the take's last frame: OTIO `FreezeFrame.1`, an FCPXML hold time map, an
 *    FCP7 still-frame clip item, an EDL event with `M2 … 000.0`.
 *  - A DISSOLVE (an instance's `overlapFrames`) is a cross dissolve that ENDS on the cut, using the incoming take's real
 *    frames before its In: OTIO `Transition.1` (in_offset = the frames, out_offset = 0), an FCPXML/FCP7 cross dissolve
 *    aligned to end on the cut, an EDL `D` event.
 *  - A RETIME (`retimeRepeat`) is OTIO `LinearTimeWarp.1`, an FCPXML time map, an FCP7 Time Remap speed, an EDL `M2`.
 *  - A TITLE is a title or generator item where the format has one (OTIO `GeneratorReference.1`, FCPXML Basic Title,
 *    FCP7 Text generator) and a marker in the EDL (`* LOC:`).
 *  - DUCKING is volume keyframes (FCPXML `adjust-volume`, FCP7 Audio Levels), from `editDuckSpans`.
 *
 * Everything a format cannot say is listed in `notes`, per format and per cut, so nothing is dropped silently. Each file
 * is read back by the readers here (an XML well-formedness parser, the OTIO schema shape, the EDL grammar) and must
 * reproduce the plan's frames exactly before it is written (`verifyEditInterchange`).
 *
 * Pure and client-safe: no file is read or written here.
 */
import { editActiveTrackIds, editDuckSpans, editTitleSpans, type EditPlanEntry, type EditSequence, type EditSequencePlan, type EditTitle, type EditTransform } from "./edit-sequence";
import { EDIT_TITLE_FONT, editTitleLayout } from "./edit-titles";

/* ─────────────────────────────── the media folder ─────────────────────────────── */

/** One file of the media folder: a take or a sound the cut plays, by its exact bytes. */
export interface EditInterchangeMedia {
  /** The cut's frozen source identities that play these bytes (one file per SHA-256). */
  readonly sourceIds: readonly string[];
  /** The file name in `media/`. */
  readonly file: string;
  readonly kind: "video" | "audio";
  readonly sha256: string;
  readonly byteLength: number;
  readonly frameCount: number;
  readonly fpsNumerator: number;
  readonly fpsDenominator: number;
  readonly hasAudio: boolean;
  /** The Run that made it (a take), or null for an upload or a sound. */
  readonly runId: string | null;
  readonly shotId: string | null;
  /** The plan's own shot id (`Shot.film.shotId`), when the shot was built from a Film plan. */
  readonly planShotId: string | null;
  /** The Director's scene (`film.directorSceneId`), else the story unit, else null. */
  readonly sceneId: string | null;
  readonly sceneNumber: number | null;
  readonly shotNumber: number | null;
  /** "t3": the take's place in its shot's stack, when the ledger knows it. */
  readonly take: string | null;
  readonly label: string;
  /** The lane a take came from, in words ("a bridge", "slow motion"), when it is not an ordinary take. */
  readonly lane: string | null;
}

const slug = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
/** `S2-05_t3_ab12cd34.mp4`: scene, shot, take and the first eight hex of the SHA-256; a sound is `<name>_<sha8>.<ext>`. */
export function editInterchangeMediaName(input: { readonly kind: "video" | "audio"; readonly sceneNumber: number | null; readonly shotNumber: number | null;
  readonly take: string | null; readonly sha256: string; readonly label: string; readonly extension: string }): string {
  const ext = /^[a-z0-9]{1,5}$/.test(input.extension.toLowerCase()) ? input.extension.toLowerCase() : input.kind === "video" ? "mp4" : "wav";
  const sha8 = input.sha256.slice(0, 8);
  if (input.kind === "video" && input.shotNumber !== null) {
    return `${input.sceneNumber !== null ? `S${input.sceneNumber}-` : ""}${String(input.shotNumber).padStart(2, "0")}${input.take ? `_${input.take}` : ""}_${sha8}.${ext}`;
  }
  return `${slug(input.label) || input.kind}_${sha8}.${ext}`;
}

/** What the manifest says of each file. The interchange files point at `media/<file>`. */
export interface EditInterchangeManifest {
  readonly version: 1;
  readonly sequence: { readonly id: string; readonly name: string; readonly fps: number; readonly width: number; readonly height: number; readonly durationFrames: number; readonly sha256: string; readonly entryId: string };
  readonly files: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number; readonly runId: string | null; readonly shotId: string | null;
    readonly planShotId: string | null; readonly sceneId: string | null; readonly take: string | null; readonly label: string; readonly lane: string | null }[];
  readonly formats: readonly { readonly path: string; readonly format: EditInterchangeFormat; readonly sha256: string }[];
  readonly notes: Readonly<Record<EditInterchangeFormat, readonly string[]>>;
}

/* ─────────────────────────────── the timeline every format writes ─────────────────────────────── */

export type EditInterchangeFormat = "otio" | "fcpxml" | "fcp7" | "edl";
export const EDIT_INTERCHANGE_FILES: Readonly<Record<EditInterchangeFormat, string>> = { otio: "cut.otio", fcpxml: "cut.fcpxml", fcp7: "cut-premiere.xml", edl: "cut.edl" };

/** A stretch of one track that plays one file linearly (or frozen). Record frames are output frames, end exclusive. */
interface Piece {
  readonly instanceId: string;
  readonly media: EditInterchangeMedia;
  readonly recordIn: number;
  readonly recordOut: number;
  /** Native frame (sample, for a sound) at recordIn. */
  readonly sourceIn: number;
  /** The instance's native Out (exclusive); for a hold, sourceIn + 1. */
  readonly sourceOut: number;
  readonly freeze: boolean;
  readonly repeat: number;
  readonly gain: number;
  readonly opacity: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  /** A dissolve ending on this piece's first frame (body pieces only). */
  readonly overlapIn: number;
  readonly transform: EditTransform | null;
}
interface Lane {
  readonly id: string;
  /** "V1", "V2", "A1" …: the track's place among its kind, by order. */
  readonly name: string;
  readonly kind: "video" | "audio";
  readonly label: string;
  readonly enabled: boolean;
  readonly gain: number;
  readonly pieces: readonly Piece[];
  /** Volume keyframes over the whole track (output frame, linear gain), from its duck. */
  readonly keyframes: readonly (readonly [number, number])[];
  readonly duck: { readonly by: readonly string[]; readonly gain: number; readonly rampFrames: number } | null;
  readonly locked: boolean;
  readonly solo: boolean;
  readonly muted: boolean;
}
interface TitleRow { readonly title: EditTitle; readonly recordIn: number; readonly recordOut: number; readonly enabled: boolean; readonly lane: number }
interface Timeline {
  readonly name: string;
  readonly sequenceId: string;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationFrames: number;
  readonly video: readonly Lane[];
  readonly audio: readonly Lane[];
  readonly titles: readonly TitleRow[];
  readonly media: readonly EditInterchangeMedia[];
}

export interface EditInterchangeInput {
  readonly sequence: EditSequence;
  readonly plan: EditSequencePlan;
  readonly media: readonly EditInterchangeMedia[];
}

function piecesOf(entry: EditPlanEntry, media: EditInterchangeMedia): Piece[] {
  const instance = entry.instance, bodyEnd = entry.startFrame + entry.retainedFrames;
  const base = { instanceId: instance.id, media, gain: instance.gain, opacity: instance.opacity, transform: instance.transform ?? null };
  const pieces: Piece[] = [{ ...base, recordIn: entry.startFrame, recordOut: bodyEnd, sourceIn: instance.inFrame, sourceOut: instance.outFrame, freeze: false,
    repeat: instance.retimeRepeat ?? 1, fadeIn: instance.fadeInFrames, fadeOut: instance.holdFrames ? 0 : instance.fadeOutFrames, overlapIn: instance.overlapFrames ?? 0 }];
  if (instance.holdFrames > 0) pieces.push({ ...base, recordIn: bodyEnd, recordOut: entry.endFrame, sourceIn: instance.outFrame - 1, sourceOut: instance.outFrame, freeze: true,
    repeat: 1, fadeIn: 0, fadeOut: instance.fadeOutFrames, overlapIn: 0 });
  return pieces;
}

function timelineOf(input: EditInterchangeInput): Timeline {
  const { sequence, plan } = input, active = editActiveTrackIds(sequence.tracks);
  const bySource = new Map<string, EditInterchangeMedia>();
  for (const file of input.media) for (const id of file.sourceIds) bySource.set(id, file);
  const lanes = (kind: "video" | "audio") => plan.tracks.filter(row => row.track.kind === kind).map((row, index): Lane => {
    const pieces = row.entries.flatMap(entry => {
      const media = bySource.get(entry.source.id);
      if (!media) throw new Error(`The media folder has no file for ${entry.source.label}.`);
      return piecesOf(entry, media);
    });
    const keyframes: (readonly [number, number])[] = [];
    if (row.track.duck) {
      const { gain, rampFrames } = row.track.duck;
      for (const span of editDuckSpans(plan, row.track)) {
        keyframes.push([Math.max(0, span.startFrame - rampFrames), 1], [span.startFrame, gain], [span.endFrame, gain], [span.endFrame + rampFrames, 1]);
      }
    }
    return { id: row.track.id, name: `${kind === "video" ? "V" : "A"}${index + 1}`, kind, label: row.track.label, enabled: active.has(row.track.id), gain: row.track.gain,
      pieces, keyframes, duck: row.track.duck ?? null, locked: row.track.locked, solo: row.track.solo, muted: row.track.muted };
  });
  /* Titles that play at once go on separate title lanes (a track holds one item at a time). */
  const ends: number[] = [];
  const titles = editTitleSpans(sequence).slice().sort((a, b) => a.startFrame - b.startFrame).map(span => {
    let lane = ends.findIndex(end => end <= span.startFrame);
    if (lane < 0) { lane = ends.length; ends.push(0); }
    ends[lane] = span.endFrame;
    return { title: span.title, recordIn: span.startFrame, recordOut: span.endFrame, enabled: active.has(span.title.trackId), lane };
  });
  return { name: sequence.name, sequenceId: sequence.id, fps: sequence.fps, width: sequence.width, height: sequence.height, durationFrames: plan.durationFrames,
    video: lanes("video"), audio: lanes("audio"), titles, media: input.media };
}

/* ─────────────────────────────── numbers ─────────────────────────────── */

const gcd = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
/** FCPXML rational seconds: "0s", "5s", "1001/24000s". */
function seconds(numerator: number, denominator: number): string {
  const g = gcd(numerator, denominator), n = numerator / g, d = denominator / g;
  return d === 1 ? `${n}s` : `${n}/${d}s`;
}
function parseSeconds(value: string | undefined): { n: number; d: number } | null {
  const match = /^(-?\d+)(?:\/(\d+))?s$/.exec(value ?? "");
  return match ? { n: Number(match[1]), d: match[2] ? Number(match[2]) : 1 } : null;
}
/** Exact frames at `perSecond` from rational seconds, or NaN when they are not whole. */
function framesOf(value: { n: number; d: number } | null, perSecondNum: number, perSecondDen = 1): number {
  if (!value) return NaN;
  const num = value.n * perSecondNum, den = value.d * perSecondDen;
  return num % den === 0 ? num / den : NaN;
}
/** A sound piece the cut plays at no level: its own gain or its track's is 0, or its track is muted or soloed out. Owner
 * decision A (2026-11-23) makes unreviewed generated sound gain 0 in every new cut, so an exchange file must not play it:
 * OTIO writes it disabled, and the EDL, which has no levels, leaves it out. */
const silentSound = (lane: Lane, piece: Lane["pieces"][number]) => lane.kind === "audio" && (!lane.enabled || piece.gain * lane.gain <= 0);
const db = (gain: number) => gain <= 0 ? -96 : Math.max(-96, Math.round(20 * Math.log10(gain) * 100) / 100);
const ungain = (decibels: number) => decibels <= -96 ? 0 : 10 ** (decibels / 20);
/** HH:MM:SS:FF at an integer rate, non-drop. */
function timecode(frames: number, rate: number): string {
  const f = frames % rate, s = Math.floor(frames / rate), pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(f)}`;
}
function parseTimecode(value: string, rate: number): number {
  const match = /^(\d\d):(\d\d):(\d\d)[:;](\d\d)$/.exec(value);
  if (!match) return NaN;
  return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * rate + Number(match[4]);
}
const xml = (value: string | number) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const baseName = (file: string) => file.replace(/\.[^.]+$/, "");
/** A media file's rate as a number (24, 23.976…, 48000). */
const rateOf = (media: Pick<EditInterchangeMedia, "fpsNumerator" | "fpsDenominator">) => media.fpsNumerator / media.fpsDenominator;
/** The native frame a piece shows at a record frame, by the plan's own rule (`timelineEditSample`). */
function nativeAt(piece: Pick<Piece, "sourceIn" | "sourceOut" | "freeze" | "repeat" | "recordIn" | "media">, frame: number, fps: number): number {
  if (piece.freeze) return piece.sourceIn;
  const offset = Number(BigInt(frame - piece.recordIn) * BigInt(piece.media.fpsNumerator) / (BigInt(fps) * BigInt(piece.media.fpsDenominator * piece.repeat)));
  return Math.min(piece.sourceOut - 1, piece.sourceIn + offset);
}
/** A placement that covers the canvas and is centred: what FCPXML's "fill" conform reproduces. */
function centredCover(box: EditTransform | null, width: number, height: number): boolean {
  if (!box) return false;
  return box.x <= 0 && box.y <= 0 && box.x + box.width >= width && box.y + box.height >= height
    && Math.abs(box.x * 2 + box.width - width) <= 1 && Math.abs(box.y * 2 + box.height - height) <= 1;
}
const identities = (media: EditInterchangeMedia) => ({ sceneId: media.sceneId, sceneNumber: media.sceneNumber, shotId: media.shotId, planShotId: media.planShotId,
  takeRunId: media.runId, sha256: media.sha256, take: media.take, lane: media.lane });

/* ─────────────────────────────── OpenTimelineIO ─────────────────────────────── */

const rt = (value: number, rate: number) => ({ OTIO_SCHEMA: "RationalTime.1", rate, value });
const tr = (start: ReturnType<typeof rt>, duration: ReturnType<typeof rt>) => ({ OTIO_SCHEMA: "TimeRange.1", duration, start_time: start });

function otioTrack(name: string, kind: "Video" | "Audio", enabled: boolean, children: unknown[], metadata: Record<string, unknown>) {
  return { OTIO_SCHEMA: "Track.1", name, kind, enabled, source_range: null, effects: [], markers: [], children, metadata };
}
const otioGap = (frames: number, fps: number) => ({ OTIO_SCHEMA: "Gap.1", name: "", enabled: true, source_range: tr(rt(0, fps), rt(frames, fps)), effects: [], markers: [], metadata: {} });

export function editOtio(input: EditInterchangeInput): string {
  const timeline = timelineOf(input), fps = timeline.fps;
  const lane = (row: Lane) => {
    const children: unknown[] = [];
    let cursor = 0;
    for (const piece of row.pieces) {
      if (piece.recordIn > cursor) children.push(otioGap(piece.recordIn - cursor, fps));
      if (piece.overlapIn > 0) children.push({ OTIO_SCHEMA: "Transition.1", name: row.kind === "video" ? "Cross Dissolve" : "Cross Fade", transition_type: "SMPTE_Dissolve",
        in_offset: rt(piece.overlapIn, fps), out_offset: rt(0, fps), metadata: { zerobandwidth: { alignment: "ends on the cut", incomingHandleFrames: piece.overlapIn } } });
      const media = piece.media, rate = rateOf(media);
      children.push({ OTIO_SCHEMA: "Clip.2", name: `${baseName(media.file)}${piece.freeze ? " (hold)" : ""}`, enabled: !silentSound(row, piece),
        source_range: tr(rt(piece.sourceIn, rate), rt(piece.recordOut - piece.recordIn, fps)),
        effects: piece.freeze ? [{ OTIO_SCHEMA: "FreezeFrame.1", name: "Hold", effect_name: "FreezeFrame", time_scalar: 0, metadata: {} }]
          : piece.repeat > 1 ? [{ OTIO_SCHEMA: "LinearTimeWarp.1", name: "Retime", effect_name: "LinearTimeWarp", time_scalar: 1 / piece.repeat, metadata: { zerobandwidth: { repeat: piece.repeat } } }] : [],
        markers: [],
        media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: "ExternalReference.1", name: media.file, target_url: `media/${media.file}`,
          available_range: tr(rt(0, rate), rt(media.frameCount, rate)), available_image_bounds: null,
          metadata: { zerobandwidth: { sha256: media.sha256, byteLength: media.byteLength, rate: [media.fpsNumerator, media.fpsDenominator] } } } },
        active_media_reference_key: "DEFAULT_MEDIA",
        metadata: { zerobandwidth: { ...identities(media), instanceId: piece.instanceId, hold: piece.freeze, nativeIn: piece.sourceIn, nativeOut: piece.sourceOut,
          gain: piece.gain, opacity: piece.opacity, fadeInFrames: piece.fadeIn, fadeOutFrames: piece.fadeOut, transform: piece.transform } } });
      cursor = piece.recordOut;
    }
    return otioTrack(`${row.name} · ${row.label}`, row.kind === "video" ? "Video" : "Audio", row.enabled, children,
      { zerobandwidth: { trackId: row.id, lane: row.name, label: row.label, muted: row.muted, solo: row.solo, locked: row.locked, gain: row.gain, duck: row.duck, volumeKeyframes: row.keyframes } });
  };
  const titleLanes = [...new Set(timeline.titles.map(row => row.lane))].sort((a, b) => a - b).map(index => {
    const children: unknown[] = [];
    let cursor = 0;
    for (const row of timeline.titles.filter(title => title.lane === index)) {
      if (row.recordIn > cursor) children.push(otioGap(row.recordIn - cursor, fps));
      const title = row.title;
      children.push({ OTIO_SCHEMA: "Clip.2", name: title.text.split("\n")[0].slice(0, 80), enabled: row.enabled,
        source_range: tr(rt(0, fps), rt(row.recordOut - row.recordIn, fps)), effects: [], markers: [],
        media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: "GeneratorReference.1", name: title.kind, generator_kind: "zerobandwidth.title", available_range: null, available_image_bounds: null,
          parameters: { text: title.text, kind: title.kind, color: title.color, background: title.background ?? null, fadeFrames: title.fadeFrames ?? 0 }, metadata: {} } },
        active_media_reference_key: "DEFAULT_MEDIA",
        metadata: { zerobandwidth: { titleId: title.id, kind: title.kind, text: title.text, trackId: title.trackId, anchor: title.anchor ?? null, line: title.line ?? null } } });
      cursor = row.recordOut;
    }
    return otioTrack(`Titles ${index + 1}`, "Video", true, children, { zerobandwidth: { titles: true } });
  });
  const document = { OTIO_SCHEMA: "Timeline.1", name: timeline.name, global_start_time: rt(0, fps),
    metadata: { zerobandwidth: { version: 1, sequenceId: timeline.sequenceId, fps, width: timeline.width, height: timeline.height, durationFrames: timeline.durationFrames } },
    tracks: { OTIO_SCHEMA: "Stack.1", name: "tracks", enabled: true, source_range: null, effects: [], markers: [], metadata: {},
      children: [...timeline.video.map(lane), ...titleLanes, ...timeline.audio.map(lane)] } };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/* The OTIO schemas this writer uses, and the fields each must carry with their JSON types. */
const OTIO_FIELDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "Timeline.1": { name: "string", global_start_time: "object|null", tracks: "object", metadata: "object" },
  "Stack.1": { name: "string", children: "array", source_range: "object|null", effects: "array", markers: "array", enabled: "boolean", metadata: "object" },
  "Track.1": { name: "string", kind: "string", children: "array", source_range: "object|null", effects: "array", markers: "array", enabled: "boolean", metadata: "object" },
  "Clip.2": { name: "string", source_range: "object", media_references: "object", active_media_reference_key: "string", effects: "array", markers: "array", enabled: "boolean", metadata: "object" },
  "Gap.1": { name: "string", source_range: "object", effects: "array", markers: "array", enabled: "boolean", metadata: "object" },
  "Transition.1": { name: "string", transition_type: "string", in_offset: "object", out_offset: "object", metadata: "object" },
  "ExternalReference.1": { name: "string", target_url: "string", available_range: "object|null", metadata: "object" },
  "GeneratorReference.1": { name: "string", generator_kind: "string", parameters: "object", available_range: "object|null", metadata: "object" },
  "RationalTime.1": { value: "number", rate: "number" },
  "TimeRange.1": { start_time: "object", duration: "object" },
  "FreezeFrame.1": { name: "string", effect_name: "string", time_scalar: "number", metadata: "object" },
  "LinearTimeWarp.1": { name: "string", effect_name: "string", time_scalar: "number", metadata: "object" },
};
/** The OTIO JSON schema shape: every object that names a schema is one this writer knows, with each field of its type. */
export function checkOtioShape(value: unknown, at = "$"): string[] {
  const problems: string[] = [];
  const kind = (v: unknown) => v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
  const visit = (node: unknown, where: string) => {
    if (Array.isArray(node)) { node.forEach((child, i) => visit(child, `${where}[${i}]`)); return; }
    if (!node || typeof node !== "object") return;
    const row = node as Record<string, unknown>;
    if (Object.hasOwn(row, "OTIO_SCHEMA")) {
      const fields = OTIO_FIELDS[String(row.OTIO_SCHEMA)];
      if (!fields) problems.push(`${where}: unknown schema ${String(row.OTIO_SCHEMA)}`);
      else for (const [field, type] of Object.entries(fields)) if (!type.split("|").includes(kind(row[field]))) problems.push(`${where}.${field}: expected ${type}, found ${kind(row[field])}`);
      if (row.OTIO_SCHEMA === "RationalTime.1" && !((row.rate as number) > 0 && Number.isFinite(row.value as number))) problems.push(`${where}: a rational time needs a positive rate`);
      if (row.OTIO_SCHEMA === "Track.1" && row.kind !== "Video" && row.kind !== "Audio") problems.push(`${where}.kind: Video or Audio`);
      if (row.OTIO_SCHEMA === "Clip.2") {
        const refs = row.media_references as Record<string, unknown> | null;
        if (!refs || typeof refs !== "object" || !Object.hasOwn(refs, row.active_media_reference_key as string)) problems.push(`${where}: the active media reference is missing`);
      }
    }
    for (const [key, child] of Object.entries(row)) if (key !== "metadata" && key !== "parameters") visit(child, `${where}.${key}`);
  };
  visit(value, at);
  return problems;
}

/* ─────────────────────────────── FCPXML 1.10 ─────────────────────────────── */

const CROSS_DISSOLVE_UID = "FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265";
const BASIC_TITLE_UID = ".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti";
/** Where a storyline clip's connected items go; a control character no title or name can hold. */
const ANCHORED = "\u0001anchored\u0001";
const md = (key: string, value: string | number | null) => value === null ? "" : `<md key="com.zerobandwidth.${key}" value="${xml(value)}"/>`;

export function editFcpxml(input: EditInterchangeInput): string {
  const timeline = timelineOf(input), fps = timeline.fps, frames = (n: number) => seconds(n, fps);
  const assets = new Map(timeline.media.map((media, index) => [media.file, `a${index + 1}`]));
  const native = (media: EditInterchangeMedia, n: number) => seconds(n * media.fpsDenominator, media.fpsNumerator);
  const spine = timeline.video[0];
  /* The primary storyline covers the whole cut: V1's pieces, gaps between them and a gap to the end. */
  type Item = { readonly offset: number; readonly duration: number; readonly piece: Piece | null; readonly lane?: Lane; readonly anchored: string[] };
  const items: Item[] = [];
  let cursor = 0;
  for (const piece of spine?.pieces ?? []) {
    if (piece.recordIn > cursor) items.push({ offset: cursor, duration: piece.recordIn - cursor, piece: null, anchored: [] });
    items.push({ offset: piece.recordIn, duration: piece.recordOut - piece.recordIn, piece, lane: spine, anchored: [] });
    cursor = piece.recordOut;
  }
  if (timeline.durationFrames > cursor) items.push({ offset: cursor, duration: timeline.durationFrames - cursor, piece: null, anchored: [] });
  /** Where an item's local clock is at a record frame (its `start` plus the distance in). */
  const localStart = (item: Item) => item.piece ? (item.piece.freeze ? { n: 0, d: 1 } : { n: item.piece.sourceIn * item.piece.media.fpsDenominator * item.piece.repeat, d: item.piece.media.fpsNumerator }) : { n: 0, d: 1 };
  const localAt = (item: Item, frame: number) => { const s = localStart(item); return seconds(s.n * fps + (frame - item.offset) * s.d, s.d * fps); };
  const parentOf = (frame: number) => items.find(item => frame >= item.offset && frame < item.offset + item.duration) ?? items.at(-1)!;
  const volume = (piece: Piece, lane: Lane, at: (frame: number) => string) => {
    const level = piece.gain * lane.gain, keys = lane.keyframes.filter(([frame]) => frame >= piece.recordIn && frame <= piece.recordOut);
    if (lane.kind !== "audio") return "";
    if (!keys.length) return `<adjust-volume amount="${db(level)}dB"/>`;
    return `<adjust-volume amount="${db(level)}dB"><param name="amount"><keyframeAnimation>${keys.map(([frame, gain]) => `<keyframe time="${at(frame)}" value="${db(level * gain)}dB"/>`).join("")}</keyframeAnimation></param></adjust-volume>`;
  };
  const clip = (piece: Piece, lane: Lane, offset: string, laneNumber: number | null) => {
    const media = piece.media, ref = assets.get(media.file)!, duration = frames(piece.recordOut - piece.recordIn);
    const start = piece.freeze ? "0s" : seconds(piece.sourceIn * media.fpsDenominator * piece.repeat, media.fpsNumerator);
    const map = piece.freeze ? `<timeMap><timept time="0s" value="${native(media, piece.sourceIn)}" interp="linear"/><timept time="${duration}" value="${native(media, piece.sourceIn)}" interp="linear"/></timeMap>`
      : piece.repeat > 1 ? `<timeMap><timept time="0s" value="0s" interp="linear"/><timept time="${seconds(media.frameCount * media.fpsDenominator * piece.repeat, media.fpsNumerator)}" value="${native(media, media.frameCount)}" interp="linear"/></timeMap>` : "";
    const local = (frame: number) => { const s = piece.freeze ? { n: 0, d: 1 } : { n: piece.sourceIn * media.fpsDenominator * piece.repeat, d: media.fpsNumerator }; return seconds(s.n * fps + (frame - piece.recordIn) * s.d, s.d * fps); };
    const conform = lane.kind === "video" && centredCover(piece.transform, timeline.width, timeline.height) ? `<adjust-conform type="fill"/>` : "";
    return `<asset-clip ref="${ref}"${laneNumber !== null ? ` lane="${laneNumber}"` : ""} offset="${offset}" name="${xml(baseName(media.file))}${piece.freeze ? " (hold)" : ""}" start="${start}" duration="${duration}" srcEnable="${lane.kind}"${lane.enabled ? "" : ` enabled="0"`} tcFormat="NDF">`
      + `${map}${conform}${volume(piece, lane, local)}${ANCHORED}<metadata>${md("trackId", lane.id)}${md("instanceId", piece.instanceId)}${md("sceneId", media.sceneId)}${md("shotId", media.shotId)}${md("planShotId", media.planShotId)}`
      + `${md("takeRunId", media.runId)}${md("sha256", media.sha256)}${md("take", media.take)}${md("hold", piece.freeze ? "1" : null)}${md("repeat", piece.repeat > 1 ? piece.repeat : null)}</metadata></asset-clip>`;
  };
  /* Everything not on V1 is connected to the primary storyline item it starts in, in that item's local time. */
  const connect = (frame: number, markup: (offset: string) => string) => { const parent = parentOf(frame); parent.anchored.push(markup(localAt(parent, frame))); };
  timeline.video.slice(1).forEach((lane, index) => { for (const piece of lane.pieces) connect(piece.recordIn, offset => clip(piece, lane, offset, index + 1)); });
  const titleBase = timeline.video.length;
  timeline.titles.forEach((row, index) => {
    const layout = editTitleLayout(row.title.kind, timeline.width, timeline.height), colour = (hex: string) => [1, 3, 5].map(at => (parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(4)).join(" ");
    connect(row.recordIn, offset => `<title ref="eTitle" lane="${titleBase + row.lane}" offset="${offset}" name="${xml(row.title.text.split("\n")[0].slice(0, 80))}" start="0s" duration="${frames(row.recordOut - row.recordIn)}"${row.enabled ? "" : ` enabled="0"`}>`
      + `<text><text-style ref="ts${index + 1}">${xml(row.title.text)}</text-style></text>`
      + `<text-style-def id="ts${index + 1}"><text-style font="${EDIT_TITLE_FONT}" fontSize="${layout.fontSize}" fontFace="${layout.style.bold ? "Bold" : "Regular"}" fontColor="${colour(row.title.color)} 1" alignment="${layout.style.align}"/></text-style-def>`
      + `<metadata>${md("titleId", row.title.id)}${md("kind", row.title.kind)}${md("trackId", row.title.trackId)}</metadata></title>`);
  });
  timeline.audio.forEach((lane, index) => { for (const piece of lane.pieces) connect(piece.recordIn, offset => clip(piece, lane, offset, -(index + 1))); });
  const spineMarkup = items.map(item => {
    const inner = item.anchored.join("");
    if (!item.piece) return `<gap name="Gap" offset="${frames(item.offset)}" start="0s" duration="${frames(item.duration)}">${inner}</gap>`;
    const transition = item.piece.overlapIn > 0 ? `<transition name="Cross Dissolve" offset="${frames(item.offset - item.piece.overlapIn)}" duration="${frames(item.piece.overlapIn)}"><filter-video ref="eDissolve" name="Cross Dissolve"/></transition>` : "";
    return transition + clip(item.piece, item.lane!, frames(item.offset), null).replace(ANCHORED, () => inner);
  }).join("\n").replaceAll(ANCHORED, "");
  const resources = [
    `<format id="r1" name="FFVideoFormat${timeline.height}p${fps}" frameDuration="${seconds(1, fps)}" width="${timeline.width}" height="${timeline.height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    ...timeline.media.map(media => `<asset id="${assets.get(media.file)}" name="${xml(baseName(media.file))}" uid="${media.sha256}" start="0s" duration="${native(media, media.frameCount)}" hasVideo="${media.kind === "video" ? 1 : 0}"`
      + `${media.kind === "video" ? ` videoSources="1"` : ""} hasAudio="${media.hasAudio ? 1 : 0}"${media.hasAudio ? ` audioSources="1" audioChannels="2"` : ""}${media.kind === "audio" ? ` audioRate="${media.fpsNumerator}"` : ""}>`
      + `<media-rep kind="original-media" src="media/${xml(media.file)}"/><metadata>${md("sha256", media.sha256)}${md("rate", `${media.fpsNumerator}/${media.fpsDenominator}`)}${md("frameCount", media.frameCount)}${md("takeRunId", media.runId)}</metadata></asset>`),
    `<effect id="eDissolve" name="Cross Dissolve" uid="${CROSS_DISSOLVE_UID}"/>`,
    `<effect id="eTitle" name="Basic Title" uid="${BASIC_TITLE_UID}"/>`,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">\n<resources>\n${resources.join("\n")}\n</resources>\n`
    + `<library>\n<event name="ZeroBandwidth">\n<project name="${xml(timeline.name)}">\n`
    + `<sequence format="r1" duration="${frames(timeline.durationFrames)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">\n<spine>\n${spineMarkup}\n</spine>\n</sequence>\n</project>\n</event>\n</library>\n</fcpxml>\n`;
}

/* ─────────────────────────────── FCP7 XML (xmeml 5), for Premiere ─────────────────────────────── */

const rateXml = (timebase: number, ntsc: boolean) => `<rate><timebase>${timebase}</timebase><ntsc>${ntsc ? "TRUE" : "FALSE"}</ntsc></rate>`;
/** FCP7 counts a file in its own frames; NTSC rates are the 1001 ones. */
const xmemlRate = (media: EditInterchangeMedia) => ({ timebase: media.kind === "audio" ? 0 : Math.round(rateOf(media)), ntsc: media.fpsDenominator === 1001 });

export function editFcp7Xml(input: EditInterchangeInput): string {
  const timeline = timelineOf(input), fps = timeline.fps, seqRate = rateXml(fps, false);
  const written = new Set<string>(), fileIds = new Map(timeline.media.map((media, index) => [media.file, `file-${index + 1}`]));
  let clipNumber = 0;
  const file = (media: EditInterchangeMedia) => {
    const id = fileIds.get(media.file)!;
    if (written.has(id)) return `<file id="${id}"/>`;
    written.add(id);
    const rate = xmemlRate(media), count = media.kind === "audio" ? Math.round(media.frameCount * fps / media.fpsNumerator) : media.frameCount;
    return `<file id="${id}"><name>${xml(media.file)}</name><pathurl>media/${xml(media.file)}</pathurl>${media.kind === "audio" ? seqRate : rateXml(rate.timebase, rate.ntsc)}<duration>${count}</duration>`
      + `<media>${media.kind === "video" ? `<video><samplecharacteristics>${rateXml(rate.timebase, rate.ntsc)}</samplecharacteristics></video>` : ""}${media.hasAudio ? `<audio><channelcount>2</channelcount></audio>` : ""}</media></file>`;
  };
  /** In and Out in the clip's own frames: a picture's native frames; a sound's in the sequence's frames (FCP7 has no samples). */
  const clipFrames = (media: EditInterchangeMedia, native: number) => media.kind === "audio" ? Math.round(native * fps / media.fpsNumerator) : native;
  const clipitem = (piece: Piece, lane: Lane) => {
    const media = piece.media, rate = media.kind === "audio" ? { timebase: fps, ntsc: false } : xmemlRate(media), number = ++clipNumber;
    const sourceIn = clipFrames(media, piece.sourceIn);
    const sourceOut = piece.freeze ? sourceIn + 1 : clipFrames(media, Math.min(piece.sourceOut, nativeAt(piece, piece.recordOut - 1, fps) + 1));
    const total = media.kind === "audio" ? Math.round(media.frameCount * fps / media.fpsNumerator) : media.frameCount;
    const level = piece.gain * lane.gain, keys = lane.keyframes.filter(([frame]) => frame >= piece.recordIn && frame <= piece.recordOut);
    const levels = lane.kind === "audio" ? `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype>`
      + `<parameter><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${level.toFixed(6)}</value>`
      + `${keys.map(([frame, gain]) => `<keyframe><when>${sourceIn + frame - piece.recordIn}</when><value>${(level * gain).toFixed(6)}</value></keyframe>`).join("")}</parameter></effect></filter>` : "";
    const speed = !piece.freeze && piece.repeat > 1 ? `<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>`
      + `<parameter><parameterid>variablespeed</parameterid><name>variablespeed</name><value>0</value></parameter><parameter><parameterid>speed</parameterid><name>speed</name><value>${(100 / piece.repeat).toFixed(4)}</value></parameter>`
      + `<parameter><parameterid>reverse</parameterid><name>reverse</name><value>FALSE</value></parameter><parameter><parameterid>frameblending</parameterid><name>frameblending</name><value>FALSE</value></parameter></effect></filter>` : "";
    return `<clipitem id="clipitem-${number}"><name>${xml(baseName(media.file))}${piece.freeze ? " (hold)" : ""}</name><enabled>${lane.enabled ? "TRUE" : "FALSE"}</enabled><duration>${total}</duration>`
      + `${rateXml(rate.timebase, rate.ntsc)}<start>${piece.recordIn}</start><end>${piece.recordOut}</end><in>${sourceIn}</in><out>${sourceOut}</out>${piece.freeze ? "<stillframe>TRUE</stillframe>" : ""}`
      + file(media) + (lane.kind === "audio" ? `<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>` : "")
      + `<logginginfo><scene>${xml(media.sceneId ?? "")}</scene><shottake>${xml([media.shotId, media.take].filter(Boolean).join(" · "))}</shottake><lognote>${xml(`run ${media.runId ?? "none"} · sha256 ${media.sha256}`)}</lognote></logginginfo>`
      + `<comments><mastercomment1>${xml(media.sceneId ?? "")}</mastercomment1><mastercomment2>${xml(media.shotId ?? "")}</mastercomment2><mastercomment3>${xml(media.runId ?? "")}</mastercomment3><mastercomment4>${xml(media.sha256)}</mastercomment4></comments>`
      + `${speed}${levels}</clipitem>`;
  };
  const transition = (piece: Piece, lane: Lane) => `<transitionitem><start>${piece.recordIn - piece.overlapIn}</start><end>${piece.recordIn}</end><alignment>end</alignment>${seqRate}`
    + (lane.kind === "video" ? `<effect><name>Cross Dissolve</name><effectid>Cross Dissolve</effectid><effectcategory>Dissolve</effectcategory><effecttype>transition</effecttype><mediatype>video</mediatype><wipecode>0</wipecode><wipeaccuracy>100</wipeaccuracy><startratio>0</startratio><endratio>1</endratio><reverse>FALSE</reverse></effect>`
      : `<effect><name>Cross Fade (+3dB)</name><effectid>KGAudioTransCrossFade3dB</effectid><effecttype>transition</effecttype><mediatype>audio</mediatype></effect>`) + `</transitionitem>`;
  const track = (lane: Lane) => `<track>${lane.pieces.map(piece => (piece.overlapIn > 0 ? transition(piece, lane) : "") + clipitem(piece, lane)).join("")}<enabled>${lane.enabled ? "TRUE" : "FALSE"}</enabled><locked>${lane.locked ? "TRUE" : "FALSE"}</locked></track>`;
  const titleTracks = [...new Set(timeline.titles.map(row => row.lane))].sort((a, b) => a - b).map(index => `<track>${timeline.titles.filter(row => row.lane === index).map(row => {
    const layout = editTitleLayout(row.title.kind, timeline.width, timeline.height), duration = row.recordOut - row.recordIn, hex = row.title.color;
    const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16);
    return `<generatoritem id="title-${xml(row.title.id)}"><name>${xml(row.title.text.split("\n")[0].slice(0, 80))}</name><enabled>${row.enabled ? "TRUE" : "FALSE"}</enabled><duration>${duration}</duration>${seqRate}`
      + `<start>${row.recordIn}</start><end>${row.recordOut}</end><in>0</in><out>${duration}</out>`
      + `<effect><name>Text</name><effectid>Text</effectid><effectcategory>Text</effectcategory><effecttype>generator</effecttype><mediatype>video</mediatype>`
      + `<parameter><parameterid>str</parameterid><name>Text</name><value>${xml(row.title.text)}</value></parameter>`
      + `<parameter><parameterid>fontname</parameterid><name>Font</name><value>${EDIT_TITLE_FONT}</value></parameter>`
      + `<parameter><parameterid>fontsize</parameterid><name>Size</name><value>${layout.fontSize}</value></parameter>`
      + `<parameter><parameterid>fontcolor</parameterid><name>Font Color</name><value><alpha>255</alpha><red>${channel(1)}</red><green>${channel(3)}</green><blue>${channel(5)}</blue></value></parameter>`
      + `</effect><comments><mastercomment1>${xml(row.title.kind)}</mastercomment1></comments></generatoritem>`;
  }).join("")}<enabled>TRUE</enabled><locked>FALSE</locked></track>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5">\n<sequence id="sequence-1"><uuid>${xml(timeline.sequenceId)}</uuid><name>${xml(timeline.name)}</name><duration>${timeline.durationFrames}</duration>${seqRate}`
    + `<timecode>${seqRate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>\n<media>\n<video><format><samplecharacteristics>${seqRate}<width>${timeline.width}</width><height>${timeline.height}</height>`
    + `<pixelaspectratio>square</pixelaspectratio><anamorphic>FALSE</anamorphic><fielddominance>none</fielddominance></samplecharacteristics></format>\n${[...timeline.video.map(track), ...titleTracks].join("\n")}\n</video>\n`
    + `<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>\n${timeline.audio.map(track).join("\n")}\n</audio>\n</media>\n</sequence>\n</xmeml>\n`;
}

/* ─────────────────────────────── CMX3600 EDL ─────────────────────────────── */

/** The EDL carries the picture spine (V1) and the first two sound tracks (A1 as A, A2 as A2). */
const EDL_AUDIO_CHANNELS = ["A", "A2"] as const;
const reelOf = (media: EditInterchangeMedia) => media.sha256.slice(0, 8).toUpperCase();

export function editEdl(input: EditInterchangeInput): string {
  const timeline = timelineOf(input), fps = timeline.fps, lines = [`TITLE: ${timeline.name.replace(/[^\x20-\x7e]/g, "?").slice(0, 70)}`, "FCM: NON-DROP FRAME", ""];
  let event = 0;
  /** A source position as record-rate timecode: a picture's native frame when its rate is the sequence's, else rounded. */
  const sourceTc = (media: EditInterchangeMedia, native: number) => timecode(media.kind === "video" && media.fpsDenominator === 1 && media.fpsNumerator === fps ? native : Math.round(native * fps * media.fpsDenominator / media.fpsNumerator), fps);
  const line = (number: number, reel: string, channel: string, type: string, duration: string, a: string, b: string, c: string, d: string) =>
    `${String(number).padStart(3, "0")}  ${reel.padEnd(8)} ${channel.padEnd(5)} ${type.padEnd(4)} ${duration.padStart(3)} ${a} ${b} ${c} ${d}`;
  const comments = (piece: Piece, from?: Piece) => [
    ...(from ? [`* FROM CLIP NAME: ${from.media.file}`, `* TO CLIP NAME: ${piece.media.file}`] : [`* FROM CLIP NAME: ${piece.media.file}`]),
    `* ZB SCENE: ${piece.media.sceneId ?? "-"} SHOT: ${piece.media.shotId ?? "-"} TAKE: ${piece.media.take ?? "-"}`,
    `* ZB RUN: ${piece.media.runId ?? "-"} SHA256: ${piece.media.sha256}`,
  ];
  const motion = (piece: Piece) => piece.freeze ? [`M2   ${reelOf(piece.media).padEnd(8)}       000.0                ${sourceTc(piece.media, piece.sourceIn)}`]
    : piece.repeat > 1 ? [`M2   ${reelOf(piece.media).padEnd(8)}       ${(rateOf(piece.media) / piece.repeat).toFixed(1).padStart(5, "0")}                ${sourceTc(piece.media, piece.sourceIn)}`] : [];
  /** One straight event; a picture piece's out is where its source would be one frame past its last shown frame. */
  const straight = (piece: Piece, channel: string, recordIn: number, recordOut: number) => {
    const first = nativeAt(piece, recordIn, fps), last = piece.freeze ? piece.sourceIn + (recordOut - recordIn) : first + Math.round((recordOut - recordIn) * rateOf(piece.media) / (fps * piece.repeat));
    lines.push(line(++event, reelOf(piece.media), channel, "C", "", sourceTc(piece.media, first), sourceTc(piece.media, last), timecode(recordIn, fps), timecode(recordOut, fps)), ...motion(piece), ...comments(piece));
  };
  const markers = new Map<number, string[]>();
  for (const row of timeline.titles) {
    const text = row.title.text.replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?").slice(0, 60);
    const at = Math.max(0, ...(timeline.video[0]?.pieces ?? []).filter(piece => piece.recordIn <= row.recordIn).map(piece => piece.recordIn));
    markers.set(at, [...markers.get(at) ?? [], `* LOC: ${timecode(row.recordIn, fps)} WHITE   ${row.title.kind.toUpperCase()}: ${text}`]);
  }
  const spine = timeline.video[0]?.pieces ?? [];
  /* Each dissolve takes [cut - frames, cut) for its D event: whatever starts inside that stretch has no event of its own,
     and whatever runs into it is cut at its start (its outgoing side runs on under the dissolve). */
  const regions = spine.filter(piece => piece.overlapIn > 0).map(piece => [piece.recordIn - piece.overlapIn, piece.recordIn] as const);
  const tailOf = (piece: Piece) => Math.min(piece.recordOut, ...regions.map(([start]) => start).filter(start => start > piece.recordIn));
  spine.forEach(piece => {
    if (piece.overlapIn > 0) {
      const cutAt = piece.recordIn - piece.overlapIn, number = ++event, tail = tailOf(piece);
      const from = spine.find(row => row.recordIn <= cutAt && cutAt < row.recordOut) ?? null, frame = from ? nativeAt(from, cutAt, fps) : 0;
      const handleIn = piece.sourceIn - Math.round(piece.overlapIn * rateOf(piece.media) / (fps * piece.repeat));
      const sourceOut = piece.sourceIn + Math.round((tail - piece.recordIn) * rateOf(piece.media) / (fps * piece.repeat));
      if (from) lines.push(line(number, reelOf(from.media), "V", "C", "", sourceTc(from.media, frame), sourceTc(from.media, frame), timecode(cutAt, fps), timecode(cutAt, fps)));
      lines.push(line(number, reelOf(piece.media), "V", "D", String(piece.overlapIn).padStart(3, "0"), sourceTc(piece.media, handleIn), sourceTc(piece.media, sourceOut), timecode(cutAt, fps), timecode(tail, fps)),
        ...motion(piece), ...comments(piece, from ?? undefined));
    } else if (!regions.some(([start, end]) => piece.recordIn >= start && piece.recordIn < end)) straight(piece, "V", piece.recordIn, tailOf(piece));
    lines.push(...markers.get(piece.recordIn) ?? []);
    markers.delete(piece.recordIn);
  });
  for (const rest of markers.values()) lines.push(...rest);
  timeline.audio.slice(0, EDL_AUDIO_CHANNELS.length).forEach((lane, index) => { for (const piece of lane.pieces) if (!silentSound(lane, piece)) straight(piece, EDL_AUDIO_CHANNELS[index], piece.recordIn, piece.recordOut); });
  if (event > 999) throw new Error(`The EDL would need ${event} events; CMX3600 numbers at most 999.`);
  return `${lines.join("\n")}\n`;
}

/* ─────────────────────────────── what each format cannot say ─────────────────────────────── */

/** Holds on V1 that a dissolve starts before: the EDL's outgoing side is a running source, so they play through. */
function holdsUnderDissolves(timeline: Timeline): number {
  const spine = timeline.video[0]?.pieces ?? [];
  return spine.filter((piece, index) => piece.freeze && spine[index + 1]?.overlapIn > 0 && spine[index + 1].recordIn - spine[index + 1].overlapIn <= piece.recordIn).length;
}

/** Per format: the features of THIS cut the file cannot carry (empty when it carries everything this cut uses). */
export function editInterchangeNotes(input: EditInterchangeInput): Readonly<Record<EditInterchangeFormat, string[]>> {
  const timeline = timelineOf(input), all = [...timeline.video, ...timeline.audio], pieces = all.flatMap(lane => lane.pieces.map(piece => ({ lane, piece })));
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const fades = pieces.filter(({ piece }) => piece.fadeIn || piece.fadeOut).length, opacity = pieces.filter(({ lane, piece }) => lane.kind === "video" && piece.opacity !== 1).length;
  const placed = pieces.filter(({ lane, piece }) => lane.kind === "video" && piece.transform).length;
  const uncovered = pieces.filter(({ lane, piece }) => lane.kind === "video" && piece.transform && !centredCover(piece.transform, timeline.width, timeline.height)).length;
  const offSpineJoins = all.filter(lane => lane !== timeline.video[0]).flatMap(lane => lane.pieces).filter(piece => piece.overlapIn > 0).length;
  const ducked = all.filter(lane => lane.keyframes.length).length, holds = pieces.filter(({ piece }) => piece.freeze).length, retimed = pieces.filter(({ piece }) => piece.repeat > 1).length;
  const otherRates = timeline.media.filter(media => media.kind === "video" && !(media.fpsDenominator === 1 && media.fpsNumerator === timeline.fps)).length;
  const sounds = timeline.audio.flatMap(lane => lane.pieces).length;
  const holdUnderDissolve = holdsUnderDissolves(timeline);
  const notes: Record<EditInterchangeFormat, string[]> = { otio: [], fcpxml: [], fcp7: [], edl: [] };
  const push = (formats: EditInterchangeFormat[], when: boolean, words: string) => { if (when) for (const format of formats) notes[format].push(words); };
  push(["otio"], fades + opacity + placed > 0, `Fades, opacity and placements have no OTIO schema; they ride in each clip's zerobandwidth metadata (${count(fades + opacity + placed, "clip")}).`);
  push(["otio"], ducked > 0, `Ducking has no OTIO schema; its volume keyframes ride in the track's zerobandwidth metadata (${count(ducked, "track")}).`);
  push(["otio"], timeline.titles.length > 0, "Titles are generator clips (generator_kind zerobandwidth.title): an application without that generator shows them as empty items with their words in the parameters.");
  push(["fcpxml", "fcp7", "edl"], fades > 0, `${count(fades, "fade")} in or out ${fades === 1 ? "is" : "are"} not written (no opacity or volume ramps), so a dip to black plays as a cut.`);
  push(["fcpxml", "fcp7", "edl"], opacity > 0, `${count(opacity, "clip")} with reduced opacity ${opacity === 1 ? "plays" : "play"} at full opacity.`);
  push(["fcpxml"], uncovered > 0, `${count(uncovered, "placement")} that ${uncovered === 1 ? "is" : "are"} not a centred fill ${uncovered === 1 ? "is" : "are"} not carried; a centred fill is written as a "fill" conform.`);
  push(["fcp7", "edl"], placed > 0, `${count(placed, "placement")} (scale and position) ${placed === 1 ? "is" : "are"} not carried; the clip fills the frame as the application decides.`);
  push(["fcpxml"], offSpineJoins > 0, `${count(offSpineJoins, "dissolve or sound crossfade", "dissolves or sound crossfades")} off the primary storyline (V1) ${offSpineJoins === 1 ? "plays" : "play"} as a cut: FCPXML puts transitions only in a storyline.`);
  push(["edl"], offSpineJoins > 0, `${count(offSpineJoins, "dissolve or sound crossfade", "dissolves or sound crossfades")} off V1 ${offSpineJoins === 1 ? "plays" : "play"} as a cut.`);
  push(["edl"], ducked > 0, "Ducking and track gains are not carried: an EDL has no levels.");
  const silent = timeline.audio.flatMap(lane => lane.pieces.filter(piece => silentSound(lane, piece))).length;
  const silentInEdl = timeline.audio.slice(0, EDL_AUDIO_CHANNELS.length).flatMap(lane => lane.pieces.filter(piece => silentSound(lane, piece))).length;
  push(["otio"], silent > 0, `${count(silent, "silent sound clip")} (muted, or at gain 0) ${silent === 1 ? "is" : "are"} written disabled, so ${silent === 1 ? "it does" : "they do"} not play.`);
  push(["edl"], silentInEdl > 0, `${count(silentInEdl, "silent sound clip")} (muted, or at gain 0) ${silentInEdl === 1 ? "is" : "are"} left out: an EDL has no levels and would play ${silentInEdl === 1 ? "it" : "them"}.`);
  push(["edl"], timeline.video.length > 1 && timeline.video.slice(1).some(lane => lane.pieces.length), `Picture tracks above V1 are not carried: a CMX3600 EDL holds one picture track.`);
  push(["edl"], timeline.audio.length > EDL_AUDIO_CHANNELS.length && timeline.audio.slice(EDL_AUDIO_CHANNELS.length).some(lane => lane.pieces.length), `Sound tracks after A2 (${timeline.audio.slice(EDL_AUDIO_CHANNELS.length).map(lane => lane.name).join(", ")}) are not carried: the EDL names channels A and A2.`);
  push(["edl"], timeline.titles.length > 0, `${count(timeline.titles.length, "title")} ${timeline.titles.length === 1 ? "is" : "are"} written as LOC markers at ${timeline.titles.length === 1 ? "its" : "their"} first frame, with ${timeline.titles.length === 1 ? "its" : "their"} words; length, colour and placement are not.`);
  push(["fcpxml", "fcp7"], timeline.titles.length > 0, "Titles carry their words, length, font size and colour; the box behind them, the fade and the exact placement are the application's default.");
  push(["edl", "fcp7"], sounds > 0, "Sound In and Out points are counted in the sequence's frames, not samples, so a sound can start up to half a frame from where the cut starts it.");
  push(["edl"], holdUnderDissolve > 0, `${count(holdUnderDissolve, "hold")} that a dissolve starts over ${holdUnderDissolve === 1 ? "plays" : "play"} on through the dissolve: an EDL's outgoing side is a running source.`);
  push(["edl", "fcp7"], otherRates > 0, `${count(otherRates, "take")} at a frame rate other than the cut's ${otherRates === 1 ? "is" : "are"} timed in the cut's frames (rounded).`);
  push(["fcp7"], holds > 0, `${count(holds, "hold")} ${holds === 1 ? "is" : "are"} a still-frame clip item of one frame; Premiere stretches it over the hold.`);
  push(["fcp7"], retimed > 0, `${count(retimed, "retimed clip")} ${retimed === 1 ? "carries" : "carry"} a Time Remap speed; Premiere may read it as a constant speed change.`);
  for (const format of ["fcpxml", "fcp7"] as const) notes[format].push("Media paths are relative (media/…); the application may ask to relink once, pointing it at the media folder.");
  notes.fcp7.push("Stereo sound is one track per cut track; muted and soloed tracks are written as disabled.");
  return notes;
}

/* ─────────────────────────────── reading back ─────────────────────────────── */

/** A minimal XML element tree. */
export interface XmlElement { readonly name: string; readonly attrs: Readonly<Record<string, string>>; readonly children: readonly XmlElement[]; readonly text: string }
const NAME = /^[A-Za-z_][\w.:-]*$/;
const TAG = /<([A-Za-z_][\w.:-]*)/y, SPACE = /\s*/y, PAIR = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"<]*)"|'([^'<]*)')/y;
const STRAY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
function unescapeXml(value: string, where: number): string {
  return value.replace(/&([^;]*);/g, (_, entity: string) => {
    const known: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
    if (known[entity]) return known[entity];
    const code = /^#x([0-9a-fA-F]+)$/.exec(entity)?.[1] ? parseInt(entity.slice(2), 16) : /^#(\d+)$/.test(entity) ? Number(entity.slice(1)) : NaN;
    if (!Number.isFinite(code)) throw new Error(`Undefined entity &${entity}; near ${where}.`);
    return String.fromCodePoint(code);
  });
}
/**
 * WELL-FORMED XML, OR A REFUSAL NAMING WHERE (no DTD processing, no external entities). Elements, attributes, text,
 * comments, an XML declaration and a bare DOCTYPE; every tag closed in order, one root, attributes quoted and unique,
 * no raw `<` or stray `&` in text or values.
 */
export function parseXml(source: string): XmlElement {
  let at = 0;
  const stack: { name: string; attrs: Record<string, string>; children: XmlElement[]; text: string }[] = [];
  let root: XmlElement | null = null;
  const fail = (why: string): never => { throw new Error(`Not well-formed XML at ${at}: ${why}.`); };
  if (source.startsWith("<?xml")) { const end = source.indexOf("?>"); if (end < 0) fail("the declaration is not closed"); at = end + 2; }
  while (at < source.length) {
    const lt = source.indexOf("<", at);
    const text = source.slice(at, lt < 0 ? source.length : lt);
    if (text) {
      if (STRAY.test(text)) fail("a stray ampersand");
      if (stack.length) stack[stack.length - 1].text += unescapeXml(text, at);
      else if (text.trim()) fail("text outside the root element");
    }
    if (lt < 0) break;
    at = lt;
    if (source.startsWith("<!--", at)) { const end = source.indexOf("-->", at + 4); if (end < 0) fail("an unclosed comment"); at = end + 3; continue; }
    if (source.startsWith("<!DOCTYPE", at)) {
      if (root || stack.length) fail("a DOCTYPE after the root");
      const end = source.indexOf(">", at); if (end < 0 || source.slice(at, end).includes("[")) fail("only a bare DOCTYPE is accepted"); at = end + 1; continue;
    }
    if (source.startsWith("<?", at)) { const end = source.indexOf("?>", at); if (end < 0) fail("an unclosed processing instruction"); at = end + 2; continue; }
    if (source.startsWith("</", at)) {
      const end = source.indexOf(">", at), name = source.slice(at + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) fail(`</${name}> closes ${open ? `<${open.name}>` : "nothing"}`);
      const element: XmlElement = { name: open!.name, attrs: open!.attrs, children: open!.children, text: open!.text };
      if (stack.length) stack[stack.length - 1].children.push(element); else { if (root) fail("a second root element"); root = element; }
      at = end + 1; continue;
    }
    /* An opening tag: its name, then name="value" pairs, then > or />. Sticky expressions read in place (no copies). */
    TAG.lastIndex = at;
    const tag = TAG.exec(source);
    if (!tag) fail("a tag without a name");
    const name = tag![1], attrs: Record<string, string> = {};
    at += tag![0].length;
    for (;;) {
      SPACE.lastIndex = at;
      const space = SPACE.exec(source)![0]; at += space.length;
      if (source.startsWith("/>", at) || source[at] === ">") break;
      if (at >= source.length) fail(`<${name}> is never finished`);
      if (!space) fail(`attributes of <${name}> need a space between them`);
      PAIR.lastIndex = at;
      const pair = PAIR.exec(source);
      if (!pair) fail(`a malformed attribute in <${name}>`);
      if (Object.hasOwn(attrs, pair![1])) fail(`a duplicate attribute ${pair![1]}`);
      const raw = pair![3] ?? pair![4];
      if (STRAY.test(raw)) fail("a stray ampersand in a value");
      attrs[pair![1]] = unescapeXml(raw, at); at += pair![0].length;
    }
    if (!NAME.test(name)) fail(`an invalid element name ${name}`);
    if (source.startsWith("/>", at)) {
      const element: XmlElement = { name, attrs, children: [], text: "" };
      if (stack.length) stack[stack.length - 1].children.push(element); else { if (root) fail("a second root element"); root = element; }
      at += 2;
    } else { stack.push({ name, attrs, children: [], text: "" }); at += 1; }
  }
  if (stack.length) fail(`<${stack[stack.length - 1].name}> is never closed`);
  if (!root) fail("no root element");
  return root!;
}
const child = (node: XmlElement | undefined, name: string) => node?.children.find(row => row.name === name);
const childText = (node: XmlElement | undefined, name: string) => child(node, name)?.text.trim() ?? "";
function* walk(node: XmlElement): Generator<XmlElement> { yield node; for (const row of node.children) yield* walk(row); }

/** What a file says the cut is, in one shape for every format: compared against the plan frame for frame. */
export interface EditInterchangeReading {
  readonly fps: number;
  readonly segments: readonly { readonly lane: string; readonly media: string; readonly recordIn: number; readonly recordOut: number; readonly sourceIn: number; readonly freeze: boolean; readonly repeat: number }[];
  readonly joins: readonly { readonly lane: string; readonly atFrame: number; readonly frames: number }[];
  readonly titles: readonly { readonly text: string; readonly recordIn: number; readonly recordOut: number | null }[];
  /** Per media file, the ids the file carries for it. */
  readonly ids: Readonly<Record<string, { readonly sceneId: string | null; readonly shotId: string | null; readonly runId: string | null }>>;
}
type Segment = EditInterchangeReading["segments"][number];
type Join = EditInterchangeReading["joins"][number];
type Ids = Record<string, { sceneId: string | null; shotId: string | null; runId: string | null }>;

export function readEditOtio(text: string): EditInterchangeReading {
  const document = JSON.parse(text) as Record<string, unknown>;
  const problems = checkOtioShape(document);
  if (problems.length) throw new Error(`The OTIO file does not have the schema's shape: ${problems.slice(0, 3).join("; ")}`);
  if (document.OTIO_SCHEMA !== "Timeline.1") throw new Error("The OTIO file is not a timeline.");
  const meta = (row: Record<string, unknown>) => ((row.metadata as Record<string, unknown>)?.zerobandwidth ?? {}) as Record<string, unknown>;
  const fps = Number(meta(document).fps);
  const frames = (time: { value: number; rate: number }) => { const value = time.value * fps / time.rate; if (Math.abs(value - Math.round(value)) > 1e-6) throw new Error("An OTIO time is not on the cut's frames."); return Math.round(value); };
  const segments: Segment[] = [], joins: Join[] = [], titles: { text: string; recordIn: number; recordOut: number | null }[] = [], ids: Ids = {};
  for (const track of ((document.tracks as Record<string, unknown>).children as Record<string, unknown>[])) {
    const lane = String(meta(track).lane ?? ""), isTitles = meta(track).titles === true;
    let cursor = 0;
    for (const item of track.children as Record<string, unknown>[]) {
      if (item.OTIO_SCHEMA === "Transition.1") { joins.push({ lane, atFrame: cursor, frames: frames(item.in_offset as { value: number; rate: number }) - frames(item.out_offset as { value: number; rate: number }) }); continue; }
      const range = item.source_range as { start_time: { value: number; rate: number }; duration: { value: number; rate: number } }, length = frames(range.duration);
      if (item.OTIO_SCHEMA === "Clip.2") {
        const reference = (item.media_references as Record<string, Record<string, unknown>>)[item.active_media_reference_key as string];
        if (isTitles) titles.push({ text: String((reference.parameters as Record<string, unknown>).text), recordIn: cursor, recordOut: cursor + length });
        else {
          const media = String(reference.target_url).replace(/^media\//, ""), effects = item.effects as Record<string, unknown>[];
          const freeze = effects.some(row => row.OTIO_SCHEMA === "FreezeFrame.1"), warp = effects.find(row => row.OTIO_SCHEMA === "LinearTimeWarp.1");
          const rate = ((reference.metadata as Record<string, Record<string, unknown>>).zerobandwidth.rate as number[]);
          const sourceIn = range.start_time.value * rate[0] / rate[1] / range.start_time.rate;
          segments.push({ lane, media, recordIn: cursor, recordOut: cursor + length, sourceIn: Math.round(sourceIn), freeze, repeat: warp ? Math.round(1 / (warp.time_scalar as number)) : 1 });
          const z = meta(item);
          ids[media] = { sceneId: (z.sceneId as string | null) ?? null, shotId: (z.shotId as string | null) ?? null, runId: (z.takeRunId as string | null) ?? null };
        }
      }
      cursor += length;
    }
  }
  return { fps, segments, joins, titles, ids };
}

export function readEditFcpxml(text: string): EditInterchangeReading {
  const root = parseXml(text);
  if (root.name !== "fcpxml") throw new Error("Not an FCPXML document.");
  const resources = child(root, "resources")!, format = child(resources, "format")!;
  const frameDuration = parseSeconds(format.attrs.frameDuration)!, fps = frameDuration.d / frameDuration.n;
  const assets = new Map<string, { file: string; num: number; den: number }>();
  for (const asset of resources.children.filter(row => row.name === "asset")) {
    const rate = [...walk(asset)].find(row => row.name === "md" && row.attrs.key === "com.zerobandwidth.rate")!.attrs.value.split("/").map(Number);
    assets.set(asset.attrs.id, { file: child(asset, "media-rep")!.attrs.src.replace(/^media\//, ""), num: rate[0], den: rate[1] });
  }
  const segments: Segment[] = [], joins: Join[] = [], titles: { text: string; recordIn: number; recordOut: number | null }[] = [], ids: Ids = {};
  const toFrames = (value: string) => { const f = framesOf(parseSeconds(value), fps); if (!Number.isFinite(f)) throw new Error(`${value} is not on the cut's frames.`); return f; };
  const mdOf = (node: XmlElement, key: string) => child(node, "metadata")?.children.find(row => row.attrs.key === `com.zerobandwidth.${key}`)?.attrs.value ?? null;
  const laneName = (node: XmlElement, lane: number | null) => lane === null ? "V1" : lane > 0 ? `V${lane + 1}` : `A${-lane}`;
  /** A clip's record position, and its local clock: `start` at `offset` (in its parent's local time when anchored). */
  const visit = (node: XmlElement, parentRecord: number, parentLocal: { n: number; d: number }, anchored: boolean) => {
    const offset = parseSeconds(node.attrs.offset)!, local = { n: offset.n * parentLocal.d - parentLocal.n * offset.d, d: offset.d * parentLocal.d };
    const recordIn = anchored ? parentRecord + framesOf(local, fps) : toFrames(node.attrs.offset);
    const duration = toFrames(node.attrs.duration), start = parseSeconds(node.attrs.start ?? "0s")!;
    if (node.name === "asset-clip") {
      const asset = assets.get(node.attrs.ref)!, map = child(node, "timeMap"), points = map?.children.filter(row => row.name === "timept") ?? [];
      const lane = node.attrs.lane === undefined ? null : Number(node.attrs.lane);
      let freeze = false, repeat = 1, sourceIn: number;
      if (points.length === 2 && points[0].attrs.value === points[1].attrs.value) { freeze = true; sourceIn = framesOf(parseSeconds(points[0].attrs.value), asset.num, asset.den); }
      else {
        if (points.length === 2) { const t = parseSeconds(points[1].attrs.time)!, v = parseSeconds(points[1].attrs.value)!; repeat = Math.round((t.n / t.d) / (v.n / v.d)); }
        sourceIn = framesOf({ n: start.n, d: start.d * repeat }, asset.num, asset.den);
      }
      segments.push({ lane: laneName(node, lane), media: asset.file, recordIn, recordOut: recordIn + duration, sourceIn, freeze, repeat });
      ids[asset.file] = { sceneId: mdOf(node, "sceneId"), shotId: mdOf(node, "shotId"), runId: mdOf(node, "takeRunId") };
    } else if (node.name === "title") {
      titles.push({ text: [...walk(node)].filter(row => row.name === "text-style" && row.attrs.ref).map(row => row.text).join(""), recordIn, recordOut: recordIn + duration });
    }
    for (const row of node.children) if (row.name === "asset-clip" || row.name === "title") visit(row, recordIn, start, true);
  };
  const spine = [...walk(root)].find(row => row.name === "spine")!;
  spine.children.forEach((row, index) => {
    if (row.name === "transition") {
      const next = spine.children[index + 1];
      joins.push({ lane: "V1", atFrame: toFrames(next.attrs.offset), frames: toFrames(row.attrs.duration) });
      if (toFrames(row.attrs.offset) + toFrames(row.attrs.duration) !== toFrames(next.attrs.offset)) throw new Error("A dissolve does not end on its cut.");
    } else visit(row, 0, { n: 0, d: 1 }, false);
  });
  return { fps, segments, joins, titles, ids };
}

export function readEditFcp7Xml(text: string): EditInterchangeReading {
  const root = parseXml(text);
  if (root.name !== "xmeml") throw new Error("Not an FCP7 XML document.");
  const sequence = child(root, "sequence")!, fps = Number(childText(child(sequence, "rate"), "timebase"));
  const files = new Map<string, XmlElement>();
  for (const node of walk(root)) if (node.name === "file" && node.children.length) files.set(node.attrs.id, node);
  const segments: Segment[] = [], joins: Join[] = [], titles: { text: string; recordIn: number; recordOut: number | null }[] = [], ids: Ids = {};
  const media = child(sequence, "media")!;
  for (const kind of ["video", "audio"] as const) {
    let pictureTracks = 0;
    child(media, kind)!.children.filter(row => row.name === "track").forEach((track, index) => {
      const generators = track.children.some(row => row.name === "generatoritem");
      if (generators) {
        for (const item of track.children.filter(row => row.name === "generatoritem")) {
          const value = [...walk(item)].find(row => row.name === "parameter" && childText(row, "parameterid") === "str");
          titles.push({ text: childText(value, "value"), recordIn: Number(childText(item, "start")), recordOut: Number(childText(item, "end")) });
        }
        return;
      }
      const lane = kind === "video" ? `V${++pictureTracks}` : `A${index + 1}`;
      for (const item of track.children) {
        if (item.name === "transitionitem") joins.push({ lane, atFrame: Number(childText(item, "end")), frames: Number(childText(item, "end")) - Number(childText(item, "start")) });
        if (item.name !== "clipitem") continue;
        const file = files.get(child(item, "file")!.attrs.id)!, name = childText(file, "name");
        const speed = [...walk(item)].find(row => row.name === "parameter" && childText(row, "parameterid") === "speed");
        segments.push({ lane, media: name, recordIn: Number(childText(item, "start")), recordOut: Number(childText(item, "end")), sourceIn: Number(childText(item, "in")),
          freeze: childText(item, "stillframe") === "TRUE", repeat: speed ? Math.round(100 / Number(childText(speed, "value"))) : 1 });
        const comments = child(item, "comments");
        ids[name] = { sceneId: childText(comments, "mastercomment1") || null, shotId: childText(comments, "mastercomment2") || null, runId: childText(comments, "mastercomment3") || null };
      }
    });
  }
  return { fps, segments, joins, titles, ids };
}

export function readEditEdl(text: string, fps: number): EditInterchangeReading {
  const lines = text.split(/\r?\n/);
  if (!/^TITLE: /.test(lines[0] ?? "") || !/^FCM: (NON-DROP|DROP) FRAME$/.test(lines[1] ?? "")) throw new Error("Not a CMX3600 EDL: TITLE and FCM come first.");
  const events: { number: number; reel: string; channel: string; type: string; frames: number; src: [number, number]; rec: [number, number]; motion: number | null; from: string | null; to: string | null; scene: string | null; shot: string | null; run: string | null }[] = [];
  const titles: { text: string; recordIn: number; recordOut: number | null }[] = [];
  for (const raw of lines.slice(2)) {
    const line = raw.trimEnd();
    if (!line) continue;
    const event = /^(\d{3})\s+(\S{1,8})\s+(V|A|A2|AA|B)\s+(C|D|W\d{3})\s+(\d{3})?\s*(\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d)$/.exec(line);
    if (event) {
      const [s1, s2, r1, r2] = [event[6], event[7], event[8], event[9]].map(tc => parseTimecode(tc, fps));
      events.push({ number: Number(event[1]), reel: event[2], channel: event[3], type: event[4], frames: Number(event[5] ?? 0), src: [s1, s2], rec: [r1, r2], motion: null, from: null, to: null, scene: null, shot: null, run: null });
      continue;
    }
    const last = events.at(-1);
    const m2 = /^M2\s+(\S+)\s+(-?\d+\.\d)\s+(\d\d:\d\d:\d\d:\d\d)$/.exec(line);
    if (m2 && last) { last.motion = Number(m2[2]); continue; }
    const loc = /^\* LOC: (\d\d:\d\d:\d\d:\d\d) \S+\s+[A-Z-]+: (.*)$/.exec(line);
    if (loc) { titles.push({ text: loc[2], recordIn: parseTimecode(loc[1], fps), recordOut: null }); continue; }
    const from = /^\* FROM CLIP NAME: (.+)$/.exec(line), to = /^\* TO CLIP NAME: (.+)$/.exec(line), zb = /^\* ZB SCENE: (\S+) SHOT: (\S+)/.exec(line), run = /^\* ZB RUN: (\S+)/.exec(line);
    if (last && from) last.from = from[1]; else if (last && to) last.to = to[1]; else if (last && zb) { last.scene = zb[1]; last.shot = zb[2]; } else if (last && run) last.run = run[1];
    else if (!line.startsWith("*")) throw new Error(`An EDL line does not parse: ${line}`);
  }
  const segments: Segment[] = [], joins: Join[] = [], ids: Ids = {};
  const lane = (channel: string) => channel === "V" ? "V1" : channel === "A" ? "A1" : "A2";
  const nil = (value: string | null) => value === "-" ? null : value;
  for (let index = 0; index < events.length; index++) {
    const row = events[index];
    if (row.type === "C" && events[index + 1]?.number === row.number && events[index + 1].type === "D") continue; // the dissolve's outgoing side
    const media = row.type === "D" ? row.to! : row.from!;
    const repeat = row.motion && row.motion > 0 ? Math.round(fps / row.motion) : 1, freeze = row.motion === 0;
    if (row.type === "D") {
      /* The outgoing side runs on under the dissolve; the incoming takes over on the cut, from its handle. */
      const previous = segments.filter(segment => segment.lane === lane(row.channel)).at(-1), at = row.rec[0] + row.frames;
      if (previous && previous.recordOut === row.rec[0]) (previous as { recordOut: number }).recordOut = at;
      joins.push({ lane: lane(row.channel), atFrame: at, frames: row.frames });
      segments.push({ lane: lane(row.channel), media, recordIn: at, recordOut: row.rec[1], sourceIn: row.src[0] + Math.round(row.frames / repeat), freeze, repeat });
    } else segments.push({ lane: lane(row.channel), media, recordIn: row.rec[0], recordOut: row.rec[1], sourceIn: row.src[0], freeze, repeat });
    ids[media] = { sceneId: nil(row.scene), shotId: nil(row.shot), runId: nil(row.run) };
  }
  return { fps, segments, joins, titles, ids };
}

/* ─────────────────────────────── the check before writing ─────────────────────────────── */

/** Which lanes, joins and title fields each format carries; everything else is in its notes. */
function expectedReading(input: EditInterchangeInput, format: EditInterchangeFormat): EditInterchangeReading {
  const timeline = timelineOf(input);
  const lanes = format === "edl" ? [timeline.video[0], ...timeline.audio.slice(0, EDL_AUDIO_CHANNELS.length)].filter(Boolean) as Lane[] : [...timeline.video, ...timeline.audio];
  const joinLanes = format === "fcpxml" || format === "edl" ? [timeline.video[0]].filter(Boolean) as Lane[] : lanes;
  const segments = lanes.flatMap(lane => lane.pieces.filter(piece => format !== "edl" || !silentSound(lane, piece)).map(piece => ({ lane: lane.name, media: piece.media.file, recordIn: piece.recordIn, recordOut: piece.recordOut,
    sourceIn: piece.sourceIn, freeze: piece.freeze, repeat: piece.repeat })));
  const joins = joinLanes.flatMap(lane => lane.pieces.filter(piece => piece.overlapIn > 0).map(piece => ({ lane: lane.name, atFrame: piece.recordIn, frames: piece.overlapIn })));
  const titles = timeline.titles.map(row => ({ text: format === "edl" ? row.title.text.replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?").slice(0, 60) : row.title.text,
    recordIn: row.recordIn, recordOut: format === "edl" ? null : row.recordOut }));
  const ids: Ids = {};
  for (const media of timeline.media) if (segments.some(row => row.media === media.file)) ids[media.file] = { sceneId: media.sceneId, shotId: media.shotId, runId: media.runId };
  return { fps: timeline.fps, segments, joins, titles, ids };
}
const sortKey = (row: { lane: string; recordIn: number }) => `${row.lane}:${String(row.recordIn).padStart(9, "0")}`;
/**
 * THE ROUND TRIP: the file, read back by its own reader, says exactly what the plan says (every piece's lane, file,
 * record In and Out, source In, hold and retime; every dissolve; every title) within what the format carries. Sound In
 * points in FCP7 and the EDL are counted in frames, so a sound's source In there matches to the nearest frame. Returns
 * the differences, empty when it reproduces the plan.
 */
export function editInterchangeDifferences(input: EditInterchangeInput, format: EditInterchangeFormat, reading: EditInterchangeReading): string[] {
  const expected = expectedReading(input, format), problems: string[] = [];
  const timeline = timelineOf(input), byFile = new Map(timeline.media.map(media => [media.file, media]));
  if (reading.fps !== expected.fps) problems.push(`rate ${reading.fps} where the cut is ${expected.fps}`);
  /* An EDL with a hold under a dissolve plays the hold through (noted); compare the rest. */
  const a = [...expected.segments].sort((x, y) => sortKey(x).localeCompare(sortKey(y))), b = [...reading.segments].sort((x, y) => sortKey(x).localeCompare(sortKey(y)));
  if (a.length !== b.length) problems.push(`${b.length} clips where the plan has ${a.length}`);
  a.forEach((want, index) => {
    const got = b[index];
    if (!got) return;
    const media = byFile.get(want.media)!;
    const soundInFrames = media.kind === "audio" && (format === "fcp7" || format === "edl");
    const sourceIn = soundInFrames ? Math.round(want.sourceIn * timeline.fps / media.fpsNumerator) : want.sourceIn;
    const same = got.lane === want.lane && got.media === want.media && got.recordIn === want.recordIn && got.recordOut === want.recordOut
      && got.sourceIn === sourceIn && got.freeze === want.freeze && got.repeat === want.repeat;
    if (!same) problems.push(`${want.lane} ${want.recordIn}–${want.recordOut}: read ${JSON.stringify(got)} where the plan has ${JSON.stringify({ ...want, sourceIn })}`);
  });
  const joinKey = (row: Join) => `${row.lane}@${row.atFrame}/${row.frames}`;
  const wantJoins = expected.joins.map(joinKey).sort().join(","), gotJoins = reading.joins.map(joinKey).sort().join(",");
  if (wantJoins !== gotJoins) problems.push(`dissolves ${gotJoins || "none"} where the plan has ${wantJoins || "none"}`);
  const titleKey = (row: EditInterchangeReading["titles"][number]) => `${row.recordIn}-${row.recordOut}:${row.text}`;
  const wantTitles = expected.titles.map(titleKey).sort().join("|"), gotTitles = reading.titles.map(titleKey).sort().join("|");
  if (wantTitles !== gotTitles) problems.push(`titles ${gotTitles || "none"} where the plan has ${wantTitles || "none"}`);
  for (const [file, want] of Object.entries(expected.ids)) {
    const got = reading.ids[file];
    if (!got || got.sceneId !== want.sceneId || got.shotId !== want.shotId || got.runId !== want.runId) problems.push(`${file} carries ${JSON.stringify(got ?? null)} where the plan has ${JSON.stringify(want)}`);
  }
  return problems;
}

/** Every format, written, read back by its own reader and checked; throws on the first format that does not round-trip. */
export function editInterchangeFiles(input: EditInterchangeInput): { readonly files: Readonly<Record<EditInterchangeFormat, string>>; readonly notes: Readonly<Record<EditInterchangeFormat, string[]>> } {
  const files: Record<EditInterchangeFormat, string> = { otio: editOtio(input), fcpxml: editFcpxml(input), fcp7: editFcp7Xml(input), edl: editEdl(input) };
  const notes = editInterchangeNotes(input), holdUnderDissolve = holdsUnderDissolves(timelineOf(input)) > 0;
  const readers: Record<EditInterchangeFormat, (text: string) => EditInterchangeReading> = { otio: readEditOtio, fcpxml: readEditFcpxml, fcp7: readEditFcp7Xml, edl: text => readEditEdl(text, input.sequence.fps) };
  for (const format of Object.keys(files) as EditInterchangeFormat[]) {
    if (format === "edl" && holdUnderDissolve) { readEditEdl(files.edl, input.sequence.fps); continue; }
    const problems = editInterchangeDifferences(input, format, readers[format](files[format]));
    if (problems.length) throw new Error(`The ${EDIT_INTERCHANGE_FILES[format]} file did not read back as the cut: ${problems.slice(0, 3).join("; ")}`);
  }
  return { files, notes };
}
