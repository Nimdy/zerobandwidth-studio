/**
 * Parse a producer storyboard (like the "Closer Than Air" doc) into structured
 * shots with compiled prompts. Client-safe + pure so it can be unit-reasoned
 * and reused on both sides. Heuristic (no LLM) — tuned for the common
 * "## MM:SS–MM:SS — Title" timeline format with Camera:/Mood: lines and a
 * Color Arc / Visual Style / Recurring Motifs header set.
 */
import type { Energy, ShotMethod } from "./types";
/*
 * ONE ceiling for both storyboard paths.
 *
 * The Scene Builder plans a scene as one take unless the model horizon forces a
 * cut (#61). This importer used `MAX_SCENE_SECONDS` (10), so the same song
 * described two ways produced two different shot counts -- the same
 * two-controls-disagree shape as the reorder arrows. `.target` is what a machine
 * may choose on the producer's behalf; `.max` is the 20s horizon a producer may
 * reach by hand, and an importer is a machine.
 */
import { sceneBuilderTakeBudget } from "./scene-builder-take-budget";
import { LTX_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import {
  storyboardShotDirection,
  type ShotDirectionV1,
} from "./shot-direction";
import {
  STORYBOARD_MAX_BEAT_CHARS,
  STORYBOARD_MAX_MOTION_CHARS,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
} from "./storyboard-board-types";

export interface StoryboardShot {
  label: string;
  sectionLabel: string;
  start: number; // seconds
  end: number;
  energy: Energy;
  method: ShotMethod;
  /** Whether a person appears at all. Named cast implies it; prose can imply it alone. */
  featuresCharacter: boolean;
  /**
   * The library characters this shot NAMES, in the order they appear.
   *
   * The importer used to answer only "is somebody in this" -- a pronoun regex
   * over the prose -- and it was wrong in both directions on a real storyboard:
   * "Geometric pressure crystallizes Zero's masculine wisp form" read as nobody,
   * while a row saying "a center before a body" read as somebody. Worse, a
   * boolean cannot say WHO, so 24 imported shots arrived uncast and a producer
   * cast them by hand 24 times over.
   *
   * Matching is by NAME against the project's own library, so it can only ever
   * name a character that already exists and is already hash-bound.
   */
  castMemberIds: string[];
  /** 1-based scene this shot belongs to (from `# Scene N` headings). */
  sceneNumber?: number;
  scene: string;
  camera: string;
  /** Deliberately empty: imported direction is planning evidence, not a render binding. */
  cameraMove: string;
  mood: string;
  /** Planning intent only. Render Recipes must ignore this field. */
  direction: ShotDirectionV1;
  /** The KEYFRAME text. `Shot.prompt`. */
  prompt: string;
  /**
   * The CLIP text. `Shot.motionPrompt`, and null when the source has nothing to
   * put in it.
   *
   * A shot needs TWO prompts and one field cannot serve both: measured on the
   * sheet lane, a clip prompt naming a person the keyframe lane renders as a
   * stranger scored `identity_anchor` 0.218 -- below the 0.343 stranger floor --
   * and splitting the same shot into two fields moved it to 0.524. The heading
   * form has only one body of prose, so it leaves this null and the clip falls
   * back to the keyframe text. A TABLE with its own motion column does not, and
   * dropping that column would throw away the exact distinction the renderer
   * needs.
   */
  motionPrompt: string | null;
}

export interface ParsedStoryboard {
  concept: string;
  visualStyle: string;
  colorArc: { start: number; end: number; text: string }[];
  motifs: string[];
  shots: StoryboardShot[];
  /**
   * Things the producer needs told about their own document.
   *
   * A parser that reads 132 authored rows and returns nothing has to SAY so; the
   * failure this exists for is the quiet one, where a real storyboard produces an
   * empty result and the app looks broken rather than unfamiliar.
   */
  warnings: string[];
  /**
   * EVERY BLOCK LONGER THAN A PANEL HOLDS (#151), named with the field, its
   * length and the limit. The parser used to cut a cell at 900 characters, a
   * composed prompt at 1,000, the art direction at 400 and the concept at 600,
   * and said nothing; now it cuts nothing and reports instead. The import
   * route refuses the whole paste while this is non-empty -- before any panel
   * is written or replaced -- and the preview shows the list, so the producer
   * shortens the named rows in their own document rather than finding their
   * words ended early on the board.
   */
  tooLong: StoryboardImportTooLong[];
}

/** One imported block whose text is longer than the panel field it would become. */
export interface StoryboardImportTooLong {
  readonly label: string;
  readonly field: "title" | "words" | "motion";
  readonly length: number;
  readonly limit: number;
}

const DASH = "[–—-]+"; // en/em dash or hyphen(s)
const TIME = "(\\d{1,2}:\\d{2})";

function parseTime(s: string): number {
  const [m, sec] = s.split(":").map(Number);
  return (m || 0) * 60 + (sec || 0);
}

function clean(s: string): string {
  return s
    .replace(/[*_#>`]/g, "")
    .replace(/["""'']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Text under a `#`/`##` heading matching `re`, up to the next heading/hr. */
function sectionText(doc: string, re: RegExp): string {
  const m = doc.match(re);
  if (!m) return "";
  const start = m.index! + m[0].length;
  const rest = doc.slice(start);
  const end = rest.search(/\n#{1,2}\s|\n---/);
  return (end === -1 ? rest : rest.slice(0, end)).trim();
}

function inferEnergy(text: string): Energy {
  const t = text.toLowerCase();
  if (/final chorus|drop|peak|payoff|euphoric|biggest|climax|celebration/.test(t)) return "peak";
  if (/chorus|build|pre-chorus|lift|release|rising/.test(t)) return "high";
  if (/intro|outro|verse|reset|dip|breakdown|bridge|resolve|calm|quiet/.test(t)) return "low";
  return "medium";
}

function inferMethod(_text: string): ShotMethod {
  /*
   * ALWAYS "motion". This matched /sings?|singing|performance|lip-sync|.../ and
   * returned "lipsync" for a performance shot.
   *
   * That minted a Shot that cannot render. Lip-sync ran on WAN 2.2 S2V, whose
   * template was deleted in ab87ed5, and admission refuses the method at
   * `render-job-server.ts` under `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED = false`.
   * So a producer importing a board that said "she sings to camera" got a shot
   * that looked normal and 409'd on Generate.
   *
   * `bridgeStoryboardShots` below forced "motion" only when `!ctx.hasAudio`, so
   * a music-video project WITH a track slipped straight through. Its two sibling
   * importers — `song-storyboard.ts:190` and `store.ts:1050` — already hard-code
   * "motion" with a comment describing exactly this failure; this one was missed.
   *
   * `ShotMethod` keeps its "lipsync" member deliberately: it is hashed into the
   * project-keyframe and LTX reference snapshots, so narrowing the union is a
   * snapshot migration. The rule is to delete every WRITER, never the member.
   */
  return "motion";
}


/**
 * A producer's storyboard TABLE, which is what a real one looks like.
 *
 * The heading form (`## MM:SS-MM:SS - Title` with `Camera:`/`Mood:` lines) was
 * the only shape this parser knew, and a genuine 132-row production manifest --
 * eleven tracks, every shot timed and named, with its own visual-action and
 * animation-motion columns -- matched none of it and produced zero shots.
 *
 * Columns are found BY NAME, not by position, so a producer's own column order
 * and extra columns both work. The names are matched loosely because this is
 * somebody's document, not an API:
 *
 *   Time / Runtime / When   -> start and end          (REQUIRED)
 *   Shot / Panel / Title    -> label
 *   Visual action / Visual  -> the KEYFRAME prompt    (REQUIRED)
 *   Camera                  -> planning direction
 *   Animation motion        -> the CLIP prompt
 *
 * The last two rows are the point. The format already separates the still from
 * the movement, which is exactly the split the renderer needs and the heading
 * form cannot express.
 */
const TABLE_COLUMNS = [
  { key: "time", match: /^(time|runtime|when|timing|timecode)$/ },
  { key: "label", match: /^(shot|panel|title|name|beat)$/ },
  { key: "visual", match: /^(visual\s*action|visual|action|description|image)$/ },
  { key: "camera", match: /^(camera|camera\s*move(ment)?|framing)$/ },
  { key: "motion", match: /^(animation\s*motion|animation|motion|movement)$/ },
] as const;

type TableRow = Partial<Record<(typeof TABLE_COLUMNS)[number]["key"], string>>;

function tableCells(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return [];
  return trimmed
    .replace(/^\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => clean(cell.replace(/\*\*/g, "")));
}

/** Close a cell's text so joining it with the art direction cannot run on. */
function asSentence(value: string): string {
  const normalized = clean(value);
  return normalized && !/[.!?]$/.test(normalized) ? `${normalized}.` : normalized;
}

/** A `| :--- | ---: |` separator, which carries alignment and no content. */
function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function parseStoryboardTables(doc: string): { rows: TableRow[]; tables: number } {
  const lines = doc.split("\n");
  const all: TableRow[][] = [];
  let header: Map<number, string> | null = null;
  let current: TableRow[] = [];

  const closeTable = () => {
    if (current.length > 0) all.push(current);
    current = [];
    header = null;
  };

  for (const line of lines) {
    const cells = tableCells(line);
    if (cells.length === 0) {
      closeTable();
      continue;
    }
    if (isSeparatorRow(cells)) continue;
    if (!header) {
      // A header row is only a header if it NAMES the two columns without which
      // a row cannot become a shot. Anything else is a table about something
      // else, and reading it would invent shots the producer never wrote.
      const mapped = new Map<number, string>();
      cells.forEach((cell, index) => {
        const name = cell.toLowerCase().replace(/[^a-z\s]/g, "").trim();
        const column = TABLE_COLUMNS.find((candidate) => candidate.match.test(name));
        if (column) mapped.set(index, column.key);
      });
      const keys = new Set(mapped.values());
      header = keys.has("time") && keys.has("visual") ? mapped : null;
      continue;
    }
    const row: TableRow = {};
    for (const [index, key] of header) {
      const value = cells[index];
      if (value) row[key as keyof TableRow] = value;
    }
    if (row.time && row.visual) current.push(row);
  }
  closeTable();

  /*
   * ONE table, deliberately. A manifest can hold eleven tracks and each track is
   * a SONG -- a separate project with its own runtime -- so flattening them would
   * lay eleven songs end to end over one timeline. The first is imported and the
   * rest are reported.
   */
  return { rows: all[0] ?? [], tables: all.length };
}

function parseTableRange(value: string): { start: number; end: number } | null {
  const match = new RegExp(`${TIME}\\s*${DASH}\\s*${TIME}`).exec(value);
  if (!match) return null;
  const start = parseTime(match[1]);
  const end = parseTime(match[2]);
  return end > start ? { start, end } : null;
}

/** Split [start,end) into equal parts each ≤ cap seconds. */
function splitRange(start: number, end: number, cap: number): { start: number; end: number }[] {
  const total = end - start;
  if (total <= cap || total <= 0) return [{ start, end }];
  const parts = Math.ceil(total / cap);
  const step = total / parts;
  return Array.from({ length: parts }, (_, i) => ({
    start: start + i * step,
    end: i === parts - 1 ? end : start + (i + 1) * step,
  }));
}

/** Break a scene description into focused beats — one per sub-scene. With enough
 * sentences each beat gets a distinct slice; otherwise the whole (short) scene
 * is reused and the phase cue supplies the variation. No beat is cut short
 * (#151): a beat longer than a panel holds is reported, never shortened. */
function distributeScene(scene: string, n: number): string[] {
  if (n <= 1) return [scene];
  const sents = scene.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  if (sents.length >= n) {
    const per = Math.ceil(sents.length / n);
    for (let i = 0; i < n; i++) {
      out.push(sents.slice(i * per, (i + 1) * per).join(" ") || scene);
    }
  } else {
    for (let i = 0; i < n; i++) out.push(scene);
  }
  while (out.length < n) out.push(scene);
  return out.slice(0, n);
}

/** A progression cue so split sub-scenes differ in feel while staying on-style. */
function phaseCue(i: number, n: number): string {
  const pos = n <= 1 ? 0 : i / (n - 1);
  const phase =
    pos < 0.34
      ? "opening beat, settling into the moment"
      : pos < 0.67
        ? "mid beat, motion building"
        : "final beat, resolving";
  return `continuous ${phase}`;
}

/** Does this shot feature a person? Performance shots always do; otherwise
 * look for people/body references. Pure-landscape/object shots return false. */

/**
 * Which library characters a passage NAMES.
 *
 * Deliberately conservative. It matches on a word boundary so "Zero" does not
 * fire inside "zeroed", it is case-insensitive because a storyboard shouts its
 * shot names, and it skips names under three characters -- a character called
 * "Jo" or "AI" would otherwise match half a document and cast somebody into
 * every shot.
 *
 * Longest name first, so a library holding both "Zero" and "Zero Bandwidth"
 * credits the specific one and does not also credit the shorter name inside it.
 *
 * Order of the RESULT is order of first appearance in the text, because that is
 * the reading a producer would give it: the shot is about whoever it opens on.
 */
export function storyboardCastMatches(
  passage: string,
  characters: readonly { readonly id: string; readonly name: string }[],
): string[] {
  const found: { id: string; at: number }[] = [];
  const claimed: [number, number][] = [];
  const ordered = [...characters].sort((a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0));
  for (const character of ordered) {
    const name = (character.name ?? "").trim();
    if (name.length < 3 || !character.id) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    /*
     * A trailing "s" is allowed because `clean()` has already stripped the
     * apostrophe, so a storyboard's most common way of naming somebody --
     * "Zero's masculine wisp form" -- reaches here as "Zeros". Without this the
     * possessive reads as nobody, which is precisely the shot that is ABOUT
     * them. The cost is that a character named "Core" also matches "cores"; that
     * is the better error, and the three-character floor keeps it rare.
     */
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}])(${escaped}s?)(?![\\p{L}\\p{N}])`,
      "iu",
    );
    const match = pattern.exec(passage);
    if (!match) continue;
    const at = (match.index ?? 0) + match[1].length;
    // A longer name already covering this span wins; do not credit both.
    if (claimed.some(([from, to]) => at >= from && at < to)) continue;
    claimed.push([at, at + match[2].length]);
    found.push({ id: character.id, at });
  }
  return found.sort((a, b) => a.at - b.at).map((entry) => entry.id);
}

function inferFeaturesCharacter(scene: string, method: ShotMethod): boolean {
  if (method === "lipsync") return true;
  return /\b(she|he|her|his|him|woman|man|girl|boy|figure|person|people|artist|singer|dancer|performer|crowd|face|hands?|silhouette|body|lead|vocalist)\b/i.test(
    scene,
  );
}

export interface StoryboardParseOptions {
  /**
   * The project's character library, so a shot naming somebody can CAST them.
   *
   * Passed in rather than read here: this module is client-safe and pure, which
   * is what lets preview and build share one parse and lets every rule below be
   * unit-tested without a database.
   */
  readonly characters?: readonly { readonly id: string; readonly name: string }[];
}

export function parseStoryboard(
  input: string,
  options: StoryboardParseOptions = {},
): ParsedStoryboard {
  const doc = input.replace(/\r\n/g, "\n");
  const library = options.characters ?? [];

  /* Whole (#151): the concept is shown in the preview, and the style rides into every prompt. */
  const concept = clean(
    sectionText(doc, /\n#{1,2}\s+(?:Core|Overall)\s+Concept\s*\n/i),
  );
  const visualStyle = clean(
    sectionText(doc, /\n#{1,2}\s+Visual\s+Style\s*\n/i),
  );

  // Color arc: **MM:SS–MM:SS:** description
  const colorArc: ParsedStoryboard["colorArc"] = [];
  const arcRe = new RegExp(`\\*\\*${TIME}\\s*${DASH}\\s*${TIME}:?\\*\\*\\s*(.+)`, "g");
  for (const m of doc.matchAll(arcRe)) {
    colorArc.push({ start: parseTime(m[1]), end: parseTime(m[2]), text: clean(m[3]) });
  }

  // Motifs
  const motifsBlock = sectionText(doc, /\n#\s+Recurring\s+Motifs\s*\n/i);
  const motifs = motifsBlock
    .split("\n")
    .map((l) => clean(l.replace(/^[-*]\s*/, "")))
    .filter((l) => l && l.length < 40)
    .slice(0, 14);

  // Scene groupings: `# Scene N — Title` headings scope the shots below them
  // to a scene number, which carries the design board (looks + locations).
  const sceneHeads = [...doc.matchAll(/^#\s+Scene\s+(\d+)\b.*$/gim)].map((m) => ({
    index: m.index ?? 0,
    n: Number(m[1]),
  }));
  const sceneAt = (pos: number): number | undefined => {
    let n: number | undefined;
    for (const h of sceneHeads) {
      if (h.index <= pos) n = h.n;
      else break;
    }
    return n;
  };

  // Timeline shots: ## MM:SS–MM:SS — Title  ... block ...
  const headerRe = new RegExp(`^##\\s+${TIME}\\s*${DASH}\\s*${TIME}\\s*${DASH}\\s*(.+)$`, "gm");
  const headers = [...doc.matchAll(headerRe)];
  const shots: StoryboardShot[] = [];

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    const start = parseTime(h[1]);
    const end = parseTime(h[2]);
    const title = clean(h[3]);
    const blockStart = h.index! + h[0].length;
    const nextIdx = i + 1 < headers.length ? headers[i + 1].index! : doc.length;
    let block = doc.slice(blockStart, nextIdx);
    // Stop at the next `#`/`##` heading (e.g. "## Performance Direction") so a
    // trailing prose section can't bleed into the last timeline block. `###`
    // sub-headers are intentionally not treated as boundaries.
    const hr = block.search(/\n#{1,2}\s/);
    if (hr !== -1) block = block.slice(0, hr);

    const cameraM = block.match(/^\s*Camera:\s*(.+)$/im);
    const moodM = block.match(/^\s*Mood:\s*(.+)$/im);
    const camera = cameraM ? clean(cameraM[1]) : "";
    const mood = moodM ? clean(moodM[1]) : "";

    // Scene = everything except the Camera:/Mood: lines and sub-headers.
    const scene = block
      .split("\n")
      .filter((l) => l.trim() && !/^\s*(Camera|Mood):/i.test(l) && !/^###/.test(l))
      .map((l) => clean(l.replace(/^[-*]\s*/, "")))
      .filter(Boolean)
      .join(" ");

    const energy = inferEnergy(`${title} ${mood} ${block}`);
    const method = inferMethod(block);
    /*
     * A NAMED character settles it; the prose heuristic is the fallback for a
     * project whose library holds nobody this block mentions. Naming beats
     * guessing: the regex reads "a center before a body" as a person and
     * "crystallizes Zero's masculine wisp form" as nobody.
     */
    const castMemberIds = storyboardCastMatches(`${title} ${scene}`, library);
    const featuresCharacter = castMemberIds.length > 0
      || inferFeaturesCharacter(`${title} ${scene}`, method);
    const baseLabel = title.replace(/[:.].*$/, "") || `Scene ${i + 1}`;
    const sectionLabel = title;

    // Split blocks longer than the cap into distinct, focused sub-scenes — each
    // gets its own beat of the scene + a progression cue, so the mega-prompt is
    // broken up and the sub-scenes vary while staying on-style.
    const parts = splitRange(start, end, sceneBuilderTakeBudget(LTX_PACKAGE_ID).target);
    const beats = distributeScene(scene, parts.length);

    parts.forEach((part, pi) => {
      const suffix = parts.length > 1 ? ` (${pi + 1}/${parts.length})` : "";
      const arc = colorArc.find((c) => part.start >= c.start && part.start < c.end)?.text;
      const phase = parts.length > 1 ? phaseCue(pi, parts.length) : "";
      // NOTE: motifs deliberately NOT injected per shot — a list naming other
      // scenes' imagery makes prose-driven engines scene-hop mid-take
      // (receipts: 2026-07-05). Motifs stay in the parsed metadata only.
      // Camera/Mood stay in planning-only direction data. They are neither
      // injected into prose nor mapped to an active render control.
      /*
       * NOTHING THE DOCUMENT DID NOT SAY IS APPENDED (#151). This ended every
       * prompt with "cinematic music video" -- a medium and a genre the
       * producer never wrote, carried onto the panel's words and into every
       * sketch and still drawn from them -- and cut the whole at 1,000
       * characters. The document's own words stay, whole; a prompt longer
       * than a panel holds is reported in `tooLong` and refused at import.
       */
      const prompt = [
        beats[pi],
        arc ? `Color palette: ${arc}` : "",
        visualStyle ? `Style: ${visualStyle}` : "",
        phase,
      ]
        .filter(Boolean)
        .map((p) => p.replace(/[.\s]+$/, "")) // avoid ".." at joins
        .join(". ");

      shots.push({
        label: baseLabel + suffix,
        sectionLabel,
        sceneNumber: sceneAt(h.index ?? 0),
        start: part.start,
        end: part.end,
        energy,
        method,
        featuresCharacter,
        castMemberIds: [...castMemberIds],
        scene: beats[pi],
        camera,
        cameraMove: "",
        mood,
        direction: storyboardShotDirection({
          actionText: beats[pi],
          cameraText: camera,
          moodText: mood,
        }),
        prompt,
        // One body of prose, so there is nothing distinct to put in the clip
        // text. `resolvedLtxMotionPrompt` falls back to the keyframe prompt.
        motionPrompt: null,
      });
    });
  }

  const warnings: string[] = [];

  /*
   * TABLES, when the heading form found nothing.
   *
   * Second, not first: a document carrying both is using the headings as its
   * timeline and a table for something else (a legend, a cast list), and reading
   * the table then would invent shots beside the real ones.
   */
  if (shots.length === 0) {
    const { rows, tables } = parseStoryboardTables(doc);
    if (tables > 1) {
      warnings.push(
        `This document holds ${tables} storyboard tables. Each one is its own piece with its own runtime, `
        + "so only the first was imported. Paste one at a time to bring in the rest.",
      );
    }
    const budget = sceneBuilderTakeBudget(LTX_PACKAGE_ID).target;
    rows.forEach((row, index) => {
      const range = parseTableRange(row.time ?? "");
      if (!range) return;
      const visual = asSentence(row.visual ?? "");
      const motion = row.motion ? asSentence(row.motion) : "";
      const camera = row.camera ?? "";
      const baseLabel = row.label || `Shot ${index + 1}`;
      const parts = splitRange(range.start, range.end, budget);
      const energy = inferEnergy(`${baseLabel} ${visual} ${motion}`);
      const method = inferMethod(`${visual} ${motion}`);
      // The motion column names people too ("Their cores answer together"), so
      // it is read for cast even though it never becomes the keyframe text.
      const castMemberIds = storyboardCastMatches(`${baseLabel} ${visual} ${motion}`, library);
      const featuresCharacter = castMemberIds.length > 0
        || inferFeaturesCharacter(`${baseLabel} ${visual}`, method);

      parts.forEach((part, pi) => {
        const suffix = parts.length > 1 ? ` (${pi + 1}/${parts.length})` : "";
        const arc = colorArc.find((c) => part.start >= c.start && part.start < c.end)?.text;
        /*
         * The producer's own words, then the document's own art direction. No
         * "cinematic music video" tail and no phase cue: the heading form
         * synthesises those because it has one blob of prose to vary across
         * sub-scenes, and a table row is already the shot the producer wrote.
         */
        const prompt = [visual, arc ? `Color palette: ${arc}` : "", visualStyle ? `Style: ${visualStyle}` : ""]
          .filter(Boolean)
          .map((piece) => piece.replace(/[.\s]+$/, ""))
          .join(". ");

        shots.push({
          label: baseLabel + suffix,
          sectionLabel: baseLabel,
          sceneNumber: index + 1,
          start: part.start,
          end: part.end,
          energy,
          method,
          featuresCharacter,
          castMemberIds: [...castMemberIds],
          scene: visual,
          camera,
          cameraMove: "",
          mood: "",
          direction: storyboardShotDirection({
            actionText: visual,
            cameraText: camera,
            moodText: "",
          }),
          prompt,
          // The column the heading form has no way to express. Null rather than
          // a copy of the keyframe text: `resolvedLtxMotionPrompt` already falls
          // back, and a copy would look like an authored choice.
          motionPrompt: motion || null,
        });
      });
    });
  }

  /*
   * The parser must never be quietly empty. A real storyboard that matches
   * neither shape has to be TOLD it did, or the app looks broken rather than
   * unfamiliar with the document.
   */
  if (shots.length === 0 && doc.trim().length > 0) {
    warnings.push(
      "No shots were read. This importer takes either headings like "
      + "\u201c## 0:00-0:25 - Intro\u201d, or a table with a time column and a visual-action column.",
    );
  }

  /*
   * SOMEBODY IS IN THIS SHOT AND WE DO NOT KNOW WHO.
   *
   * `featuresCharacter` is set two ways: a NAME matched against the project's
   * library, or the prose heuristic. When the prose says a person is present and
   * no name matched, the shot is built with a person in it and an empty cast --
   * and nothing said so. That is the same silent shape that had a producer bind
   * cast by hand 24 times over, only quieter, because the shot LOOKS finished.
   *
   * It is reported and never blocked. A crowd scene, a silhouette or a hand on a
   * wheel are all legitimately peopled and legitimately uncast, so refusing the
   * import would be wrong. What the producer needs is to be told which rows to
   * look at, and the count is what makes that cheap: "4 shots" is a glance,
   * "somewhere in 24 shots" is a re-read.
   *
   * Deliberately NOT done here: guessing the missing name out of the prose.
   * Capitalised tokens in a storyboard are places, brands, section titles and
   * sentence starts far more often than they are people, and a wrong name is
   * worse than no name because it CASTS somebody. Naming beats guessing; when
   * neither is available, say so.
   */
  const peopledButUncast = shots.filter(
    (shot) => shot.featuresCharacter && shot.castMemberIds.length === 0,
  );
  if (peopledButUncast.length > 0) {
    const named = peopledButUncast.slice(0, 3).map((shot) => shot.label).join(", ");
    const rest = peopledButUncast.length > 3 ? `, +${peopledButUncast.length - 3} more` : "";
    warnings.push(
      `${peopledButUncast.length} shot(s) read as having a person in them but name nobody in this `
      + `project's character library, so they arrive uncast: ${named}${rest}. `
      + "Cast them by hand, or add the character to the library and re-import so the name matches.",
    );
  }

  return { concept, visualStyle, colorArc, motifs, shots, warnings, tooLong: storyboardImportTooLong(shots) };
}

/**
 * The panel limits, measured against exactly what the importer writes: the
 * label becomes the beat, the prompt the sketch words, the motion column the
 * motion line (`importStoryboardPanels`). The same limits the panel writer
 * refuses past, so a paste the preview passes cannot fail half-way through.
 */
export function storyboardImportTooLong(shots: readonly StoryboardShot[]): StoryboardImportTooLong[] {
  const out: StoryboardImportTooLong[] = [];
  for (const shot of shots) {
    const beat = shot.label?.trim() || shot.sectionLabel?.trim() || "";
    const label = beat || "Panel";
    const checks: [StoryboardImportTooLong["field"], string, number][] = [
      ["title", beat, STORYBOARD_MAX_BEAT_CHARS],
      ["words", shot.prompt?.trim() ?? "", STORYBOARD_MAX_SKETCH_PROMPT_CHARS],
      ["motion", (shot.motionPrompt ?? "").trim(), STORYBOARD_MAX_MOTION_CHARS],
    ];
    for (const [field, text, limit] of checks) {
      if (text.length > limit) out.push({ label, field, length: text.length, limit });
    }
  }
  return out;
}

const TOO_LONG_FIELD = { title: "title", words: "visual words (with the colour arc and style it carries)", motion: "motion line" } as const;

/** "Intro: its visual words are 2,340 characters; a panel holds 2,000." */
export function storyboardImportTooLongLine(entry: StoryboardImportTooLong): string {
  return `${entry.label.slice(0, 80)}${entry.label.length > 80 ? "…" : ""}: its ${TOO_LONG_FIELD[entry.field]} `
    + `${entry.field === "title" ? "is" : "are"} ${entry.length.toLocaleString("en-US")} characters; a panel holds ${entry.limit.toLocaleString("en-US")}.`;
}

/**
 * THE bridge between a parsed storyboard and a concrete project. Preview and
 * build MUST both pass through here so they can never tell different stories:
 * a silent project (no track yet) renders every scene with the motion engine —
 * lip-sync without audio would sync to placeholder silence. Timeline ranges are
 * kept as planning slots; adding a track later re-unlocks lip-sync per shot.
 *
 * THE PROMPT PASSES THROUGH UNTOUCHED (#151). This rewrote "cinematic music
 * video" to "cinematic short film" for a visual piece, which existed only to
 * undo the phrase the parser appended. The parser appends nothing now, so the
 * only "cinematic music video" left is one the producer wrote, and rewriting
 * their words is not this bridge's to do.
 */
export function bridgeStoryboardShots(
  shots: StoryboardShot[],
  ctx: { hasAudio: boolean; kind?: "music-video" | "visual" },
): StoryboardShot[] {
  if (ctx.hasAudio) return shots;
  return shots.map((shot) => ({ ...shot, method: "motion" }));
}
