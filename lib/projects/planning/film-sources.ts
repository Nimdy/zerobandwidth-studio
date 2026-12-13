import { MAX_VIDEO_SECONDS } from "@/lib/projects/presets";
import { projectBibleSha256 } from "@/lib/projects/project-bible";
import {
  FilmContractError, FILM_AMBIGUITY_CODES,
  type FilmAmbiguityV1, type FilmClockSourceV1, type FilmDialogueLineV1,
  type FilmDurationDeclarationV1, type FilmNotesV1, type FilmSceneV1, type FilmSourceField,
  type FilmSourceSpanV1, type FilmUnresolvedFinding, type FilmWordsSourceV1,
} from "./film-types";

const SOURCE_FIELDS = ["treatment", "brief"] as const;
const SHA = /^[0-9a-f]{64}$/;
const MAX_SCENES = 512;
const MAX_DIALOGUE_PER_SCENE = 4096;
function fail(message: string): never { throw new FilmContractError(message); }
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, names: readonly string[], label: string): void {
  if (Object.keys(row).length !== names.length || names.some((name) => !Object.hasOwn(row, name))) fail(`${label} has missing or unsupported fields.`);
}
function integer(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail(`${label} is out of range.`);
  return value;
}
function text(value: unknown, label: string, nonempty = false): string {
  if (typeof value !== "string" || (nonempty && !value.trim())) fail(`${label} must be ${nonempty ? "nonempty " : ""}text.`);
  // TextEncoder replaces lone surrogates. Reject them rather than claim those replacement bytes are exact source.
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++at);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail(`${label} contains an unpaired surrogate.`);
    } else if (code >= 0xdc00 && code <= 0xdfff) fail(`${label} contains an unpaired surrogate.`);
  }
  return value;
}
function hash(value: unknown, label: string): string {
  if (typeof value !== "string" || !SHA.test(value)) fail(`${label} must be a SHA-256.`);
  return value;
}
function array(value: unknown, label: string, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max) fail(`${label} must be an array of at most ${max} entries.`);
  for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index)) fail(`${label} has a missing array entry.`);
  return value;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function digest(value: unknown): string { return projectBibleSha256(JSON.stringify(value)); }

/** Matches the currently shipped Film/Visual no-song branch; omitted kind remains the legacy music lane. */
export function filmPlanningApplies(project: { readonly kind?: string; readonly song?: unknown }): boolean {
  return project.kind === "visual" && !project.song;
}
export function parseFilmWordsSource(value: unknown): FilmWordsSourceV1 {
  const row = object(value, "words source"); keys(row, ["version", "treatment", "brief"], "words source");
  if (row.version !== 1) fail("words source version must be 1.");
  return freeze({ version: 1, treatment: text(row.treatment, "treatment"), brief: text(row.brief, "brief") });
}
export function filmWordsSource(project: {
  readonly kind?: string; readonly song?: unknown; readonly treatment?: string; readonly brief?: string;
}): FilmWordsSourceV1 | null {
  return filmPlanningApplies(project) ? parseFilmWordsSource({ version: 1, treatment: project.treatment ?? "", brief: project.brief ?? "" }) : null;
}
export function parseFilmClockSource(value: unknown): FilmClockSourceV1 {
  const input = object(value, "clock source");
  const row: Record<string, unknown> = { ...input, targetDurationSeconds: input.targetDurationSeconds ?? null };
  keys(row, ["version", "fps", "targetDurationSeconds"], "clock source");
  if (row.version !== 1) fail("clock source version must be 1.");
  const target = row.targetDurationSeconds;
  if (target !== null && (typeof target !== "number" || !Number.isFinite(target) || target < 10 || target > MAX_VIDEO_SECONDS)) fail(`target duration must be null or 10–${MAX_VIDEO_SECONDS} seconds.`);
  return freeze({ version: 1, fps: integer(row.fps, "FPS", 1, 60), targetDurationSeconds: target });
}
export function filmClockSource(project: { readonly kind?: string; readonly song?: unknown; readonly fps: number; readonly targetDurationSeconds?: number | null }): FilmClockSourceV1 | null {
  return filmPlanningApplies(project) ? parseFilmClockSource({ version: 1, fps: project.fps, targetDurationSeconds: project.targetDurationSeconds ?? null }) : null;
}
/** Digests reconstruct a known key order. They do not alter text or include the other source's clock/words. */
export function filmWordsSourceSha256(value: FilmWordsSourceV1): string { return digest(parseFilmWordsSource(value)); }
export function filmClockSourceSha256(value: FilmClockSourceV1): string { return digest(parseFilmClockSource(value)); }
function boundary(source: string, at: number): boolean {
  if (at === 0 || at === source.length) return true;
  const before = source.charCodeAt(at - 1), after = source.charCodeAt(at);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}
export function createFilmSourceSpan(source: FilmWordsSourceV1, field: FilmSourceField, start: number, end: number): FilmSourceSpanV1 {
  const checked = parseFilmWordsSource(source);
  if (!(SOURCE_FIELDS as readonly string[]).includes(field)) fail("span field is unknown.");
  const raw = checked[field];
  integer(start, "span start", 0, raw.length); integer(end, "span end", 0, raw.length);
  if (end <= start) fail("span must contain source text.");
  if (!boundary(raw, start) || !boundary(raw, end)) fail("span splits a surrogate pair.");
  return freeze({ field, sourceSha256: projectBibleSha256(raw), start, end, textSha256: projectBibleSha256(raw.slice(start, end)) });
}
export function parseFilmSourceSpan(value: unknown, source: FilmWordsSourceV1): FilmSourceSpanV1 {
  const row = object(value, "span"); keys(row, ["field", "sourceSha256", "start", "end", "textSha256"], "span");
  if (!(SOURCE_FIELDS as readonly unknown[]).includes(row.field)) fail("span field is unknown.");
  const expected = createFilmSourceSpan(source, row.field as FilmSourceField, integer(row.start, "span start"), integer(row.end, "span end"));
  if (hash(row.sourceSha256, "span source SHA") !== expected.sourceSha256 || hash(row.textSha256, "span text SHA") !== expected.textSha256) fail("span does not match the exact source bytes.");
  return expected;
}
export function filmSpanText(source: FilmWordsSourceV1, value: FilmSourceSpanV1): string {
  const span = parseFilmSourceSpan(value, source);
  return source[span.field].slice(span.start, span.end);
}
function inside(child: FilmSourceSpanV1, parent: FilmSourceSpanV1, label: string): void {
  if (child.field !== parent.field || child.sourceSha256 !== parent.sourceSha256 || child.start < parent.start || child.end > parent.end) fail(`${label} lies outside its scene/citation.`);
}
export interface FilmDialogueInput {
  readonly speaker: FilmSourceSpanV1 | null;
  readonly spoken: FilmSourceSpanV1;
  readonly characterId: string | null;
}
export interface FilmSceneInput {
  readonly source: FilmSourceSpanV1;
  readonly heading: FilmSourceSpanV1 | null;
  readonly duration: FilmDurationDeclarationV1 | null;
  readonly dialogue: readonly FilmDialogueInput[];
}
/** A proposed scene-duration reading, with the numeric token and seconds unit verified in raw source.
 * This does not establish the sentence's creative meaning or turn an approximation/range into a duration. */
export function createFilmDurationDeclaration(source: FilmWordsSourceV1, value: FilmSourceSpanV1, contextValue: FilmSourceSpanV1): FilmDurationDeclarationV1 {
  const literal = parseFilmSourceSpan(value, source), context = parseFilmSourceSpan(contextValue, source);
  inside(literal, context, "duration literal");
  const exact = filmSpanText(source, literal), raw = source[literal.field];
  if (exact.length > 64 || !/^[0-9]+(?:\.[0-9]+)?$/.test(exact) || !/[1-9]/.test(exact)) fail("duration literal must be an exact positive decimal; missing, zero and ranges remain unresolved.");
  if (literal.start > 0 && /[\p{L}\p{N}_.+\/−-]/u.test(raw[literal.start - 1])) fail("duration literal must cite the whole decimal token.");
  const unit = /^[ \t]*(?:seconds?|secs?|s)(?![\p{L}\p{N}_])/iu.exec(raw.slice(literal.end));
  if (!unit || literal.end + unit[0].length > context.end) fail("duration context must include a literal seconds unit immediately after its value; other units remain unresolved.");
  const lineStart = Math.max(raw.lastIndexOf('\n', literal.start - 1), raw.lastIndexOf('\r', literal.start - 1)) + 1;
  let lineEnd = literal.end + unit[0].length;
  while (lineEnd < raw.length && raw[lineEnd] !== '\n' && raw[lineEnd] !== '\r') lineEnd++;
  const before = raw.slice(lineStart, literal.start), after = raw.slice(literal.end + unit[0].length, lineEnd);
  // Inspect the source around the citation, not only the model-selected context: a quote of
  // "25 seconds" from "20–25 seconds" cannot hide the lower endpoint.
  const join = String.raw`(?:[-–—±]|\+\s*\/\s*-|\b(?:to|through|until|and|or)\b)`;
  const number = String.raw`[0-9]+(?:\.[0-9]+)?`;
  const seconds = String.raw`(?:seconds?|secs?|s)`;
  if (new RegExp(number + String.raw`[ \t]*(?:` + seconds + String.raw`[ \t]*)?` + join + String.raw`[ \t]*$`, 'i').test(before)
    || new RegExp(String.raw`^[ \t]*` + join + String.raw`[ \t]*` + number, 'i').test(after)
    || /(?:[<>≤≥≈~±]|\b(?:about|approximately|roughly|around|under|over|between|from|least|most|to))\s*$/i.test(before)) {
    fail("duration range or approximation remains unresolved; do not select one endpoint.");
  }
  return freeze({ value: literal, context, unit: "seconds" });
}
function duration(value: unknown, source: FilmWordsSourceV1, scene: FilmSourceSpanV1): FilmDurationDeclarationV1 | null {
  if (value === null) return null;
  const row = object(value, "duration"); keys(row, ["value", "context", "unit"], "duration");
  if (row.unit !== "seconds") fail("duration unit must be seconds; other units need an explicit interpretation.");
  const context = parseFilmSourceSpan(row.context, source);
  inside(context, scene, "duration context");
  return createFilmDurationDeclaration(source, row.value as FilmSourceSpanV1, context);
}
function dialogue(value: unknown, source: FilmWordsSourceV1, scene: FilmSourceSpanV1, sceneId: string): FilmDialogueLineV1 {
  const row = object(value, "dialogue input"); keys(row, ["speaker", "spoken", "characterId"], "dialogue input");
  const spoken = parseFilmSourceSpan(row.spoken, source); inside(spoken, scene, "spoken line");
  const speaker = row.speaker === null ? null : parseFilmSourceSpan(row.speaker, source);
  if (speaker) { inside(speaker, scene, "speaker cue"); if (speaker.end > spoken.start) fail("speaker cue must precede its spoken line without overlap."); }
  const characterId = row.characterId === null ? null : text(row.characterId, "character id", true);
  const identity = { sceneId, spoken: [spoken.start - scene.start, spoken.end - scene.start, spoken.textSha256],
    speaker: speaker ? [speaker.start - scene.start, speaker.end - scene.start, speaker.textSha256] : null };
  return freeze({ id: `line-${digest(identity)}`, sceneId, speaker, speakerText: speaker ? filmSpanText(source, speaker) : null,
    spoken, text: filmSpanText(source, spoken), characterId });
}
/** IDs survive moving an unchanged scene. An earlier identical scene insertion changes duplicate ordinals. */
export function createFilmScenes(source: FilmWordsSourceV1, inputs: readonly FilmSceneInput[]): readonly FilmSceneV1[] {
  const checked = parseFilmWordsSource(source);
  const rows = array(inputs, "scenes", MAX_SCENES);
  const occurrences = new Map<string, number>();
  const priorEnds = new Map<FilmSourceField, number>();
  const scenes = rows.map((value, order) => {
    const row = object(value, "scene input"); keys(row, ["source", "heading", "duration", "dialogue"], "scene input");
    const span = parseFilmSourceSpan(row.source, checked);
    if (span.start < (priorEnds.get(span.field) ?? 0)) fail("scenes overlap or run backwards in their source field.");
    priorEnds.set(span.field, span.end);
    const key = `${span.field}:${span.textSha256}`;
    const occurrence = (occurrences.get(key) ?? 0) + 1; occurrences.set(key, occurrence);
    const id = `scene-${digest({ field: span.field, textSha256: span.textSha256 })}-${occurrence}`;
    const heading = row.heading === null ? null : parseFilmSourceSpan(row.heading, checked);
    if (heading) inside(heading, span, "scene heading");
    const lines = array(row.dialogue, "dialogue", MAX_DIALOGUE_PER_SCENE).map((line) => dialogue(line, checked, span, id));
    for (let index = 1; index < lines.length; index++) if (lines[index].spoken.start < lines[index - 1].spoken.end) fail("spoken lines overlap or run backwards in source order.");
    return { id, order, source: span, heading, duration: duration(row.duration, checked, span), dialogue: lines };
  });
  return freeze(scenes);
}
export interface FilmAmbiguityInput { readonly code: FilmAmbiguityV1["code"]; readonly reason: string; readonly spans: readonly FilmSourceSpanV1[] }
export function createFilmAmbiguity(source: FilmWordsSourceV1, input: FilmAmbiguityInput): FilmAmbiguityV1 {
  const row = object(input, "ambiguity input"); keys(row, ["code", "reason", "spans"], "ambiguity input");
  if (!(FILM_AMBIGUITY_CODES as readonly unknown[]).includes(row.code)) fail("ambiguity code is unknown.");
  const code = row.code as FilmAmbiguityV1["code"], reason = text(row.reason, "ambiguity reason", true);
  const spans = array(row.spans, "ambiguity spans", 64).map((span) => parseFilmSourceSpan(span, source));
  if (!spans.length) fail("an explicit ambiguity must cite source text.");
  return freeze({ id: `ambiguity-${digest({ code, spans, reason })}`, status: "unresolved", code, reason, spans });
}
export function createFilmNotes(source: FilmWordsSourceV1, scenes: readonly FilmSceneInput[], ambiguities: readonly FilmAmbiguityInput[] = []): FilmNotesV1 {
  const checked = parseFilmWordsSource(source);
  const pending = array(ambiguities, "ambiguities", 4096).map((entry) => createFilmAmbiguity(checked, entry as FilmAmbiguityInput));
  if (new Set(pending.map((entry) => entry.id)).size !== pending.length) fail("ambiguities repeat the same unresolved entry.");
  return freeze({ version: 1, source: checked, sourceSha256: filmWordsSourceSha256(checked), scenes: createFilmScenes(checked, scenes), ambiguities: pending });
}
/** Reconstruct derived text/IDs instead of trusting stored copies. Historical source snapshots remain self-contained. */
export function parseFilmNotes(value: unknown): FilmNotesV1 {
  const row = object(value, "notes"); keys(row, ["version", "source", "sourceSha256", "scenes", "ambiguities"], "notes");
  if (row.version !== 1) fail("notes version must be 1.");
  const source = parseFilmWordsSource(row.source);
  if (hash(row.sourceSha256, "notes source SHA") !== filmWordsSourceSha256(source)) fail("notes source SHA changed.");
  const storedScenes = array(row.scenes, "scenes", MAX_SCENES);
  const sceneInputs = storedScenes.map((value) => {
    const scene = object(value, "stored scene"); keys(scene, ["id", "order", "source", "heading", "duration", "dialogue"], "stored scene");
    const dialogueInputs = array(scene.dialogue, "stored dialogue", MAX_DIALOGUE_PER_SCENE).map((value) => {
      const line = object(value, "stored line"); keys(line, ["id", "sceneId", "speaker", "speakerText", "spoken", "text", "characterId"], "stored line");
      return { speaker: line.speaker, spoken: line.spoken, characterId: line.characterId } as FilmDialogueInput;
    });
    return { source: scene.source, heading: scene.heading, duration: scene.duration, dialogue: dialogueInputs } as FilmSceneInput;
  });
  const scenes = createFilmScenes(source, sceneInputs);
  for (let index = 0; index < scenes.length; index++) {
    const stored = object(storedScenes[index], "stored scene"), expected = scenes[index];
    if (stored.id !== expected.id || stored.order !== expected.order) fail("stored scene identity/order changed.");
    const lines = stored.dialogue as unknown[];
    for (let line = 0; line < expected.dialogue.length; line++) {
      const actual = object(lines[line], "stored line"), want = expected.dialogue[line];
      if (actual.id !== want.id || actual.sceneId !== want.sceneId || actual.text !== want.text || actual.speakerText !== want.speakerText) fail("stored dialogue identity or exact text changed.");
    }
  }
  const ambiguities = array(row.ambiguities, "ambiguities", 4096).map((value) => {
    const item = object(value, "stored ambiguity"); keys(item, ["id", "status", "code", "reason", "spans"], "stored ambiguity");
    const expected = createFilmAmbiguity(source, { code: item.code, reason: item.reason, spans: item.spans } as FilmAmbiguityInput);
    if (item.status !== "unresolved" || item.id !== expected.id) fail("stored ambiguity identity/status changed.");
    return expected;
  });
  if (new Set(ambiguities.map((entry) => entry.id)).size !== ambiguities.length) fail("ambiguities repeat the same unresolved entry.");
  return freeze({ version: 1, source, sourceSha256: filmWordsSourceSha256(source), scenes, ambiguities });
}
/** Structural unresolved states remain visible; this is not a claim to have discovered every dialogue turn. */
export function filmNotesUnresolved(value: FilmNotesV1): readonly FilmUnresolvedFinding[] {
  const notes = parseFilmNotes(value);
  const findings: FilmUnresolvedFinding[] = notes.ambiguities.map((entry) => ({ code: entry.code, sceneId: null, lineId: null, reason: entry.reason, spans: entry.spans }));
  if (!notes.scenes.length) findings.push({ code: "no-scenes", sceneId: null, lineId: null, reason: "No scene reading is recorded.", spans: [] });
  for (const scene of notes.scenes) {
    if (!scene.heading) findings.push({ code: "scene-heading-unresolved", sceneId: scene.id, lineId: null, reason: "No scene heading is assigned.", spans: [scene.source] });
    if (!scene.duration) findings.push({ code: "duration-unresolved", sceneId: scene.id, lineId: null, reason: "No stated duration is assigned; timing still needs an explicit proposal or artist value.", spans: [scene.source] });
    for (const line of scene.dialogue) if (!line.speaker) findings.push({ code: "speaker-unresolved", sceneId: scene.id, lineId: line.id, reason: "No source speaker cue is assigned; a character binding does not supply one.", spans: [line.spoken] });
  }
  return freeze(findings);
}
