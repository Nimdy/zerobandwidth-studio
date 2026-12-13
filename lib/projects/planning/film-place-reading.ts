/**
 * WHERE THINGS STAND IN A PLACE'S PICTURE, MEASURED (`film-blocking@2`, 2026-11-19; MEASURED_REFERENCE §8cu).
 *
 * Four Seasons take 2 walked her BACK into the farmhouse: `film-blocking@1` let the 35B planner invent the place's
 * layout, it put the wooden gate at the front, and the kept wide picture had drawn the gate directly in front of the
 * door, at the back. The Spark's CPU vision model, asked for a BOX per mark, boxed 21 of 21 marks across take 2's four
 * places and their depth order by bottom edge was right; asked in WORDS it repeated the planner's error. So a place's
 * layout is now READ from its kept wide picture, by box, and code derives the blocking's zones from the boxes.
 *
 * This module is the pure half: the measured instrument's exact question, the reader of its answer, and the rule that
 * turns boxes into the blocking's coarse grid (`film-continuity.ts`: x -2..2 across, depth 0..2 back) and into the
 * facts the planner is told. No store, no hash, no model, no clock: client-safe, so the card can read a blocking's
 * measurement too. `film-place-reading-server.ts` asks the model, records the reading and queues behind the model's
 * other users.
 *
 * PLANNING ONLY. Nothing here, and nothing derived from it, is composed into render text: the zones feed the
 * blocking's geometry (which third of a frame a person stands in) exactly as the invented zones did, and the facts
 * reach only the planner's prompt.
 */
import type { FilmBlockingZoneV1 } from "./film-continuity";

/* ------------------------------------------------------------------ the recorded input */

/**
 * A blocking's recorded input per place (`source.film-place-reading:<placeId>`): the sha of the reading of that place's
 * kept wide picture for that place's accepted furniture. Absent while there is no usable reading, so the blocking waits.
 */
export const FILM_PLACE_READING_KIND = "source.film-place-reading";
export const filmPlaceReadingRef = (placeId: string): string => `${FILM_PLACE_READING_KIND}:${placeId}`;
export function isFilmPlaceReadingRef(ref: string): boolean { return ref.startsWith(`${FILM_PLACE_READING_KIND}:`) && ref.length > FILM_PLACE_READING_KIND.length + 1; }
export function filmPlaceReadingPlaceId(ref: string): string | null { return isFilmPlaceReadingRef(ref) ? ref.slice(FILM_PLACE_READING_KIND.length + 1) : null; }

/* ------------------------------------------------------------------ the instrument */

/**
 * THE MEASURED QUESTION, BYTE FOR BYTE (§8cu's `ground.py`): one user message, the picture first and then this text,
 * temperature 0, at most 700 tokens, the picture as a 1344-wide JPEG. The marks are listed the way Python's `json.dumps`
 * listed them there (`["a", "b"]`). The model is part of the reading's identity: a reading by another model is another
 * reading, never this one relabelled.
 */
export const FILM_PLACE_READING_INSTRUMENT = Object.freeze({
  id: "film-place-grounding",
  /* 2 (2026-11-20): a box over more than half the picture locates nothing and is refused (FILM_PLACE_BOX_MAX_SHARE).
     3 (2026-11-20): the question lets the model leave out what the picture does not show (§8cw). */
  version: 3,
  model: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf",
  width: 1344,
  format: "jpeg" as const,
  quality: 90,
  temperature: 0,
  maxTokens: 700,
});
export function filmPlaceReadingPrompt(marks: readonly string[]): string {
  return "Locate each of these things in the image and output their bounding boxes in JSON, as a list of "
    + "{\"label\": \"<thing>\", \"bbox_2d\": [x1, y1, x2, y2]}. Things: " + `[${marks.map((mark) => JSON.stringify(mark)).join(", ")}]`
    + FILM_PLACE_READING_LEAVE_OUT;
}
/**
 * WHAT THE PICTURE DOES NOT SHOW IS LEFT OUT (§8cw, 2026-11-20). Asked only to locate, the model boxed every mark,
 * shown or not: a gate the meadow does not have on its bench, a lantern on a bank of trees, a "red telephone box" in
 * four pictures of five (one the whole frame, the others on a lantern, a bench, a post). With this one sentence it left
 * out 7 absent marks of 7 and kept 19 present marks of 19 at the same boxes (within 10 of 1000). Asking the model
 * about each box's crop instead wrongly refused 3 present marks of 19, so the sentence is the instrument.
 */
export const FILM_PLACE_READING_LEAVE_OUT = " If one of these things is not in the image, leave it out of the list.";

/* ------------------------------------------------------------------ the answer */

/** A box on the picture, 0..1000 relative (Qwen3-VL's grounding scale): left, top, right, bottom. */
export type FilmPlaceBox = readonly [number, number, number, number];
export interface FilmPlaceMarkReadingV1 {
  readonly furniture: string;
  /** The box the reading keeps for this mark, or null when the picture does not show it. */
  readonly box: FilmPlaceBox | null;
  /**
   * Further boxes the model gave the same mark, kept as evidence and never used. THE FIRST BOX IS KEPT (§8cu): the
   * wheat field's "wooden fence post" was boxed twice, first on the fence post and then on the lantern's post. The
   * model gives no confidence, and the larger box was the wrong one, so "largest" would have stood her at the lantern.
   */
  readonly alsoBoxed: readonly FilmPlaceBox[];
}
export interface FilmPlaceGroundingV1 {
  /** One per mark asked, in the order asked. */
  readonly marks: readonly FilmPlaceMarkReadingV1[];
  /** Boxes whose label is none of the marks asked: evidence only. */
  readonly unmatched: readonly { readonly label: string; readonly box: FilmPlaceBox }[];
  /** Entries that are not a label with a box inside the picture, and why: evidence only. */
  readonly refused: readonly string[];
}

const BOX_MAX = 1000;
/** A box inside the picture with a positive area, in whole 0..1000 units; otherwise why not. */
export function filmPlaceBoxProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length !== 4) return "is not four numbers";
  if (value.some((n) => typeof n !== "number" || !Number.isInteger(n))) return "is not four whole numbers";
  const [x1, y1, x2, y2] = value as number[];
  if ([x1, y1, x2, y2].some((n) => n < 0 || n > BOX_MAX)) return `is outside the picture (0..${BOX_MAX})`;
  if (x2 <= x1 || y2 <= y1) return "has no area";
  return null;
}
const plain = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
/**
 * A BOX OVER MOST OF THE PICTURE LOCATES NOTHING (Four Seasons take 3, 2026-11-20). Asked for a "rusting iron lantern"
 * the picture does not show, the model boxed the whole frame [0,0,1000,1000]; "ancient trunks" came back as the top 80%.
 * Kept, the lantern would have been told to the planner as standing near the viewer in the centre. The largest real mark
 * of §8cu's 21, the maple path's dirt track, covers about 31% of its picture, so a box over half the picture is refused
 * when a reading is recorded, and its mark is a mark the picture does not show. Stored readings are not reread.
 */
export const FILM_PLACE_BOX_MAX_SHARE = 0.5;

/**
 * THE MODEL'S ANSWER, READ STRICTLY. One JSON list (a ```json fence around it is how the model writes it), each entry
 * a label and a box. A label matches a mark when they are the same words, case and spacing aside: nothing fuzzier,
 * because a near miss ("stone steps" for "weathered stone step") is the model naming something else. A mark with no
 * box is not in the picture. An answer that is not a list of boxes is a failed reading, never an empty one.
 */
export function parseFilmPlaceGroundingAnswer(text: string, marks: readonly string[]): { readonly ok: true; readonly value: FilmPlaceGroundingV1 } | { readonly ok: false; readonly error: string } {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.indexOf("["), end = body.lastIndexOf("]");
  if (start < 0 || end < start) return { ok: false, error: `the answer is not a list of boxes: ${JSON.stringify(text.slice(0, 160))}` };
  let parsed: unknown;
  try { parsed = JSON.parse(body.slice(start, end + 1)); } catch { return { ok: false, error: `the answer's list is not JSON: ${JSON.stringify(text.slice(0, 160))}` }; }
  if (!Array.isArray(parsed)) return { ok: false, error: "the answer is not a list of boxes" };
  const byMark = new Map<string, FilmPlaceBox[]>(marks.map((mark) => [plain(mark), []]));
  const unmatched: { label: string; box: FilmPlaceBox }[] = [], refused: string[] = [];
  parsed.forEach((entry, at) => {
    const row = entry && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : null;
    if (!row || typeof row.label !== "string" || !row.label.trim()) { refused.push(`entry ${at} has no label`); return; }
    const problem = filmPlaceBoxProblem(row.bbox_2d);
    if (problem) { refused.push(`entry ${at} (${JSON.stringify(row.label)}): its box ${problem}`); return; }
    const box = [...(row.bbox_2d as number[])] as unknown as FilmPlaceBox;
    const share = ((box[2] - box[0]) * (box[3] - box[1])) / (BOX_MAX * BOX_MAX);
    if (share > FILM_PLACE_BOX_MAX_SHARE) { refused.push(`entry ${at} (${JSON.stringify(row.label)}): its box covers ${Math.round(share * 100)}% of the picture, so it locates nothing`); return; }
    const boxes = byMark.get(plain(row.label));
    if (boxes) boxes.push(box); else unmatched.push({ label: row.label, box });
  });
  return { ok: true, value: {
    marks: marks.map((furniture) => { const boxes = byMark.get(plain(furniture)) ?? []; return { furniture, box: boxes[0] ?? null, alsoBoxed: boxes.slice(1) }; }),
    unmatched, refused,
  } };
}

const COMPLETE_BOX = /"bbox_2d"\s*:\s*\[\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){3}\s*\]/g;
/**
 * AN ANSWER CUT OFF BY ITS BUDGET KEEPS WHAT IT BOXED (2026-12-06, MEASURED_REFERENCE §8dy). On "Fjord of Sildal in
 * fall" the model boxed the stone path and the stone marker, then gave "stone ledge", which the picture shows many
 * times over, box after box in a cycle until all 700 tokens were spent: it never reached the stone wall or the
 * embankment, and the whole reading was thrown away. A bigger budget only loops longer (§8dh: 1,200 tokens of "wooden
 * pier"). So a cut answer is closed after its last complete box and read exactly as a whole answer is, and the marks
 * it labelled are reached; the marks it never reached are the caller's to ask about again. An answer cut before its
 * first complete box reached nothing.
 */
export function parseFilmPlaceCutGroundingAnswer(text: string, marks: readonly string[]):
  { readonly ok: true; readonly value: FilmPlaceGroundingV1; readonly reached: readonly string[] } | { readonly ok: false; readonly error: string } {
  const opened = /```(?:json)?\s*([\s\S]*?)(?:```|$)/i.exec(text);
  const body = opened ? opened[1] : text;
  const start = body.indexOf("[");
  let end = -1;
  for (const match of body.matchAll(COMPLETE_BOX)) end = (match.index ?? 0) + match[0].length;
  if (start < 0 || end <= start) return { ok: false, error: "it was cut off before its first complete box" };
  const closed = `${body.slice(start, end)}}]`;
  const read = parseFilmPlaceGroundingAnswer(closed, marks);
  if (!read.ok) return read;
  const labels = new Set((JSON.parse(closed) as { label?: unknown }[]).flatMap((entry) => typeof entry?.label === "string" ? [plain(entry.label)] : []));
  return { ok: true, value: read.value, reached: marks.filter((mark) => labels.has(plain(mark))) };
}

/* ------------------------------------------------------------------ the measurement a blocking carries */

/**
 * WHAT A VERSION-2 BLOCKING SCENE CARRIES OF ITS PLACE'S READING: the reading's sha, the picture's sha and the box kept
 * for each of the place's furniture, in the place's order. The zones are derived from it in code, so every reader of
 * the blocking re-derives them exactly, from the blocking alone.
 */
export interface FilmPlaceMeasureV1 {
  readonly sha256: string;
  readonly pictureSha256: string;
  readonly marks: readonly { readonly furniture: string; readonly box: FilmPlaceBox | null }[];
}
const SHA = /^[0-9a-f]{64}$/;
/** A stored measurement held to its place's furniture: the same things in the same order, each box inside the picture. */
export function filmPlaceMeasureProblem(value: unknown, furniture: readonly string[]): string | null {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!row) return "must be an object";
  const keys = Object.keys(row).sort().join(",");
  if (keys !== "marks,pictureSha256,sha256") return "must hold exactly sha256, pictureSha256 and marks";
  if (typeof row.sha256 !== "string" || !SHA.test(row.sha256) || typeof row.pictureSha256 !== "string" || !SHA.test(row.pictureSha256)) return "needs the reading's and the picture's sha-256";
  if (!Array.isArray(row.marks) || row.marks.length !== furniture.length) return `must read each of the place's ${furniture.length} piece${furniture.length === 1 ? "" : "s"} of furniture once`;
  for (const [at, mark] of row.marks.entries()) {
    const entry = mark && typeof mark === "object" && !Array.isArray(mark) ? mark as Record<string, unknown> : null;
    if (!entry || Object.keys(entry).sort().join(",") !== "box,furniture") return `marks[${at}] must hold exactly furniture and box`;
    if (entry.furniture !== furniture[at]) return `marks[${at}] must be ${JSON.stringify(furniture[at])}, the place's furniture in its order`;
    if (entry.box !== null) { const problem = filmPlaceBoxProblem(entry.box); if (problem) return `marks[${at}].box ${problem}`; }
  }
  return null;
}

/* ------------------------------------------------------------------ boxes to the blocking's grid */

/**
 * ACROSS: THE THIRD THE BOX'S CENTRE IS IN, KEPT. The wide sees x = 0 in the centre third and x = +-1, +-2 at 0.4 and 0.8
 * of the half-width (`film-continuity.ts`), so a mark whose centre is in the middle third of the picture is x = 0 and
 * the wide's computed side for it is the side the picture shows it on; outside it, +-1 up to 0.6 of the half-width and
 * +-2 beyond (the grid's nearest step). Take 2: the farmhouse bench (centre at 0.73 of the width) is x = 1, the cabin's
 * railing (0.30) x = -1, everything else on its one-point paths x = 0, as the pictures show.
 */
export function filmPlaceX(box: FilmPlaceBox): number {
  const u = (box[0] + box[2]) / BOX_MAX - 1;
  if (Math.abs(u) <= 1 / 3) return 0;
  return Math.sign(u) * (Math.abs(u) <= 0.6 ? 1 : 2);
}

/**
 * BACK: BY RANK WITHIN THE PLACE, CUT AT ITS TWO WIDEST GAPS. Every mark stands on the ground (§8cu's limit), so the
 * lower its box ends the nearer it stands. The marks are ranked by their boxes' bottom edges, nearest first; the ranking
 * is cut into near, middle and back at the two widest gaps between neighbouring bottoms (the nearer gap on a tie), so
 * the bands follow where the picture's own spacing breaks, whatever the picture's horizon, and no fixed height is
 * "near". Equal bottoms share a band. Two bands are near and back; one is the middle.
 *
 * Against §8cu's four pictures (bottoms in 0..1000): the farmhouse 998 | 717 692 665 | 615 puts the path near, the
 * step, the gate and the bench in the middle and the door at the back, the gate in front of the door; the cabin
 * 1000 998 | 618 | 472 452 438 puts the railing and the path's foot near, the steps in the middle and the lantern, the
 * bench and the door at the back; the maple path 997 | 666 | 623 607 600 and the wheat field 997 | 642 642 | 623 620
 * both put the track's foot near. Ranking into equal thirds instead put the farmhouse's steps and the wheat field's
 * jetty and gate level with the foot of the path (they stand far back of it); a fixed height cannot hold across
 * horizons. On all four pictures this cut is the least-variance split into three bands.
 */
export function filmPlaceDepths(bottoms: readonly number[]): number[] {
  const distinct = [...new Set(bottoms)].sort((a, b) => b - a);
  const gaps = distinct.slice(1).map((value, at) => ({ at: at + 1, width: distinct[at] - value }));
  const cuts = [...gaps].sort((a, b) => b.width - a.width || a.at - b.at).slice(0, 2).map((gap) => gap.at).sort((a, b) => a - b);
  const bands = cuts.length + 1, band = (value: number) => cuts.filter((cut) => distinct.indexOf(value) >= cut).length;
  const depth = bands === 3 ? [0, 1, 2] : bands === 2 ? [0, 2] : [1];
  return bottoms.map((value) => depth[band(value)]);
}

/** The place as its picture shows it: a zone per mark it shows (in the place's order), what it does not show, and the order back. */
export interface FilmPlaceLayoutV1 {
  readonly zones: readonly FilmBlockingZoneV1[];
  readonly unseen: readonly string[];
  /** Every mark it shows, nearest first; equal bottoms keep the place's order. */
  readonly nearestToFarthest: readonly string[];
}
export function filmPlaceLayout(marks: FilmPlaceMeasureV1["marks"]): FilmPlaceLayoutV1 {
  const seen = marks.filter((mark): mark is { furniture: string; box: FilmPlaceBox } => mark.box !== null);
  const depths = filmPlaceDepths(seen.map((mark) => mark.box[3]));
  return {
    zones: seen.map((mark, at) => ({ furniture: mark.furniture, x: filmPlaceX(mark.box), depth: depths[at] })),
    unseen: marks.filter((mark) => mark.box === null).map((mark) => mark.furniture),
    nearestToFarthest: seen.map((mark, at) => ({ mark, at })).sort((a, b) => b.mark.box[3] - a.mark.box[3] || a.at - b.at).map((row) => row.mark.furniture),
  };
}

/* ------------------------------------------------------------------ what the planner is told */

const ACROSS: Readonly<Record<string, string>> = { "-2": "far left", "-1": "left", "0": "centre", "1": "right", "2": "far right" };
const BACK = ["near the viewer", "in the middle", "at the back"] as const;
const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * THE POSITIONS AS FACTS, for one blocking scene's place: nearest to farthest, the band each is in, the side of the
 * picture each is on, and what the picture does not show (which nobody can stand at). Read from the picture the stills
 * start from; the planner chooses the line, the views and the paths among them and decides none of this.
 */
export function filmPlaceLayoutFacts(scene: number, placeName: string, layout: FilmPlaceLayoutV1): string {
  const band = (depth: number) => layout.zones.filter((zone) => zone.depth === depth).map((zone) => zone.furniture);
  const across = [-2, -1, 0, 1, 2].map((x) => [ACROSS[String(x)], layout.zones.filter((zone) => zone.x === x).map((zone) => zone.furniture)] as const).filter(([, things]) => things.length);
  return [
    `Scene ${scene}, ${placeName}, measured from its wide picture:`,
    `- from nearest to farthest: ${layout.nearestToFarthest.join("; ")}.`,
    `- ${[0, 1, 2].map((depth) => [BACK[depth], band(depth)] as const).filter(([, things]) => things.length).map(([where, things]) => `${where}: ${listed(things)}`).join("; ")}.`,
    `- across the picture: ${across.map(([where, things]) => `${where}: ${listed(things)}`).join("; ")}.`,
    `- not in the picture, so nobody can stand at, enter by, leave by or look toward it from a view: ${layout.unseen.length ? listed(layout.unseen) : "nothing; every piece is in it"}.`,
  ].join("\n");
}
