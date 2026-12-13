/**
 * TITLES, LOWER THIRDS, END CARDS AND CAPTIONS (P6, spec §4.6). Text the artist typed, drawn over the picture: by the
 * preview on its canvas and by the export through libass, from ONE layout here, so a title sits in the same place, at
 * the same size and in the same colour in both. The words go into the export's subtitle script and nowhere else: no
 * prompt, no render request, no Run ever reads them.
 *
 * Timing is frame-exact in both: a title is on at output frame `startFrame` and off at `startFrame + durationFrames`.
 * libass keeps time in centiseconds, so each edge is written as floor(t·100) of its frame's time, which falls after the
 * previous frame and at or before this one at any rate up to 100 fps (tests/edit-sequence-titles.test.mjs renders it).
 *
 * Pure and client-safe.
 */
import type { EditSequence, EditSequenceCommand, EditSequencePlan, EditTitle, EditTitleKind } from "./edit-sequence";
import { editActiveTrackIds, editTitleSpans } from "./edit-sequence";
import type { Shot, Voice } from "./types";

/**
 * CAPTIONS FROM VOICED LINES (spec §4.6): one caption per clip on the picture spine whose take SPEAKS its shot's line (the
 * take's Run is one the line was admitted with, so a take rendered before the line, whose sound the model invented, is
 * never captioned), in the words the Voice Library sample records, from where the line starts in the take for as long as
 * the sample lasts, inside the part of the take the cut plays, anchored so it travels with its clip. A line already
 * captioned on that clip is left alone. Nothing is guessed: a sample with no recorded words is reported, not transcribed.
 */
export interface EditCaptionRow {
  readonly instanceId: string;
  readonly label: string;
  readonly status: "add" | "captioned" | "no words" | "not this take" | "outside the cut";
  readonly text?: string;
}
export function editCaptionBatch(sequence: EditSequence, plan: EditSequencePlan, spineTrackId: string | null, shots: readonly Pick<Shot, "id" | "index" | "label" | "voiceLine">[],
  voices: readonly Pick<Voice, "id" | "text" | "durationSec">[], options: { readonly trackId: string; readonly color: string; readonly newId: () => string }): { readonly rows: readonly EditCaptionRow[]; readonly commands: EditSequenceCommand[] } {
  const rows: EditCaptionRow[] = [], commands: EditSequenceCommand[] = [];
  for (const entry of plan.tracks.find(row => row.track.id === spineTrackId)?.entries ?? []) {
    const shot = entry.source.shotId ? shots.find(row => row.id === entry.source.shotId) : undefined, line = shot?.voiceLine;
    if (!shot || !line) continue;
    const label = `${String(shot.index).padStart(2, "0")} ${shot.label}`, base = { instanceId: entry.instance.id, label };
    if (!entry.source.clipRunId || !line.runIds.includes(entry.source.clipRunId)) { rows.push({ ...base, status: "not this take" }); continue; }
    const voice = voices.find(row => row.id === line.voiceId), text = voice?.text?.trim();
    if (!voice || !text) { rows.push({ ...base, status: "no words" }); continue; }
    if ((sequence.titles ?? []).some(row => row.kind === "caption" && row.line?.shotId === shot.id && row.line.voiceId === voice.id && row.anchor?.instanceId === entry.instance.id)) {
      rows.push({ ...base, status: "captioned", text }); continue;
    }
    const native = entry.source.fpsDenominator / entry.source.fpsNumerator;
    const begins = entry.startFrame + Math.round((line.offsetSeconds - entry.instance.inFrame * native) * plan.fps);
    const start = Math.max(entry.startFrame, begins), end = Math.min(entry.endFrame, begins + Math.max(1, Math.round(voice.durationSec * plan.fps)));
    if (end <= start) { rows.push({ ...base, status: "outside the cut", text }); continue; }
    rows.push({ ...base, status: "add", text });
    commands.push({ kind: "title", title: { id: options.newId(), kind: "caption", trackId: options.trackId, text, startFrame: start, durationFrames: end - start, color: options.color,
      anchor: { instanceId: entry.instance.id, offsetFrames: start - entry.startFrame }, line: { shotId: shot.id, voiceId: voice.id } } });
  }
  return { rows, commands };
}

/** The face both sides draw with. The export resolves it through fontconfig (and `fontsdir` when present). */
export const EDIT_TITLE_FONT = "DejaVu Sans";
export const EDIT_TITLE_FONT_STACK = `"DejaVu Sans", "Verdana", "Helvetica Neue", Arial, sans-serif`;

export interface EditTitleStyle {
  readonly label: string;
  /** Font size as a share of the picture's height. */
  readonly size: number;
  readonly bold: boolean;
  /** Where the block sits: horizontal (left, centre) and vertical (middle, bottom). */
  readonly align: "left" | "center";
  readonly valign: "middle" | "bottom";
  /** Margins as shares of the picture's width and height. */
  readonly marginX: number;
  readonly marginY: number;
  /** A dark outline for legibility over any picture, as a share of the font size (0: none). */
  readonly outline: number;
  /** Seconds the kind lasts when it is first made. */
  readonly seconds: number;
}
export const EDIT_TITLE_STYLES: Readonly<Record<EditTitleKind, EditTitleStyle>> = {
  title: { label: "Title", size: 0.075, bold: true, align: "center", valign: "middle", marginX: 0.08, marginY: 0.08, outline: 0, seconds: 3 },
  "lower-third": { label: "Lower third", size: 0.042, bold: true, align: "left", valign: "bottom", marginX: 0.07, marginY: 0.12, outline: 0, seconds: 4 },
  "end-card": { label: "End card", size: 0.06, bold: true, align: "center", valign: "middle", marginX: 0.1, marginY: 0.1, outline: 0, seconds: 4 },
  caption: { label: "Caption", size: 0.044, bold: false, align: "center", valign: "bottom", marginX: 0.1, marginY: 0.06, outline: 0.08, seconds: 2 },
};

/** A title's layout on a picture of this size, in that picture's pixels. */
export function editTitleLayout(kind: EditTitleKind, width: number, height: number) {
  const style = EDIT_TITLE_STYLES[kind], fontSize = Math.max(8, Math.round(style.size * height));
  return { style, fontSize, lineHeight: Math.round(fontSize * 1.2), marginX: Math.round(style.marginX * width), marginY: Math.round(style.marginY * height),
    maxWidth: Math.max(1, width - 2 * Math.round(style.marginX * width)), padding: Math.round(fontSize * 0.35), outline: Math.round(style.outline * fontSize) };
}

/** How opaque a title is at an output frame: 0 outside it, linear fades at both ends. */
export function editTitleOpacity(span: { readonly title: EditTitle; readonly startFrame: number; readonly endFrame: number }, frame: number): number {
  if (frame < span.startFrame || frame >= span.endFrame) return 0;
  const fade = span.title.fadeFrames ?? 0;
  if (!fade) return 1;
  return Math.max(0, Math.min(1, (frame - span.startFrame + 1) / fade, (span.endFrame - frame) / fade));
}

/** The titles visible at an output frame, bottom first: by their track's order, then as listed. Muted tracks hide theirs. */
export function editTitlesAt(sequence: Pick<EditSequence, "titles" | "instances" | "tracks">, frame: number) {
  const active = editActiveTrackIds(sequence.tracks), order = new Map(sequence.tracks.map(track => [track.id, track.order]));
  return editTitleSpans(sequence).filter(span => active.has(span.title.trackId) && frame >= span.startFrame && frame < span.endFrame)
    .map((span, index) => ({ ...span, index, opacity: editTitleOpacity(span, frame) }))
    .sort((a, b) => (order.get(a.title.trackId) ?? 0) - (order.get(b.title.trackId) ?? 0) || a.index - b.index);
}

/** `#rrggbb` to libass's `&HAABBGGRR` (alpha 00 is opaque). */
export function editAssColour(hex: string, alpha = 0): string {
  const value = hex.replace("#", "").toUpperCase();
  return `&H${alpha.toString(16).toUpperCase().padStart(2, "0")}${value.slice(4, 6)}${value.slice(2, 4)}${value.slice(0, 2)}`;
}
/** libass time for an output frame's edge: floor(t·100) centiseconds, written H:MM:SS.cc. */
export function editAssTime(frame: number, fps: number): string {
  const cs = Math.floor((frame * 100) / fps + 1e-9), h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}
/** The artist's words as libass text: a backslash and braces stay literal (never an override), a line break is \N. */
export function editAssText(text: string): string {
  return text.replace(/\\/g, "\\⁠").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
}
const ALIGN: Readonly<Record<string, number>> = { "left:bottom": 1, "center:bottom": 2, "left:middle": 4, "center:middle": 5 };

/**
 * The subtitle script the export burns in: one style per kind and one event per title on an active track, in the order
 * the preview draws them (later events are drawn over earlier ones on the same layer). Null when there is nothing to draw.
 */
export function editTitleScript(sequence: Pick<EditSequence, "titles" | "instances" | "tracks" | "width" | "height" | "fps">): string | null {
  const active = editActiveTrackIds(sequence.tracks), order = new Map(sequence.tracks.map(track => [track.id, track.order]));
  const spans = editTitleSpans(sequence).map((span, index) => ({ ...span, index })).filter(span => active.has(span.title.trackId))
    .sort((a, b) => (order.get(a.title.trackId) ?? 0) - (order.get(b.title.trackId) ?? 0) || a.index - b.index);
  if (!spans.length) return null;
  const styles = (Object.keys(EDIT_TITLE_STYLES) as EditTitleKind[]).map(kind => {
    const layout = editTitleLayout(kind, sequence.width, sequence.height), style = layout.style;
    return `Style: ${kind},${EDIT_TITLE_FONT},${layout.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,${style.bold ? -1 : 0},0,0,0,100,100,0,0,1,${layout.outline},0,`
      + `${ALIGN[`${style.align}:${style.valign}`]},${layout.marginX},${layout.marginX},${layout.marginY},1`;
  });
  const events = spans.map((span, layer) => {
    const title = span.title;
    const fadeMs = title.fadeFrames ? Math.round((title.fadeFrames * 1000) / sequence.fps) : 0;
    /* A box is the "-box" style's opaque-box border (BorderStyle 3), drawn in the outline colour. */
    const colour = (hex: string) => `&H${editAssColour(hex).slice(4)}&`;
    const tags = `{\\1c${colour(title.color)}${title.background ? `\\3c${colour(title.background)}` : ""}${fadeMs ? `\\fad(${fadeMs},${fadeMs})` : ""}}`;
    return `Dialogue: ${layer},${editAssTime(span.startFrame, sequence.fps)},${editAssTime(span.endFrame, sequence.fps)},${title.kind}${title.background ? "-box" : ""},,0,0,0,,${tags}${editAssText(title.text)}`;
  });
  /* The boxed variants: the same style with BorderStyle 3 (an opaque box in the outline colour). */
  const boxed = (Object.keys(EDIT_TITLE_STYLES) as EditTitleKind[]).map(kind => {
    const layout = editTitleLayout(kind, sequence.width, sequence.height), style = layout.style;
    return `Style: ${kind}-box,${EDIT_TITLE_FONT},${layout.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,${style.bold ? -1 : 0},0,0,0,100,100,0,0,3,${layout.padding},0,`
      + `${ALIGN[`${style.align}:${style.valign}`]},${layout.marginX},${layout.marginX},${layout.marginY},1`;
  });
  return ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${sequence.width}`, `PlayResY: ${sequence.height}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...styles, ...boxed, "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...events, ""].join("\n");
}

/** The picture track titles go on: the first picture track above the spine (V2), else the spine itself. */
export function editTitleTrackId(sequence: Pick<EditSequence, "tracks">): string | null {
  const pictures = sequence.tracks.filter(track => track.kind === "video").sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return pictures[1]?.id ?? pictures[0]?.id ?? null;
}

/** The look palette's colours a title may use, else plain white and black (spec §4.6). */
export interface EditTitleSwatch { readonly name: string; readonly hex: string; readonly role: string }
export const EDIT_TITLE_PLAIN: readonly EditTitleSwatch[] = [{ name: "White", hex: "#FFFFFF", role: "plain" }, { name: "Black", hex: "#000000", role: "plain" }];
interface LookArtifact { readonly kind: string; readonly status: string; readonly stale?: boolean; readonly version: number; readonly content: unknown }
/**
 * The ACCEPTED Film look's chosen palette, each colour once (read from the Director's artifacts, never a draft). Empty when
 * the film has no accepted look: the caller offers plain white and black and says so.
 */
export function editLookPalette(artifacts: readonly LookArtifact[] | undefined): EditTitleSwatch[] {
  const look = [...artifacts ?? []].filter(row => row.kind === "film.look" && row.status === "accepted" && !row.stale).sort((a, b) => b.version - a.version)[0];
  const content = look?.content as { chosen?: unknown; pitches?: unknown } | undefined;
  if (!content || typeof content.chosen !== "string" || !Array.isArray(content.pitches)) return [];
  const pitch = content.pitches.find(row => row && typeof row === "object" && (row as { letter?: unknown }).letter === content.chosen) as { palette?: unknown } | undefined;
  const seen = new Set<string>(), out: EditTitleSwatch[] = [];
  for (const row of Array.isArray(pitch?.palette) ? pitch!.palette as unknown[] : []) {
    const colour = row as { name?: unknown; hex?: unknown; role?: unknown };
    if (typeof colour?.hex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(colour.hex) || seen.has(colour.hex.toUpperCase())) continue;
    seen.add(colour.hex.toUpperCase());
    out.push({ name: typeof colour.name === "string" ? colour.name : colour.hex, hex: colour.hex.toUpperCase(), role: typeof colour.role === "string" ? colour.role : "" });
  }
  return out;
}
/** Relative luminance, to pick a readable box for a colour. */
export function editTitleLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
