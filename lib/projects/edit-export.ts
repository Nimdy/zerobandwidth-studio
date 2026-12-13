/**
 * THE CUT'S EXPORTS (P8, spec §4.8): what each one writes, how long it may take, and the pure pieces they share with
 * the preview. Client-safe; the writing is in `edit-export-server.ts`.
 *
 *  - PREVIEW: a fast CPU render at 960 px on its long side, slated "draft", from the frame-exact proxies where they are
 *    available, through the master's own graph (`editSequenceRenderFilter`) on the same plan scaled to that size, so
 *    every track, transition and title is where the master puts it.
 *  - MASTER: the existing sequence export at the sequence's own size (`action: "export"` on the edit-sequence route),
 *    immutable, hashed and tied to its history entry. Unchanged by P8.
 *  - INTERCHANGE: `.otio`, FCPXML, FCP7 XML (for Premiere) and a CMX3600 EDL, with a media folder of the takes the cut
 *    plays and a manifest of their SHA-256s and Run ids (`edit-interchange.ts`).
 *  - ASPECT: a property of the sequence (its canvas). A 9:16 cut is a new named version that reframes the same takes;
 *    nothing is regenerated and nothing renders.
 *  - PROJECT ARCHIVE: planning versions, receipts, takes and the pinned workflow and model hashes, in one archive with
 *    a manifest, its size shown before the press.
 *
 * Every export is read-only toward the project: it never alters a take, a receipt, an accepted record or the cut.
 */
import type { EditSequence, EditSequencePlan, EditTransform } from "./edit-sequence";
import type { AspectId } from "./types";
import { EditSequenceRefusalError } from "./edit-sequence-state";

export type EditExportKind = "preview" | "interchange" | "archive";

/** One finished export in the project's export area (`record.json` beside its file). */
export interface EditExportRecord {
  readonly version: 1;
  readonly id: string;
  readonly kind: EditExportKind;
  /** The file the press wrote, in the export's own folder. */
  readonly file: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly createdAt: string;
  /** Wall-clock seconds the work took on the CPU. */
  readonly seconds: number;
  /** The cut it was made from: its history entry and the digest of that exact sequence (absent for the archive). */
  readonly entryId: string | null;
  readonly sequenceSha256: string | null;
  readonly sequenceName: string | null;
  readonly revision: number | null;
  /** What it holds, in a line the artist reads ("960 × 540 · 20.0 s · 4 proxies", "4 formats · 4 takes"). */
  readonly summary: string;
  /** Interchange: what the formats could not carry for this cut. */
  readonly notes?: readonly string[];
}

/**
 * HOW FAR A RUNNING EXPORT HAS GOT (2026-11-19). Before ffmpeg starts, the takes are re-hashed and decoded whole
 * (`checking`, takes done of the takes); then ffmpeg reports each frame it has written (`writing`, frames of the film);
 * then the written file is hashed and checked (`finishing`). `remainingSeconds` is the writing rate so far carried to the
 * last frame, given only once `EDIT_PROGRESS_ESTIMATE_AFTER` of the frames and ten seconds of writing are behind it, and
 * null before that: an early rate is a guess, and the panel says it is still estimating rather than show one.
 */
export interface EditExportProgress {
  readonly stage: "checking" | "writing" | "finishing";
  readonly done: number;
  readonly total: number;
  /** Seconds since the press. */
  readonly elapsedSeconds: number;
  readonly remainingSeconds: number | null;
}
/** The share of the frames written before a time left is estimated. */
export const EDIT_PROGRESS_ESTIMATE_AFTER = 0.03;
/** Where a running export stands, from its counts and clocks (milliseconds). */
export function editExportProgress(input: { readonly stage: EditExportProgress["stage"]; readonly done: number; readonly total: number; readonly startedMs: number;
  readonly writingStartedMs: number | null; readonly nowMs: number }): EditExportProgress {
  const total = Math.max(0, Math.floor(input.total)), done = Math.max(0, Math.min(total, Math.floor(input.done)));
  const writing = input.writingStartedMs === null ? 0 : (input.nowMs - input.writingStartedMs) / 1000;
  const remainingSeconds = input.stage === "writing" && total > 0 && done > 0 && done / total >= EDIT_PROGRESS_ESTIMATE_AFTER && writing >= 10
    ? Math.round(writing * (total - done) / done) : null;
  return { stage: input.stage, done, total, elapsedSeconds: Math.max(0, Math.round((input.nowMs - input.startedMs) / 1000)), remainingSeconds };
}
/** "4:05", "1:02:03". */
export function editExportClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds)), hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60, rest = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
/** "about 4 minutes left", "under a minute left". */
function remainingWords(seconds: number): string {
  if (seconds < 60) return "under a minute left";
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} minute${minutes === 1 ? "" : "s"} left`;
}
/** The line a running export shows: what it is doing, how far it has got, how long it has run, and, once known, how long is left. */
export function editExportProgressWords(progress: EditExportProgress): string {
  const elapsed = `${editExportClock(progress.elapsedSeconds)} so far`, count = (value: number) => value.toLocaleString("en-US");
  if (progress.stage === "checking") return `Checking the takes' bytes before writing: ${count(progress.done)} of ${count(progress.total)} · ${elapsed}`;
  if (progress.stage === "finishing") return `All ${count(progress.total)} frames written; checking the file · ${elapsed}`;
  const share = progress.total ? Math.floor(progress.done / progress.total * 100) : 0;
  return `Frame ${count(progress.done)} of ${count(progress.total)} written (${share} %) · ${elapsed} · ${progress.remainingSeconds === null ? "estimating the time left" : remainingWords(progress.remainingSeconds)}`;
}

/** The export being written now (exports run one at a time). `progress` is absent until the work reports any. */
export interface EditExportBusy { readonly projectId: string; readonly kind: EditExportKind; readonly startedAt: string; readonly progress?: EditExportProgress }
/** A master being written for this project now: the history entry it was pressed for and how far it has got. */
export interface EditMasterRunning { readonly entryId: string; readonly startedAt: string; readonly progress: EditExportProgress }
/** What the export panel reads: the finished exports, what is running, and what each press would write for the cut now. */
export interface EditExportReading {
  readonly exports: readonly EditExportRecord[];
  readonly busy: EditExportBusy | null;
  /** The master being written for this project, if one is (masters run outside the one-at-a-time gate above). */
  readonly master: EditMasterRunning | null;
  readonly cut: {
    readonly entryId: string;
    readonly revision: number;
    readonly preview: { readonly width: number; readonly height: number; readonly pictures: number; readonly proxiesReady: number; readonly estimate: string };
    readonly master: { readonly width: number; readonly height: number; readonly estimate: string };
    readonly interchange: { readonly files: number; readonly bytes: number; readonly estimate: string };
  } | null;
}
/** The project archive's contents and size, before the press. */
export interface EditArchiveReading {
  readonly files: number;
  readonly bytes: number;
  readonly takes: number;
  readonly receipts: number;
  readonly planning: number;
  readonly leftOut: readonly { readonly name: string; readonly why: string }[];
  readonly estimate: string;
}

/* ─────────────────────────────── the preview's size ─────────────────────────────── */

/** The preview's long side, in pixels. */
export const EDIT_PREVIEW_LONG_SIDE = 960;

/** The preview canvas: the sequence's aspect with its long side at 960 (never larger than the sequence), both sides even. */
export function editPreviewSize(width: number, height: number): { readonly width: number; readonly height: number; readonly scale: number } {
  const scale = Math.min(1, EDIT_PREVIEW_LONG_SIDE / Math.max(width, height));
  const even = (value: number) => Math.max(2, 2 * Math.round(value * scale / 2));
  return { width: even(width), height: even(height), scale };
}

/**
 * THE SAME CUT AT THE PREVIEW'S SIZE: the canvas and every placement scaled by one factor; timing, tracks, joins,
 * fades, gains and titles untouched (a title's layout is a share of the picture, so it lands where the master's does).
 * Placements are rounded to whole pixels, so a draft may sit up to half a pixel off the master's at its own scale.
 */
export function editPreviewSequence(sequence: EditSequence): EditSequence {
  const size = editPreviewSize(sequence.width, sequence.height);
  const sx = size.width / sequence.width, sy = size.height / sequence.height;
  const scaled = (box: EditTransform): EditTransform => ({ x: Math.round(box.x * sx), y: Math.round(box.y * sy),
    width: Math.max(1, Math.round(box.width * sx)), height: Math.max(1, Math.round(box.height * sy)) });
  return { ...sequence, width: size.width, height: size.height,
    instances: sequence.instances.map(instance => instance.transform ? { ...instance, transform: scaled(instance.transform) } : instance) };
}

/**
 * THE DRAFT SLATE: the word "Draft" and the cut's name in the top-left corner for the whole preview, burnt in by the same
 * libass pass as the titles, so a preview can never be mistaken for the master. Added to the title script (or a script
 * of its own when the cut has no titles).
 */
export function editDraftSlate(script: string | null, sequence: Pick<EditSequence, "width" | "height" | "fps" | "name">, durationFrames: number, label: string): string {
  /* Sized from the short side, so a vertical cut's slate stays one small line in its corner. */
  const short = Math.min(sequence.width, sequence.height), size = Math.max(10, Math.round(short * 0.034)), margin = Math.round(short * 0.03);
  const style = `Style: zb-draft,DejaVu Sans,${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H60000000,-1,0,0,0,100,100,0,0,3,${Math.max(2, Math.round(size * 0.3))},0,7,${margin},${margin},${margin},1`;
  const end = (() => { const cs = Math.floor((durationFrames * 100) / sequence.fps + 1e-9) + 1, h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; })();
  const words = label.replace(/[\\{}\r\n]/g, " ").slice(0, 120);
  const event = `Dialogue: 99,0:00:00.00,${end},zb-draft,,0,0,0,,{\\alpha&H30&}DRAFT · ${words}`;
  if (!script) {
    return ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${sequence.width}`, `PlayResY: ${sequence.height}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
      "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      style, "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", event, ""].join("\n");
  }
  const lines = script.split("\n"), styleAt = lines.findIndex(line => line.startsWith("[Events]"));
  if (styleAt < 0) throw new Error("The title script has no events section.");
  /* The style goes at the end of the styles block (the line before the blank line that closes it), the event last. */
  const out = [...lines.slice(0, styleAt - 1), style, ...lines.slice(styleAt - 1)];
  while (out.length && out[out.length - 1] === "") out.pop();
  return [...out, event, ""].join("\n");
}

/* ─────────────────────────────── aspect ─────────────────────────────── */

export const EDIT_ASPECTS: readonly { readonly id: AspectId; readonly label: string; readonly width: number; readonly height: number }[] = [
  { id: "16:9", label: "16:9 · widescreen", width: 1920, height: 1080 },
  { id: "9:16", label: "9:16 · vertical", width: 1080, height: 1920 },
  { id: "1:1", label: "1:1 · square", width: 1080, height: 1080 },
];

/** The aspect a canvas is, when it is one of the three; null for any other shape. */
export function editSequenceAspect(sequence: Pick<EditSequence, "width" | "height">): AspectId | null {
  return EDIT_ASPECTS.find(row => row.width * sequence.height === row.height * sequence.width)?.id ?? null;
}

/**
 * REFRAME THE SAME TAKES FOR ANOTHER ASPECT (spec §4.8 "Aspect"). Timing, sources, sound and titles do not change (a
 * title's layout is a share of the new picture); only picture placements do, and nothing is regenerated:
 *
 *  - A picture that FILLS the frame (no placement, or a box that covers the old canvas, as an earlier reframe leaves it)
 *    keeps its box's own shape, scaled to the smallest size that covers the new canvas, and keeps its pan: centred stays
 *    centred, a frame pushed to the left keeps the same share of what is hidden on the left. So a full-frame 16:9 take on
 *    9:16 fills the height and its middle shows, and going back gives the original placement exactly (the box is the
 *    whole canvas again and the placement is dropped); 9:16 to 1:1 frames as 16:9 to 1:1 would.
 *  - A picture-in-picture keeps its place as a share of the frame and its area as a share of the frame's area (never
 *    larger than the new frame), so it stays where the artist put it and comes back the same size.
 *
 * The artist moves a take's frame afterwards with its placement in the inspector. Refused (with the track named) when a
 * picture track that holds an instance is locked: reframing would change it.
 */
export function editReframeSequence(sequence: EditSequence, aspect: AspectId): EditSequence {
  const target = EDIT_ASPECTS.find(row => row.id === aspect);
  if (!target) throw new EditSequenceRefusalError("Choose 16:9, 9:16 or 1:1.");
  if (target.width === sequence.width && target.height === sequence.height) throw new EditSequenceRefusalError(`The cut is already ${aspect}.`);
  const tracks = new Map(sequence.tracks.map(track => [track.id, track]));
  const locked = sequence.instances.map(instance => tracks.get(instance.trackId)).find(track => track?.kind === "video" && track.locked);
  if (locked) throw new EditSequenceRefusalError(`Unlock ${locked.label} before reframing: its pictures would move.`);
  const W = sequence.width, H = sequence.height, W2 = target.width, H2 = target.height;
  const instances = sequence.instances.map(instance => {
    if (tracks.get(instance.trackId)?.kind !== "video") return instance;
    const box = instance.transform ?? { x: 0, y: 0, width: W, height: H };
    let x: number, y: number, width: number, height: number;
    if (box.x <= 0 && box.y <= 0 && box.x + box.width >= W && box.y + box.height >= H) {
      const scale = Math.max(W2 / box.width, H2 / box.height);
      width = box.width * scale; height = box.height * scale;
      const panX = box.width > W ? -box.x / (box.width - W) : 0.5, panY = box.height > H ? -box.y / (box.height - H) : 0.5;
      x = -(width - W2) * panX; y = -(height - H2) * panY;
    } else {
      const scale = Math.min(Math.sqrt((W2 * H2) / (W * H)), W2 / box.width, H2 / box.height);
      width = box.width * scale; height = box.height * scale;
      x = ((box.x + box.width / 2) / W) * W2 - width / 2; y = ((box.y + box.height / 2) / H) * H2 - height / 2;
    }
    /* `+ 0` turns a rounded -0 into 0. */
    const transform = { x: Math.round(x) + 0, y: Math.round(y) + 0, width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
    const { transform: _old, ...rest } = instance;
    return transform.x === 0 && transform.y === 0 && transform.width === W2 && transform.height === H2 ? rest : { ...rest, transform };
  });
  return { ...sequence, width: target.width, height: target.height, instances };
}

/* ─────────────────────────────── what a press costs ─────────────────────────────── */

/**
 * HOW LONG A PRESS MAY TAKE, said before it (spec §4.8; every export is a labelled press). Ceilings from the work's
 * size, not promises: the preview decodes and composites every layer of every frame on two threads; the interchange and
 * the archive copy bytes and hash them.
 */
export function editExportEstimate(kind: EditExportKind | "master", input: { readonly plan?: Pick<EditSequencePlan, "durationFrames" | "fps" | "width" | "height" | "tracks"> | null; readonly bytes?: number; readonly proxiesMissing?: number }): { readonly seconds: number; readonly words: string } {
  const seconds = (() => {
    if (kind === "archive" || kind === "interchange") return Math.ceil(5 + (input.bytes ?? 0) / (60 * 1024 * 1024));
    /* THE PREVIEW, measured on the Spark: Deep Core (2026-11-18, 23.4 s, four takes, a dissolve, three titles) took 55 s
       with its four proxies made first, through the graph before the lanes; take 2 of Four Seasons (2026-11-19, 3:00, 36
       takes) wrote in 93 s through the lane graph straight from the exact takes, where the graph before needed 0.35 s a
       frame to filter alone (about 25 minutes). A second and a half of work per second of film, plus 6 s for each proxy
       still to make, sits above both. */
    const plan = input.plan, film = plan ? plan.durationFrames / plan.fps : 0;
    if (kind === "preview") return Math.ceil(10 + film * 1.5 + (input.proxiesMissing ?? 0) * 6);
    /* THE MASTER, measured on the Spark with the lane graph (2026-11-19; take 2 of Four Seasons: 36 takes, 3:00, 1920 ×
       1080, x264 slower/16): the press checks every take twice before writing (41 s a round for the 36), then ffmpeg ran
       159 s, held to about 27 frames a second by x264 while the graph alone needed 86 s. Before the lane graph the same
       master took 55 minutes, which is why this used to grow with the clips. The ceiling sits about 1.5 times above the
       measurement: 3 s a take, and 20 frames a second at 1080p, scaled by the canvas. */
    if (!plan) return 30;
    const takes = new Set(plan.tracks.flatMap(row => row.entries.map(entry => entry.source.id))).size;
    return Math.ceil(30 + takes * 3 + plan.durationFrames * (plan.width * plan.height) / (1920 * 1080) / 20);
  })();
  const words = seconds < 60 ? `under ${seconds < 30 ? "half a minute" : "a minute"}` : seconds < 600 ? `up to ${Math.ceil(seconds / 60)} minutes` : `up to ${Math.round(seconds / 600) * 10} minutes`;
  return { seconds, words };
}

/** "412 MB", "1.3 GB", "86 kB". */
export function editExportBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

/* ─────────────────────────────── the archive's fence ─────────────────────────────── */

/**
 * NEVER IN AN ARCHIVE: the two local audit documents, secrets and keys, whatever their folder. A file is admitted only
 * when the project names it AND it resolves inside its ComfyUI root (`edit-export-server.ts`); this list is the second
 * fence, by name, so even a project record that names one of these never carries it out.
 */
export const EDIT_ARCHIVE_FORBIDDEN_NAMES: readonly string[] = Object.freeze(["CLAUDE_CLEAN_INSTALL_SOURCE_AUDIT.md", "GROK_DGX_INFRASTRUCTURE_RECOVERY_AUDIT.md"]);
const SECRET = /(^\.env($|\.)|\.pem$|\.key$|\.p12$|\.pfx$|^id_(rsa|ed25519|ecdsa|dsa)|credentials|secret|token|password|\.netrc$|\.npmrc$|\.pypirc$|\.htpasswd$|\.kdbx$)/i;
/** Why a file name may not enter an archive, or null when it may. */
export function editArchiveRefusal(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? name;
  if (EDIT_ARCHIVE_FORBIDDEN_NAMES.some(forbidden => forbidden.toLowerCase() === base.toLowerCase())) return "a local audit document";
  if (SECRET.test(base)) return "it looks like a secret or a key";
  return null;
}
/** Field names whose values are withheld from the archived project record. */
export const EDIT_ARCHIVE_SECRET_FIELD = /(secret|token|password|passphrase|api[-_]?key|credential|private[-_]?key)/i;
