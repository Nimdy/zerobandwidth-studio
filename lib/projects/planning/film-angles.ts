/**
 * THE DIRECTOR'S LOCATIONS PLAN (owner, 2026-11-17: "the AI director should have said at some point based on this you
 * need X amount of locations with different angles ... this has to be director level planning ... completed in the
 * references step"). Every library location had one picture and every shot of a place rendered from it.
 *
 * For each accepted place the Director chooses the angles the story needs beyond the wide master (its existing
 * picture): side, closer or reverse, each toward ONE thing in the picture and with a plain reason. Only the measured
 * angles exist (`lib/projects/location-angles.ts`), the wording is code's, and each angle maps onto one library view
 * slot, so a place has at most one of each. Nothing is drawn here; the pictures are the References step's GPU press.
 */
import { planningReader as read, type PlanningParse } from "./director-types";
import type { FilmPlaceV1 } from "./film-design";
import type { PlanningFinding } from "./planning-findings";
import { LOCATION_ANGLE, LOCATION_ANGLE_KINDS, composeLocationAngleInstruction, locationAngleProblem, locationAngleTargetNamedIn,
  type LocationAngleKind, type LocationAngleSide } from "../location-angles";

export interface FilmAngleV1 {
  /** `${placeId}:${kind}`: one of each kind per place, since each fills one library view. */
  readonly id: string;
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  /** The place's facet this view shows, so a shot of that facet can use it; null when it shows none in particular. */
  readonly facetId: string | null;
  /** For the artist, never rendered: the story moment that needs this view. */
  readonly why: string;
  /** Composed by code from the measured wording (`composeLocationAngleInstruction`), never written by the planner. */
  readonly instruction: string;
}
/**
 * THE DIRECTOR'S COUNT (owner, 2026-11-18: "are we setting a limit based on length and director recommendations"):
 * about how many of the film's shots happen in this place, and so how many views it should have, so shots in a row
 * there do not start from one picture. A starting point the artist goes past freely, never a cap.
 */
export interface FilmPlaceViewsAdvice { readonly shots: number; readonly views: number; readonly why: string }
export interface FilmPlaceAnglesV1 { readonly placeId: string; readonly angles: readonly FilmAngleV1[]; readonly recommended?: FilmPlaceViewsAdvice }
export interface FilmAnglesV1 { readonly version: 1; readonly places: readonly FilmPlaceAnglesV1[] }

/* Several of a kind since a place keeps any number of views (side from the left and from the right, two closers). */
export const FILM_ANGLES_PER_PLACE_MAX = 6;

function angle(raw: unknown, path: string, placeId: string, at: number): FilmAngleV1 {
  const row = read.object(raw, path);
  for (const key of Object.keys(row)) if (!["id", "kind", "toward", "from", "facetId", "why", "instruction"].includes(key)) read.fail(`${path}.${key}`, "is not an angle field");
  const kind = read.oneOf(row.kind, `${path}.kind`, LOCATION_ANGLE_KINDS);
  const toward = read.text(row.toward, `${path}.toward`, { max: 80 }).trim();
  const from = row.from === null || row.from === undefined ? null : read.oneOf(row.from, `${path}.from`, ["left", "right"] as const);
  const problem = locationAngleProblem({ kind, toward, from });
  if (problem) read.fail(path, problem.replace(/\.$/, ""));
  const facetId = row.facetId === null || row.facetId === undefined ? null : read.id(row.facetId, `${path}.facetId`);
  const why = read.text(row.why, `${path}.why`, { max: 240 }).trim();
  /* Derived, never authored: an edit that changes the thing or the wall gets the words for what it now says. */
  const instruction = composeLocationAngleInstruction({ kind, toward, from });
  /* A plan accepted before views could repeat named each by its kind; a new one numbers them in order. Both read. */
  const id = row.id === `${placeId}:${kind}` ? `${placeId}:${kind}` : `${placeId}:${at + 1}`;
  if (row.id !== undefined && row.id !== id) read.fail(`${path}.id`, `must be ${id}`);
  return { id, kind, toward, from, facetId, why, instruction };
}

/** The stored plan, as accepted or as the artist edited it. The instruction always equals the composed one. */
export function parseFilmAnglesV1(value: unknown): PlanningParse<FilmAnglesV1> {
  return read.guarded("The locations plan", () => {
    const raw = read.object(value, "angles");
    for (const key of Object.keys(raw)) if (!["version", "places"].includes(key)) read.fail(`angles.${key}`, "is not a plan field");
    if (raw.version !== undefined && raw.version !== 1) read.fail("angles.version", "must be 1");
    const places = read.list(raw.places, "angles.places", (entry, path) => {
      const row = read.object(entry, path);
      for (const key of Object.keys(row)) if (!["placeId", "angles", "recommended"].includes(key)) read.fail(`${path}.${key}`, "is not a place field");
      const placeId = read.id(row.placeId, `${path}.placeId`);
      let index = 0;
      const angles = read.list(row.angles, `${path}.angles`, (each, at) => angle(each, at, placeId, index++), { max: FILM_ANGLES_PER_PLACE_MAX });
      const seen = new Set<string>();
      for (const entry of angles) {
        const same = `${entry.kind}|${entry.toward.toLowerCase()}|${entry.from ?? ""}`;
        if (seen.has(same)) read.fail(`${path}.angles`, `asks for the same ${entry.kind} view toward ${entry.toward} twice; draw it more than once in the studio instead`);
        seen.add(same);
      }
      const recommended = row.recommended === undefined ? undefined : (() => {
        const advice = read.object(row.recommended, `${path}.recommended`);
        for (const key of Object.keys(advice)) if (!["shots", "views", "why"].includes(key)) read.fail(`${path}.recommended.${key}`, "is not an advice field");
        return { shots: read.number(advice.shots, `${path}.recommended.shots`, { min: 0, max: 200, integer: true }),
          views: read.number(advice.views, `${path}.recommended.views`, { min: 0, max: 12, integer: true }),
          why: read.text(advice.why, `${path}.recommended.why`, { max: 240 }).trim() };
      })();
      return { placeId, angles, ...(recommended ? { recommended } : {}) };
    }, { max: 32 });
    const ids = new Set<string>();
    for (const place of places) { if (ids.has(place.placeId)) read.fail("angles.places", `names ${place.placeId} twice`); ids.add(place.placeId); }
    return { version: 1 as const, places };
  });
}

/** The Director's proposal, held to the accepted places: every place once, facets that exist, nothing else. */
export function parseFilmAnglesProposal(value: unknown, places: readonly FilmPlaceV1[]): PlanningParse<FilmAnglesV1> {
  const parsed = parseFilmAnglesV1(value);
  if (!parsed.ok) return parsed;
  const want = places.map((place) => place.id), got = parsed.value.places.map((place) => place.placeId);
  const missing = want.filter((id) => !got.includes(id)), extra = got.filter((id) => !want.includes(id));
  if (missing.length || extra.length) return { ok: false, error: `The locations plan must list every accepted place once: ${[missing.length ? `missing ${missing.join(", ")}` : "", extra.length ? `not a place: ${extra.join(", ")}` : ""].filter(Boolean).join("; ")}.` };
  for (const row of parsed.value.places) {
    const place = places.find((entry) => entry.id === row.placeId)!;
    /* A PLACE SHE CAN STAND IN (owner's film, 2026-12-05: "I need scenes where bandwidth can be in there", of close-ups of ice and foam, and "the from the left and from the right look the same"). A close view goes to one of the place's marks, where a person can be: aimed at ice or a texture it drew foam, plastic grass and a blank, at a rock a new shot with sand to stand on (MEASURED_REFERENCE §8du). Outdoors a step to one side barely moves anything far away, so two side views are one picture twice. */
    const closeTo = row.angles.find((each) => each.kind === "closer" && !place.furniture.some((mark) => locationAngleTargetNamedIn(each.toward, [mark]) || locationAngleTargetNamedIn(mark, [each.toward])));
    if (closeTo) return { ok: false, error: `A close view of ${row.placeId} goes to a place where a person can stand: "${closeTo.toward}" is not one of its marks (${place.furniture.map((mark) => `"${mark}"`).join(", ")}). Aim it at one of those, or show that part of the place with a reverse.` };
    if (place.setting === "exterior" && row.angles.filter((each) => each.kind === "side").length > 1) return { ok: false, error: `${row.placeId} is outdoors, where two side views come out as one picture twice. Keep one side view at most, and show other parts of it with reverse.` };
    for (const each of row.angles) if (each.facetId !== null && !place.facets.some((facet) => facet.id === each.facetId)) {
      return { ok: false, error: `The ${each.kind} angle of ${row.placeId} names facet ${each.facetId}, which that place does not have.` };
    }
  }
  return { ok: true, value: { version: 1, places: want.map((id) => parsed.value.places.find((row) => row.placeId === id)!) } };
}

/**
 * WHAT EACH PICTURE CAN SHOW (§8as: the model finds what is in the picture). A side or closer view is an edit of the
 * location's own picture, so its target must be named by that picture's words: the library location's description
 * when the place is kept as one, else the place's own words, from which its picture will be drawn. A reverse is drawn
 * from the place's words (§8cl), so those name its target.
 */
export function filmAngleTargetTexts(place: FilmPlaceV1, library: string | null, kind: LocationAngleKind): string[] {
  const own = [place.paragraph, ...place.furniture, ...place.practicalLights, ...place.facets.flatMap((facet) => [facet.subject, facet.paragraph])];
  if (LOCATION_ANGLE[kind].method === "draw") return library ? [...own, library] : own;
  return library ? [library] : own;
}

/** A target the picture does not name: a gate finding, so the pass retakes and the artist can reword it. */
export function filmAngleTargetFindings(plan: FilmAnglesV1, places: readonly FilmPlaceV1[], libraryWords: Readonly<Record<string, string | null>>): PlanningFinding[] {
  return plan.places.flatMap((row, at) => {
    const place = places.find((entry) => entry.id === row.placeId);
    if (!place) return [];
    return row.angles.flatMap((each, index) => {
      const library = libraryWords[row.placeId] ?? null;
      if (locationAngleTargetNamedIn(each.toward, filmAngleTargetTexts(place, library, each.kind))) return [];
      const where = LOCATION_ANGLE[each.kind].method === "edit" && library ? "the library location's own description" : "the place's own words";
      return [{ code: "ANGLE-TARGET", severity: "gate" as const, path: `places[${at}].angles[${index}].toward`, match: each.toward,
        message: `"${each.toward}" is not in ${where}. The ${LOCATION_ANGLE[each.kind].label.toLowerCase()} view is ${LOCATION_ANGLE[each.kind].method === "edit" ? "an edit of the location's picture" : "drawn from the place's words"}, so it can only look toward a thing those words name; use their exact words.` }];
    });
  });
}

/**
 * ANGLE-PASSAGE (`film-design-angles@4`, owner decision C, 2026-11-23): a place's passage, the door a person goes
 * through into another place of the film (`film-design-place@8`), with no planned view looking toward it. A shot at a
 * door starts from the set-up's kept view toward it, and with none from the place's wide picture, where the door is
 * small: Four Seasons take 7's close shot at the cabin door (set-up 4D, closer toward "heavy wooden door") had no view,
 * bound the wide, and drew another building in daylight. A closer or side view toward it answers it; a reverse is drawn
 * from words and shows another part of the place. A report: the artist decides which views to draw.
 */
export function filmAnglePassageFindings(plan: FilmAnglesV1, places: readonly FilmPlaceV1[]): PlanningFinding[] {
  return plan.places.flatMap((row, at) => {
    const place = places.find((entry) => entry.id === row.placeId);
    const doors = [...new Map((place?.passages ?? []).map((passage) => [passage.through, passage])).values()];
    return doors.flatMap((passage) => {
      const seen = row.angles.some((each) => each.kind !== "reverse"
        && (locationAngleTargetNamedIn(each.toward, [passage.through]) || locationAngleTargetNamedIn(passage.through, [each.toward])));
      if (seen || !place) return [];
      const into = places.find((entry) => entry.id === passage.placeId)?.name ?? passage.placeId;
      return [{ code: "ANGLE-PASSAGE", severity: "report" as const, path: `places[${at}].angles`, match: passage.through,
        message: `${place.name}'s "${passage.through}" leads into ${into}, and no view of ${place.name} looks toward it. A shot at a door starts from the place's view toward it, else from its wide picture, where the door is small: in testing, a close shot at a cabin door started from the wide and drew a different building in daylight. Plan a closer view toward "${passage.through}".` }];
    });
  });
}

/** Every render-bound field of the plan: the target (composed into the wording) and the wording itself. */
export function filmAngleRenderFields(plan: FilmAnglesV1): { path: string; text: string }[] {
  return plan.places.flatMap((row, at) => row.angles.flatMap((each, index) => [
    { path: `places[${at}].angles[${index}].toward`, text: each.toward },
  ]));
}
