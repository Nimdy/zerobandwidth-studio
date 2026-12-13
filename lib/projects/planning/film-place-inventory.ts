/**
 * WHAT A PLACE'S PICTURE SHOWS, LISTED FROM THE PICTURE (`film-design-place@7`, 2026-11-22; MEASURED_REFERENCE §8dh).
 *
 * Four Seasons take 7 drew a foreground dock with a plank bench in six jetty stills and a granite slab by the bridge. The
 * place pass had written each reused library place's furniture from WORDS, without its picture ("fixed bench" for a
 * jetty whose picture has no bench, "flat granite bench" for a bridge whose benches are wooden slats), and the place
 * reading (`film-place-reading.ts`, §8cw) then boxed 15 of 17 such wrong marks on whatever stood nearby, so every unseen
 * list was empty and CONT-UNSEEN never fired. Asked what the picture SHOWS, naming each thing by its kind without its
 * material (§8dh's L5), the same model named 36 things on five pictures with 2 wrong, never looped, and named the
 * meadow's path and bench and nothing else. So a place bound to a library picture now chooses its furniture only from
 * the names this list gives; the reading then grounds names that came from the picture.
 *
 * This module is the pure half: the measured question, the reader of its answer, and the rule that turns the things into
 * the names the planner may use. No store, no hash, no model, no clock: client-safe, like `film-place-reading.ts`.
 * `film-place-inventory-server.ts` records and requests a listing; the place reader
 * (`film-place-reading-worker-server.ts`) asks the model, one picture at a time, under the shared reservation.
 *
 * PLANNING ONLY. Nothing here is composed into render text: the names reach the planner's prompt and the place parse,
 * and the planner writes them into the place's paragraph and furniture like any furniture.
 */
import type { PlanningFinding } from "./planning-findings";
import { FILM_PLACE_BOX_MAX_SHARE, filmPlaceBoxProblem, filmPlaceDepths, filmPlaceX, type FilmPlaceBox } from "./film-place-reading";

/* ------------------------------------------------------------------ the recorded input */

/**
 * A place pass's recorded input when the place is linked to (or a revision is bound to) a library picture: the listing of
 * that picture, named by its key's sha (`source.place-inventory:<keySha>` -> the listing's sha). Absent from the inputs
 * while there is no usable listing, so the pass waits with the reason on the card.
 *
 * DELIBERATELY NOT A `source.film-*` REF, and keyed by the listing, not by the place. The synchronous write fences
 * (board, style, proof and place writes) hold every recorded `source.film-*` input to `filmPlanningSourceShas`, which
 * reads the project alone (`film-library.ts`), so a place version carrying one would read stale inside every board
 * write. And a listing is immutable evidence about one picture's bytes: versions of one place bound to different
 * pictures record different listings, which a single per-place value could not hold current for all of them. So every
 * recorded listing stays current while its row exists, like a revised version's `source.planning-base:` ref.
 */
export const FILM_PLACE_INVENTORY_KIND = "source.place-inventory";
export const filmPlaceInventoryRef = (keySha: string): string => `${FILM_PLACE_INVENTORY_KIND}:${keySha}`;
export function isFilmPlaceInventoryRef(ref: string): boolean { return ref.startsWith(`${FILM_PLACE_INVENTORY_KIND}:`) && ref.length > FILM_PLACE_INVENTORY_KIND.length + 1; }
export function filmPlaceInventoryKeySha(ref: string): string | null { return isFilmPlaceInventoryRef(ref) ? ref.slice(FILM_PLACE_INVENTORY_KIND.length + 1) : null; }

/* ------------------------------------------------------------------ the instrument */

/**
 * THE MEASURED QUESTION, BYTE FOR BYTE (§8dh's L5): one user message, the picture first and then this text, temperature
 * 0, at most 1200 tokens, the picture as a 1344-wide JPEG at quality 90, exactly as the place reading sends it. The model
 * is part of the listing's identity: a listing by another model is another listing, never this one relabelled.
 */
export const FILM_PLACE_INVENTORY_INSTRUMENT = Object.freeze({
  id: "film-place-inventory",
  version: 1,
  model: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf",
  width: 1344,
  format: "jpeg" as const,
  quality: 90,
  temperature: 0,
  maxTokens: 1200,
});
export const FILM_PLACE_INVENTORY_PROMPT = "List every distinct thing in this image that a person in it could walk along, stand at, sit on, lean on, go through or look toward. "
  + "Name each thing by what it is, in one to three words, without its material or colour. Name each thing only once. "
  + "Do not list people, the sky, or plain ground, grass, water or trees. "
  + "Output them in JSON, as a list of {\"label\": \"<thing>\", \"bbox_2d\": [x1, y1, x2, y2]}.";

/* ------------------------------------------------------------------ the answer */

/** One thing the picture shows: the model's label and its box (0..1000 relative, like the reading's). */
export interface FilmPlaceThingV1 { readonly label: string; readonly box: FilmPlaceBox }
export interface FilmPlaceInventoryReadV1 {
  /** Every kept thing, in the answer's order. */
  readonly things: readonly FilmPlaceThingV1[];
  /** How many entries repeated a kept thing exactly (the same label, case and spacing aside, and the same box): dropped. */
  readonly repeats: number;
  /** Entries that are not a label with a box inside the picture, and why: evidence only. */
  readonly refused: readonly string[];
  /** The list was cut before it closed (the model looped into its budget): the complete entries before the cut are kept. */
  readonly cut: boolean;
}

const plain = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
const BOX_MAX = 1000;
const NOT_JSON = Symbol("not JSON");

/** The complete JSON objects at the top of a list body, in order, and where the scan stopped. */
function listEntries(body: string): { readonly entries: string[]; readonly rest: string } {
  const entries: string[] = [];
  let at = 0;
  for (;;) {
    while (at < body.length && /[\s,]/.test(body[at])) at += 1;
    if (body[at] !== "{") return { entries, rest: body.slice(at) };
    let depth = 0, inString = false, escaped = false, end = -1;
    for (let index = at; index < body.length; index += 1) {
      const char = body[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }
      if (char === "\"") inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}") { depth -= 1; if (depth === 0) { end = index; break; } }
    }
    if (end < 0) return { entries, rest: body.slice(at) };
    entries.push(body.slice(at, end + 1));
    at = end + 1;
  }
}

/**
 * THE MODEL'S ANSWER, READ STRICT BUT TOLERANT. One JSON list of `{label, bbox_2d}` (a ```json fence around it is how
 * the model writes it). §8dh's jetty looped on "wooden pier" until the budget ran out, so a list cut short keeps every
 * complete entry before the cut and says it was cut. Each box must be inside the picture with an area
 * (`filmPlaceBoxProblem`) and cover at most half of it (`FILM_PLACE_BOX_MAX_SHARE`, which locates nothing beyond that);
 * an exact repeat (same label, same box) is dropped; the answer's order is kept. An answer that holds no list, or a cut
 * list with no complete entry, is a failed listing, never an empty one.
 */
export function parseFilmPlaceInventoryAnswer(text: string): { readonly ok: true; readonly value: FilmPlaceInventoryReadV1 } | { readonly ok: false; readonly error: string } {
  const quoted = JSON.stringify(text.slice(0, 160));
  /* An opening fence is dropped, and the closing one when the answer reached it (a cut answer never does). */
  let body = text.replace(/^\s*```(?:json)?[ \t]*\r?\n?/i, "");
  const close = body.indexOf("```");
  if (close >= 0) body = body.slice(0, close);
  /* The list opens at the first "[" that starts a list of objects (or an empty one), never a box's own "[". */
  const open = /\[\s*(?=[{\]])/.exec(body);
  if (!open) return { ok: false, error: `the answer is not a list of things: ${quoted}` };
  /* A whole list is read as JSON; one that does not parse (cut, or a stray comma) is read entry by entry up to where it breaks. */
  let values: unknown[] | null = null, closed = true;
  const end = body.lastIndexOf("]");
  if (end > open.index) { try { const whole: unknown = JSON.parse(body.slice(open.index, end + 1)); if (Array.isArray(whole)) values = whole; } catch { values = null; } }
  if (!values) {
    const { entries, rest } = listEntries(body.slice(open.index + open[0].length));
    closed = rest.trimStart().startsWith("]");
    if (!closed && !entries.length) return { ok: false, error: `the answer's list was cut before its first complete entry: ${quoted}` };
    values = entries.map((entry) => { try { return JSON.parse(entry) as unknown; } catch { return NOT_JSON; } });
  }
  const things: FilmPlaceThingV1[] = [], refused: string[] = [], seen = new Set<string>();
  let repeats = 0;
  values.forEach((parsed, at) => {
    if (parsed === NOT_JSON) { refused.push(`entry ${at} is not JSON`); return; }
    const row = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    if (!row || typeof row.label !== "string" || !row.label.trim()) { refused.push(`entry ${at} has no label`); return; }
    const problem = filmPlaceBoxProblem(row.bbox_2d);
    if (problem) { refused.push(`entry ${at} (${JSON.stringify(row.label)}): its box ${problem}`); return; }
    const box = [...(row.bbox_2d as number[])] as unknown as FilmPlaceBox;
    const share = ((box[2] - box[0]) * (box[3] - box[1])) / (BOX_MAX * BOX_MAX);
    if (share > FILM_PLACE_BOX_MAX_SHARE) { refused.push(`entry ${at} (${JSON.stringify(row.label)}): its box covers ${Math.round(share * 100)}% of the picture, so it locates nothing`); return; }
    const identity = `${plain(row.label)}|${box.join(",")}`;
    if (seen.has(identity)) { repeats += 1; return; }
    seen.add(identity);
    things.push({ label: row.label, box });
  });
  return { ok: true, value: { things, repeats, refused, cut: !closed } };
}

/* ------------------------------------------------------------------ the names the planner may use */

/**
 * ENOUGH MARKS TO WALK BETWEEN (2026-11-19; the place design's rule, `stages/film-design.ts`): a place names at least
 * three. Defined here, where the names are made, so a picture that shows fewer can be given the ends of its path.
 */
export const FILM_PLACE_MARKS_MIN = 3;
/** Things a person walks the length of: their two ends are two places to stand. */
export const FILM_PLACE_LONG_THINGS = Object.freeze(["path", "track", "road", "trail", "lane", "dock", "jetty", "pier", "bridge", "boardwalk", "stairs", "steps"] as const);
/** One name the planner may use, with the box it came from; the ends of a long thing have none (the place reading finds them). */
export interface FilmPlaceInventoryNameV1 { readonly name: string; readonly box: FilmPlaceBox | null }

const SIDE: Readonly<Record<string, string>> = { "-2": "on the left", "-1": "on the left", "0": "in the centre", "1": "on the right", "2": "on the right" };

/**
 * THE NAMES, DERIVED IN CODE FROM THE THINGS. Each label as a plain name (trimmed, lower case, single spaces). A kind the
 * picture shows once keeps its label ("bench"); a kind it shows more than once is told apart by the side of the picture
 * its box is on (`filmPlaceX`: "bench on the left", "bench on the right"), and when two still share a name only the
 * first is kept. When that gives fewer than `FILM_PLACE_MARKS_MIN`, the first long thing (`FILM_PLACE_LONG_THINGS`, by
 * its exact label) adds its near and far ends: §8dh's meadow shows only a path and a bench, and a person needs
 * somewhere to walk from and to.
 */
export function filmPlaceInventoryNames(things: readonly FilmPlaceThingV1[], refused: readonly string[] = []): FilmPlaceInventoryNameV1[] {
  /*
   * A WIDE LANDSCAPE IS ONE THING (owner's film, 2026-12-04): a mountain pass listed "snow-covered slope" over 85% of its picture,
   * refused because it points at nothing, so the place had nowhere to stand and was never written from its picture. With
   * nothing else listed, the land itself is what a person walks, and its two ends are the places to stand.
   */
  const land = things.length ? undefined : refused.flatMap((entry) => { const found = /^entry \d+ \(("(?:[^"\\]|\\.)*")\): its box covers \d+% /.exec(entry); return found ? [plain(JSON.parse(found[1]) as string)] : []; })[0];
  if (land) return [`near end of the ${land}`, `far end of the ${land}`].map((name) => ({ name, box: null }));
  const count = new Map<string, number>();
  for (const thing of things) count.set(plain(thing.label), (count.get(plain(thing.label)) ?? 0) + 1);
  const names: FilmPlaceInventoryNameV1[] = [], taken = new Set<string>();
  let long: string | null = null;
  for (const thing of things) {
    const label = plain(thing.label), name = count.get(label)! > 1 ? `${label} ${SIDE[String(filmPlaceX(thing.box))]}` : label;
    if (taken.has(name)) continue;
    taken.add(name);
    names.push({ name, box: thing.box });
    if (long === null && (FILM_PLACE_LONG_THINGS as readonly string[]).includes(label)) long = name;
  }
  if (names.length < FILM_PLACE_MARKS_MIN && long !== null) {
    for (const end of [`near end of the ${long}`, `far end of the ${long}`]) if (!taken.has(end)) { taken.add(end); names.push({ name: end, box: null }); }
  }
  return names;
}

/** The fewest marks a place bound to a picture must name: three, or every name its picture gives when it gives fewer. */
export function filmPlaceInventoryMarksMin(names: readonly unknown[]): number {
  return Math.min(FILM_PLACE_MARKS_MIN, names.length);
}

/* ------------------------------------------------------------------ things a shot's words name */

/**
 * THE KINDS OF THING A SHOT'S WORDS CAN PUT INTO A PLACE, and what a listing would call them (CONT-UNLISTED, issue #254;
 * `thingsNotListed`, film-continuity.ts). Each `named` is a fixed thing a person could stand at, sit on or go through,
 * the things the instrument's question asks for, and each `shownBy` the listed names that already account for it: the
 * thing itself, the names the reader gives it instead (a jetty is listed as "dock", §8dh), and what it is part of (a
 * railing on a listed bridge). Wide on purpose: a listing omits and misnames things, so a kind it half names is not
 * reported.
 *
 * A CLOSED LIST, never "every noun": people, clothes, what a hand holds, weather, light, water, plants and ordinary ground
 * (a path, a road, loose stones) are not in it, nor are doors, windows and floors, which a listing often leaves out of a
 * place that has them. A kind not written here is not read. Patterns match lower-case text with hyphens as spaces.
 */
export interface FilmPlaceThingKind { readonly named: string; readonly shownBy: string }
const PLACE_BUILDINGS = "buildings?|houses?|farmhouses?|cottages?|cabins?|huts?|sheds?|barns?|church(?:es)?|chapels?|temples?|shrines?|lighthouses?|windmills?|gazebos?|pavilions?";
const PLACE_BUILDING_PARTS = "doors?|doorways?|windows?|porch(?:es)?|chimneys?|roofs?|balcony|balconies";
const PLACE_INDOORS = "tables?|desks?|chairs?|armchairs?|stools?|sofas?|couch(?:es)?|beds?|shelf|shelves|bookshelf|bookshelves|bookcases?|cabinets?|counters?|rugs?";
const PLACE_WATERSIDE = "docks?|jetty|jetties|piers?|boardwalks?|wharf|quays?|pontoons?|platforms?";
export const FILM_PLACE_THING_KINDS: readonly FilmPlaceThingKind[] = Object.freeze([
  { named: "docks?|jetty|jetties|piers?|boardwalks?|wharf|pontoons?", shownBy: `${PLACE_WATERSIDE}|walkways?|decks?` },
  { named: "bridges?|footbridges?", shownBy: "bridges?|footbridges?|walkways?" },
  /* One slab is a thing to sit on; slabs are what a path is laid with. */
  { named: "slab", shownBy: "slabs?|steps?|stairs|ledges?|boulders?|rocks?|platforms?" },
  { named: "bench(?:es)?", shownBy: "bench(?:es)?|pews?|seats?|seating" },
  { named: "tables?|desks?", shownBy: "tables?|desks?|counters?|workbench(?:es)?" },
  { named: "chairs?|armchairs?|stools?", shownBy: "chairs?|armchairs?|stools?|seats?|seating|sofas?|couch(?:es)?" },
  { named: "sofas?|couch(?:es)?", shownBy: "sofas?|couch(?:es)?|armchairs?|seats?|seating" },
  { named: "(?<!(?:river|stream|creek|lake|sea|flower|garden|rose) )beds?", shownBy: "beds?|bunks?|mattress(?:es)?|cots?" },
  { named: "bookshelf|bookshelves|bookcases?", shownBy: "bookshelf|bookshelves|bookcases?|shelf|shelves|cabinets?" },
  { named: "pianos?", shownBy: "pianos?" },
  { named: "fireplaces?|hearths?|fire pits?|firepits?|campfires?|bonfires?", shownBy: "fireplaces?|hearths?|fire|fire pits?|firepits?|campfires?|bonfires?|stoves?" },
  { named: "fences?", shownBy: "fences?|railings?|rails?|gates?|walls?|hedges?|posts?" },
  { named: "gates?|gateways?|archways?", shownBy: "gates?|gateways?|archways?|arch(?:es)?|entrances?|fences?|walls?|pillars?|bridges?" },
  { named: "walls?", shownBy: `walls?|fences?|bridges?|${PLACE_BUILDINGS}|${PLACE_BUILDING_PARTS}|${PLACE_INDOORS}|fireplaces?` },
  { named: "railings?|handrails?|balustrades?", shownBy: `railings?|rails?|handrails?|balustrades?|fences?|bridges?|stairs|stairways?|steps?|${PLACE_WATERSIDE}|${PLACE_BUILDINGS}|${PLACE_BUILDING_PARTS}` },
  { named: "fence posts?|lamp posts?|lampposts?|signposts?", shownBy: "posts?|poles?|lampposts?|lamps?|lanterns?|lights?|signposts?|signs?|fences?|gates?|railings?" },
  { named: "staircases?|stairways?|stairs|(?:stone|wooden|timber|concrete|brick) steps?", shownBy: `staircases?|stairways?|stairs|steps?|ladders?|slabs?|${PLACE_BUILDINGS}|porch(?:es)?` },
  { named: "boulders?|cairns?", shownBy: "boulders?|rocks?|stones?|cairns?" },
  { named: "fallen (?:trees?|trunks?|logs?)|tree stumps?", shownBy: "trees?|trunks?|logs?|stumps?" },
  { named: "fountains?|statues?|monuments?", shownBy: "fountains?|statues?|monuments?|sculptures?" },
  { named: "rowboats?|boats?|canoes?", shownBy: "rowboats?|boats?|canoes?" },
  { named: PLACE_BUILDINGS, shownBy: `${PLACE_BUILDINGS}|${PLACE_BUILDING_PARTS}|${PLACE_INDOORS}|fireplaces?|stairs|steps?` },
].map((kind) => Object.freeze(kind)));

/* ------------------------------------------------------------------ what the planner is told */

const BACK = ["near the viewer", "in the middle", "at the back"] as const;

/**
 * EACH NAME WITH A COARSE WHERE, for the planner: the side of the picture (`filmPlaceX`) and the band back
 * (`filmPlaceDepths`, over the boxed names' bottoms), or which end of its long thing.
 */
export function filmPlaceInventoryWhere(names: readonly FilmPlaceInventoryNameV1[]): { readonly name: string; readonly where: string }[] {
  const bottoms = names.flatMap((row) => row.box ? [row.box[3]] : []), depths = filmPlaceDepths(bottoms);
  let boxed = 0;
  return names.map((row) => {
    if (row.box) return { name: row.name, where: `${SIDE[String(filmPlaceX(row.box))]}, ${BACK[depths[boxed++]]}` };
    return { name: row.name, where: row.name.startsWith("near end of the ") ? "its end nearest the viewer" : "its end farthest from the viewer" };
  });
}

/* ------------------------------------------------------------------ the place's furniture, held to the names */

/** A name as the place's furniture is compared with it: case and spacing aside, nothing fuzzier. */
export const filmPlaceInventoryNameKey = plain;

/** The furniture a place names that its picture's names do not, in the place's order. */
export function filmPlaceFurnitureNotShown(furniture: readonly string[], names: readonly string[]): string[] {
  const allowed = new Set(names.map(plain));
  return furniture.filter((thing) => !allowed.has(plain(thing)));
}

const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const quotedList = (items: readonly string[]) => listed(items.map((item) => `"${item}"`));

/**
 * A NEW ANSWER'S FURNITURE COMES FROM THE PICTURE'S NAMES (the place parse, film-design-place@7). A repairable refusal
 * naming what is not in the picture and every name it may use; null when every piece is one of the names.
 */
export function filmPlaceInventoryRefusal(furniture: readonly string[], names: readonly string[]): string | null {
  const missing = filmPlaceFurnitureNotShown(furniture, names);
  if (!missing.length) return null;
  return `The furniture names ${quotedList(missing)}, which this place's picture does not show. A piece of furniture its picture lacks is drawn into every still here. Choose the furniture only from the things its picture shows, each copied word for word and written word for word in the paragraph: ${quotedList(names)}.`;
}

/**
 * A PLACE VERSION WHOSE BOUND PICTURE DOES NOT SHOW ITS FURNITURE (`PLACE-PICTURE-FURNITURE`): the artist chose another
 * picture, wrote furniture of their own, or the place was designed before its picture was listed. Each piece is a mark
 * the blocking stands people at and the stills draw, so a piece the picture lacks comes back invented, as take 7's
 * bench on the jetty did. A block, with the names it may use instead. Null when the picture is not listed (nothing is
 * known of it) or every piece is one of its names.
 */
export function filmPlacePictureFurnitureFinding(place: { readonly furniture: readonly string[] }, picture: { readonly name: string } | null | undefined, names: readonly string[] | null | undefined): PlanningFinding | null {
  if (!picture || !names) return null;
  const missing = filmPlaceFurnitureNotShown(place.furniture, names);
  if (!missing.length) return null;
  return { code: "PLACE-PICTURE-FURNITURE", severity: "block", path: "furniture", match: missing.join(", "),
    message: `${picture.name}'s picture does not show ${quotedList(missing)}. This place's furniture is where its people stand, and a piece its picture lacks is drawn into every still here. ${names.length ? `Name its furniture from what the picture shows (${quotedList(names)}), writing each word for word in the paragraph, or choose another location.` : "Its picture shows nothing a person could stand at; choose another location or draw its picture again."}` };
}
