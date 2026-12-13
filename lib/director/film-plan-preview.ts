/**
 * THE DIRECTOR'S PLAN, SEEN ON THE BOARD (owner, 2026-11-17, a screenshot of Board: "the UI UX is bad... this is
 * confusing for new users... they should see stuff the AI Director should have generated placeholders for
 * scenes/shots"). The Board said "No panels yet. Add one to start sketching." while the Director's scene timing, six
 * shots with their places and what happens in each, sat behind a folded "Review (1)", and its length (0:08 against a
 * 3:00 target) was visible nowhere.
 *
 * This reads the scene timing in hand (the newest current draft, else the accepted version) and, where the Director
 * has written them, the shot list's titles, and lays them out as placeholders: each scene and its shots, how long each
 * runs, where it happens, and the plan's length against the film's target. It decides nothing and accepts nothing.
 */
import { filmPlaceKey } from "@/lib/director/film-references";
import { FILM_CLIP_LEAD_SECONDS, FILM_MAX_SHOT_SECONDS, FILM_MIN_SHOT_SECONDS, FILM_MIN_TAKE_SECONDS, filmMaxShotFrames, filmMinTakeFrames } from "@/lib/projects/storyboard-board-types";
import { filmDirectorSceneId, isFilmDirectorSceneId } from "@/lib/projects/film-board-types";
import { FILM_SETUP_KINDS, zoneInView, type FilmBlockingSetupV1, type FilmSceneBlockingV1 } from "@/lib/projects/planning/film-continuity";

interface ArtifactRow {
  readonly id: string;
  readonly kind: string;
  readonly key: string;
  readonly version: number;
  readonly status: string;
  readonly stale?: boolean;
  readonly content: unknown;
}

export interface FilmPlanShotPlaceholder {
  readonly number: number;
  /** The plan's own address for this shot: its source scene and slot, as a Film board panel records them. */
  readonly sceneId: string;
  readonly slot: number;
  /** Where it starts in the film and how long it holds, in the plan's frames. */
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly seconds: number;
  readonly startSeconds: number;
  readonly placeKey: string;
  readonly placeName: string;
  /** The library location the accepted place is kept as, for its picture. */
  readonly locationId: string | null;
  readonly what: string;
  /** The shot list's title for this shot, once the Director has written it. */
  readonly title: string | null;
  /** The shot list's production plan for this shot, once the Director has written it. */
  readonly plan: FilmShotPlan | null;
  /**
   * Set only on the timeline's view of a plan DRAFT (spec P2, `filmPlanPreviewWithDraft`): the shot's draft key, whether
   * the draft changes its place or hold, and whether it is a new shot copied from this placeholder's (which has no panel
   * or Shot of its own yet). The address and frames above stay the accepted plan's, so a moved shot keeps its panel.
   */
  readonly draft?: { readonly key: string; readonly changed: boolean; readonly copy: boolean };
}

/**
 * ONE SHOT'S PRODUCTION PLAN, IN WORDS AND IN SHAPES (owner, 2026-11-17: "there is no sketch of bandwidth on the
 * areas, motion direction for both camera and chars... it's the same look of the location"). Read from the shot
 * list's recorded visual: the framing and how big the frame holds its subject, where the cast stands, which part of
 * the place, how they look and what they do, the camera move and what it ends on, and the props.
 */
export interface FilmShotPlan {
  readonly frame: string;
  /** How much of the place the frame holds, for drawing: the crop and the figure's size. */
  readonly scale: "wide" | "medium" | "close" | "detail";
  readonly placement: "left" | "right" | "centre" | null;
  /** The part of the place the shot is in (the place design's facet). */
  readonly part: string | null;
  /** Who is in frame. `travel` only where a blocked shot list moves them in this shot (absent otherwise). */
  readonly cast: readonly { readonly name: string; readonly libraryId: string | null; readonly distant: boolean; readonly travel?: FilmShotTravel }[];
  /** A person in the shot who is not in the cast, as the plan names them. */
  readonly someone: string | null;
  readonly look: string | null;
  readonly action: string | null;
  /** What moves in the shot (the board's pink arrow). */
  readonly moves: string | null;
  /** The camera's move and what it ends on (the board's cyan arrow). */
  readonly camera: { readonly move: string; readonly words: string; readonly destination: string | null } | null;
  readonly props: readonly string[];
  /** The picture's words, as the sketch is drawn from them. */
  readonly words: string;
}

/**
 * ONE PERSON'S MOVE ACROSS A SHOT, FROM THE BLOCKING (owner, 2026-11-19, a built Film's Board: "i thought we had
 * sketches as well that showed how the char was to move and camera"). A version-2 shot list records where each person
 * in frame starts and ends (`FilmShotContinuityV1`); the shot's set-up sees each zone in a third of the frame and at a
 * distance (`zoneInView`). Across: the thirds differ, and the plan frame draws a pink arrow from where they start to
 * where they end. In depth: one third, and they come toward the lens or go away from it. Drawing and the card's words
 * only; nothing here reaches render text.
 */
export interface FilmShotTravel {
  readonly from: "left" | "centre" | "right";
  readonly to: "left" | "centre" | "right";
  /** Set only where they stay in one third. */
  readonly depth: "toward" | "away" | null;
  /** The blocking's zones they start and end at (the place's furniture). */
  readonly start: string;
  readonly end: string;
}

/* A shot's blocking, read loosely from the shot list's recorded copy: the scene its slot is in and the set-up it is shot from. */
type ShotBlocking = { readonly scene: Pick<FilmSceneBlockingV1, "zones" | "setups">; readonly setup: FilmBlockingSetupV1; readonly continuity: Record<string, unknown> };

/* One scene of a recorded blocking, kept only with the fields the drawing reads, each of the right kind. */
function blockingScenes(value: unknown): (Pick<FilmSceneBlockingV1, "firstSlot" | "slotCount" | "zones" | "setups">)[] {
  return rows(record(value)?.scenes).map(record).flatMap((scene) => {
    const firstSlot = count(scene?.firstSlot), slotCount = count(scene?.slotCount);
    if (!scene || firstSlot === null || slotCount === null) return [];
    const zones = rows(scene.zones).map(record).flatMap((zone) => zone && words(zone.furniture) && count(zone.x) !== null && count(zone.depth) !== null
      ? [{ furniture: words(zone.furniture), x: count(zone.x)!, depth: count(zone.depth)! }] : []);
    const setups = rows(scene.setups).map(record).flatMap((setup): FilmBlockingSetupV1[] => setup && words(setup.id) && (FILM_SETUP_KINDS as readonly unknown[]).includes(setup.kind) && words(setup.toward)
      ? [{ id: words(setup.id), kind: setup.kind as FilmBlockingSetupV1["kind"], from: setup.from === "left" || setup.from === "right" ? setup.from : null, toward: words(setup.toward), facetId: null }] : []);
    return [{ firstSlot, slotCount, zones, setups }];
  });
}

/** Where one person in frame moves in a blocked shot, or null when they hold their place or the set-up loses them. */
function travelOf(characterId: string, blocked: ShotBlocking): FilmShotTravel | null {
  const row = rows(blocked.continuity.cast).map(record).find((entry) => entry?.characterId === characterId && entry.inFrame === true);
  const start = words(record(row?.start)?.zone), end = words(record(row?.end)?.zone);
  if (!start || !end || start === end) return null;
  const from = zoneInView(start, blocked.setup, blocked.scene), to = zoneInView(end, blocked.setup, blocked.scene);
  if (!from || !to) return null;
  if (from.side !== to.side) return { from: from.side, to: to.side, depth: null, start, end };
  /* One depth step moves a zone a whole unit along the view; a sideways step inside one third barely moves it. */
  const nearer = to.distance - from.distance;
  return Math.abs(nearer) < 0.25 ? null : { from: from.side, to: to.side, depth: nearer < 0 ? "toward" : "away", start, end };
}

const HEAD_WORDS: Readonly<Record<string, string>> = {
  "profile-left": "in profile, facing left", "profile-right": "in profile, facing right", "three-quarter-left": "turned three-quarters left",
  "three-quarter-right": "turned three-quarters right", "from-behind": "seen from behind", "to-camera": "facing the camera",
};
const VIEWPOINT_WORDS: Readonly<Record<string, string>> = { above: "from above", below: "from below", level: "at eye level", side: "from the side" };

function frameOf(value: unknown): { frame: string; scale: FilmShotPlan["scale"] } {
  const frame = record(value);
  if (frame?.kind === "size") {
    const size = frame.size === "medium" || frame.size === "close" || frame.size === "detail" ? frame.size : "wide";
    return { frame: { wide: "Wide", medium: "Medium", close: "Close-up", detail: "Detail" }[size], scale: size };
  }
  if (frame?.kind === "fill") return { frame: `Filled by ${words(frame.subject) || "its subject"}, ${VIEWPOINT_WORDS[words(frame.viewpoint)] ?? "at eye level"}`, scale: "close" };
  if (frame?.kind === "open") return frame.distance === "medium" ? { frame: "Medium, open", scale: "medium" } : { frame: frame.distance === "extreme-wide" ? "Extreme wide, open" : "Wide, open", scale: "wide" };
  if (frame?.kind === "overhead") return { frame: `Overhead, on ${words(frame.subject) || "the place"}`, scale: "wide" };
  return { frame: "Framing not set", scale: "wide" };
}

function shotPlan(visual: unknown, names: { cast: ReadonlyMap<string, string>; things: ReadonlyMap<string, string>; parts: ReadonlyMap<string, string> }, blocked: ShotBlocking | null = null): FilmShotPlan | null {
  const raw = record(visual);
  if (!raw) return null;
  const presence = record(raw.presence), motion = record(raw.motion);
  const member = (id: unknown, distant: boolean) => {
    if (typeof id !== "string") return [];
    const travel = blocked ? travelOf(id, blocked) : null;
    return [{ name: names.cast.get(id) ?? "Someone in the cast", libraryId: names.cast.has(id) ? id : null, distant, ...(travel ? { travel } : {}) }];
  };
  const cast = presence?.kind === "cast" ? member(presence.characterId, false) : presence?.kind === "cast-distant" ? member(presence.characterId, true)
    : presence?.kind === "ensemble" ? rows(presence.members).flatMap((entry) => member(record(entry)?.characterId, false)) : [];
  const placement = raw.placement === "left" || raw.placement === "right" || raw.placement === "centre" ? raw.placement : null;
  const move = words(motion?.move);
  const head = HEAD_WORDS[words(raw.head)] ?? null, gaze = words(raw.gazeTarget);
  return {
    ...frameOf(raw.frame), placement,
    part: typeof raw.facetId === "string" ? names.parts.get(raw.facetId) ?? null : null,
    cast, someone: presence?.kind === "anonymous" ? words(presence.what) || null : null,
    look: [head, gaze ? `looking at ${gaze}` : null].filter(Boolean).join(", ") || null,
    action: words(raw.action) || null,
    moves: words(motion?.subject) || null,
    camera: move ? { move, words: move === "push-in" ? "pushes in" : move === "pull-back" ? "pulls back" : move, destination: words(motion?.destination) || null } : null,
    props: rows(raw.props).flatMap((id) => typeof id === "string" ? [names.things.get(id) ?? id.replace(/-+/g, " ")] : []),
    words: words(raw.words),
  };
}

/**
 * A FILM PANEL'S OWN PLAN (owner, 2026-11-19, a built Film's Board whose cards showed a picture, a number and a title and
 * nothing of the plan). The Board's plan comes from the Director's reading, which on a built film takes half a minute
 * (it identifies every still and clip) and may fail; until it arrives the timeline is read from the board alone. Every
 * Film panel records the shot list's picture fields it was built from (`StoryboardPanelPlanV1`: who is in frame, the
 * framing, the side, the head and gaze, the props, the move), so its card can keep its framing, figure, camera arrows
 * and motion from the panel itself. Null for a hand panel, or a plan that records no picture. No blocking is recorded on
 * a panel, so no move across the frame is drawn from it.
 */
export function filmPanelShotPlan(plan: unknown, names: { readonly castNames?: Readonly<Record<string, string>> } = {}): FilmShotPlan | null {
  const raw = record(plan);
  if (!raw || !record(raw.presence) || !record(raw.frame)) return null;
  return shotPlan(raw, { cast: new Map(Object.entries(names.castNames ?? {})), things: new Map(), parts: new Map() });
}

/** A place's key as the story names it (the last story place with that key), else the key in words. */
export function filmPlanPlaceName(placeKey: string, placeNames: readonly string[] = []): string {
  return [...placeNames].reverse().find((name) => filmPlaceKey(name) === placeKey) ?? (placeKey ? placeKey.replace(/-+/g, " ") : "No place named");
}

export interface FilmPlanScenePreview {
  /**
   * The Director's scene's own id (spec §9.4, P1): stored on the timing's scene (v2), else read from its story unit and
   * its place there by the server's rule (`filmDirectorSceneId`), so a timing recorded before scene ids reads the same.
   */
  readonly id: string;
  /** The story unit (the source scene of the treatment) this scene divides: `FilmPanelMetadataV1.sceneId`. */
  readonly unitId: string;
  readonly number: number;
  /** The scene's title, where the Director set the scenes up inside the story. */
  readonly title: string | null;
  /** The places its shots happen in, in order. */
  readonly places: readonly string[];
  readonly seconds: number | null;
  readonly startSeconds: number | null;
  readonly what: string;
  readonly timing: "declared" | "proposed" | "unresolved";
  readonly reason: string | null;
  readonly shots: readonly FilmPlanShotPlaceholder[];
  /** The Director has written this scene's shot list (its framing, cast, moves). */
  readonly planned: boolean;
}

export interface FilmPlanPreview {
  readonly status: "draft" | "accepted";
  readonly version: number;
  readonly fps: number;
  readonly totalSeconds: number | null;
  readonly targetSeconds: number | null;
  /** How the plan's length meets the film's target. */
  readonly fit: "fits" | "short" | "long" | "no-target" | "unresolved";
  /** Every timed story unit has its scenes set up (a plan recorded before scenes has none). */
  readonly scened: boolean;
  /** The Director chose at least one scene's length (the story gave none), so a miss is the Director's to fix. */
  readonly directorTimed: boolean;
  readonly shotCount: number;
  readonly scenes: readonly FilmPlanScenePreview[];
}

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const count = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const words = (value: unknown): string => typeof value === "string" ? value.trim() : "";

/** The version in hand: the newest current draft or accepted version (a newer draft is what the card asks about). */
function inHand(artifacts: readonly ArtifactRow[], kind: string, key?: string): ArtifactRow | null {
  return [...artifacts].filter((row) => row.kind === kind && (key === undefined || row.key === key) && !row.stale && (row.status === "draft" || row.status === "accepted"))
    .sort((a, b) => b.version - a.version)[0] ?? null;
}

/**
 * Each shot's hold bounds at a clock for a NEW timing, as the Director's are checked (`filmDirectorTakeFrameBounds`,
 * which lives with the planning parser and Node hashing, so the browser reads the same constants here; a test holds
 * them equal): 5 to 19 s on screen, a 5.6 to 19.6 s take with its 0.6 s still start (owner, 2026-12-06). An edit on the
 * timeline is held to these; a timing stored before still reads against the technical floor.
 */
export function filmPlanShotBounds(fps: number): { readonly minFrames: number; readonly maxFrames: number } {
  return { minFrames: filmMinTakeFrames(fps), maxFrames: filmMaxShotFrames(fps) };
}

/** A shot of a Director timing outside the Film's rule: why, numbered as the film plays. */
export interface FilmOffRuleShot { readonly number: number; readonly seconds: number; readonly why: "short" | "long" | "odd" }
/**
 * THE SHOTS OF A DIRECTOR TIMING OUTSIDE THE RULE (owner, 2026-12-06: "NO SHOTS should ever be below 5.6 seconds", "they
 * all should be", "we add .6 seconds to any shot"). A shot plays 5 to 19 whole seconds; only the last shot of a story unit
 * takes the odd frames its length leaves; a unit of one shot is exempt from the floor, as `directorFloor` exempts it. A
 * timing the Director drafted before (`film-scenes@6` and earlier) still reads, but it is never accepted while one of its
 * shots is outside: the card asks the Director to time the shots again, and the accept route refuses it. Read loosely: a
 * content that is not a timing has none.
 */
export function filmScenePlanOffRuleShots(content: unknown): readonly FilmOffRuleShot[] {
  const plan = content && typeof content === "object" ? content as { clock?: { fps?: unknown }; scenes?: unknown } : null;
  const fps = plan?.clock?.fps;
  if (typeof fps !== "number" || !Number.isInteger(fps) || fps < 1 || !Array.isArray(plan?.scenes)) return [];
  const min = filmMinTakeFrames(fps), max = filmMaxShotFrames(fps), off: FilmOffRuleShot[] = [];
  let number = 0;
  for (const scene of plan.scenes as { slots?: unknown }[]) {
    const slots = Array.isArray(scene?.slots) ? scene.slots as { durationFrames?: unknown }[] : [];
    slots.forEach((slot, at) => {
      number += 1;
      const frames = slot?.durationFrames;
      if (typeof frames !== "number") return;
      const seconds = Number((frames / fps).toFixed(2));
      if (slots.length > 1 && frames < min) off.push({ number, seconds, why: "short" });
      else if (frames > max) off.push({ number, seconds, why: "long" });
      else if (at < slots.length - 1 && frames % fps !== 0) off.push({ number, seconds, why: "odd" });
    });
  }
  return off;
}
/** The shots outside the rule said in the artist's words, as the card and the accept route say them. */
export function filmOffRuleSentence(off: readonly FilmOffRuleShot[]): string {
  const part = (why: FilmOffRuleShot["why"], says: string) => {
    const rows = off.filter((shot) => shot.why === why);
    if (!rows.length) return null;
    const named = rows.length <= 6 ? rows.map((shot) => `${shot.number} (${shot.seconds} s)`).join(", ") : `${rows.length} of them`;
    return `${rows.length === 1 ? "shot" : "shots"} ${named} ${says}`;
  };
  const parts = [part("short", `${off.filter((shot) => shot.why === "short").length === 1 ? "plays" : "play"} under ${FILM_MIN_SHOT_SECONDS} s`),
    part("long", `${off.filter((shot) => shot.why === "long").length === 1 ? "plays" : "play"} over ${FILM_MAX_SHOT_SECONDS} s`),
    part("odd", `${off.filter((shot) => shot.why === "odd").length === 1 ? "is not" : "are not"} whole seconds`)].filter((row): row is string => !!row);
  const said = parts.join("; ");
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}. Every Film shot plays ${FILM_MIN_SHOT_SECONDS} to ${FILM_MAX_SHOT_SECONDS} whole seconds, and its clip is made ${FILM_CLIP_LEAD_SECONDS} s longer for the still moment before anything moves: a ${FILM_MIN_TAKE_SECONDS} s take at the shortest.`;
}
/** The correction one press sends: the shots outside the rule, and the rule the Director times them again by. */
export function filmOffRuleNote(off: readonly FilmOffRuleShot[]): string {
  return `${filmOffRuleSentence(off)} Time the shots again: every shot ${FILM_MIN_SHOT_SECONDS} to ${FILM_MAX_SHOT_SECONDS} s, each as long as its action needs, every shot but a source scene's last in whole seconds; keep the same events in the same order and each scene's length.`;
}

/** "0:08", "3:00", "1:02:05". */
export function filmPlanClock(seconds: number): string {
  const whole = Math.round(seconds), hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), rest = whole % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** "1.3 s", "12 s". */
export function filmPlanSeconds(seconds: number): string {
  return `${seconds >= 10 || Number.isInteger(seconds) ? Math.round(seconds) : Math.round(seconds * 10) / 10} s`;
}

export function filmPlanPreview(input: {
  readonly artifacts: readonly ArtifactRow[] | null | undefined;
  /** The adopted story's places, to name each shot's place as the story does. */
  readonly placeNames?: readonly string[];
  /** The adopted story's cast names by library character id. */
  readonly castNames?: Readonly<Record<string, string>>;
}): FilmPlanPreview | null {
  const artifacts = input.artifacts ?? [];
  const plan = inHand(artifacts, "film.scenes");
  const content = record(plan?.content);
  if (!plan || !content) return null;
  const clock = record(content.clock), fps = count(clock?.fps);
  if (!fps || fps <= 0) return null;
  const names = new Map((input.placeNames ?? []).map((name) => [filmPlaceKey(name), name] as const));
  const keptAs = (placeKey: string): string | null => {
    const place = [...artifacts].filter((row) => row.kind === "film.design.place" && row.key === placeKey && row.status === "accepted" && !row.stale).sort((a, b) => b.version - a.version)[0];
    const id = record(place?.content)?.locationId;
    return typeof id === "string" && id ? id : null;
  };
  const accepted = (kind: string) => artifacts.filter((row) => row.kind === kind && row.status === "accepted" && !row.stale);
  const parts = new Map(accepted("film.design.place").flatMap((row) => rows(record(row.content)?.facets).map(record)
    .flatMap((facet) => facet && typeof facet.id === "string" && words(facet.subject) ? [[facet.id, words(facet.subject)] as const] : [])));
  const castPresence = accepted("film.design.presence").sort((a, b) => b.version - a.version)[0];
  const things = new Map(rows(record(castPresence?.content)?.nonPerson).map(record).flatMap((thing) => thing && words(thing.name) ? [[filmPlaceKey(words(thing.name)), words(thing.name)] as const] : []));
  const lookup = { cast: new Map(Object.entries(input.castNames ?? {})), things, parts };
  const sceneRows = rows(content.scenes).map(record).filter((row): row is Record<string, unknown> => !!row);
  let directorTimed = false;
  let scened = true;
  const scenes = sceneRows.flatMap((scene, at): FilmPlanScenePreview[] => {
    const timing = record(scene.timing), origin = timing?.origin === "declared" || timing?.origin === "proposed" ? timing.origin : "unresolved";
    if (origin === "proposed") directorTimed = true;
    const frames = count(scene.durationFrames), start = count(scene.startFrame), sceneId = words(scene.sceneId);
    const shots = inHand(artifacts, "film.shots", sceneId);
    const shotList = record(record(shots?.content)?.plan);
    /* A version-2 list carries the blocking it was planned from, whole: each shot's scene, set-up and states are read from it. */
    const blocking = shotList?.version === 2 ? blockingScenes(shotList.blocking) : [];
    const blockedAt = (row: Record<string, unknown>): ShotBlocking | null => {
      const continuity = record(row.continuity), slot = count(row.slot);
      const scene = slot === null ? undefined : blocking.find((entry) => slot >= entry.firstSlot && slot < entry.firstSlot + entry.slotCount);
      const setup = scene?.setups.find((entry) => entry.id === words(continuity?.setupId));
      return continuity && scene && setup ? { scene, setup, continuity } : null;
    };
    const planned = new Map(rows(shotList?.shots).map(record).filter((row): row is Record<string, unknown> => !!row)
      .flatMap((row) => typeof row.slot === "number" ? [[row.slot, { title: words(row.title) || null, plan: shotPlan(row.visual, lookup, blockedAt(row)) }] as const] : []));
    const shotRows = rows(scene.slots).map(record).filter((row): row is Record<string, unknown> => !!row).map((slot, index): FilmPlanShotPlaceholder => {
        const placeKey = words(slot.placeId), slotIndex = count(slot.slot) ?? index;
        return {
          number: index + 1,
          sceneId, slot: slotIndex,
          startFrame: (start ?? 0) + (count(slot.startFrame) ?? 0),
          durationFrames: count(slot.durationFrames) ?? 0,
          seconds: (count(slot.durationFrames) ?? 0) / fps,
          startSeconds: ((start ?? 0) + (count(slot.startFrame) ?? 0)) / fps,
          placeKey,
          placeName: names.get(placeKey) ?? (placeKey ? placeKey.replace(/-+/g, " ") : "No place named"),
          locationId: placeKey ? keptAs(placeKey) : null,
          what: words(slot.intention),
          title: planned.get(slotIndex)?.title ?? null,
          plan: planned.get(slotIndex)?.plan ?? null,
        };
      });
    const base: Pick<FilmPlanScenePreview, "timing" | "reason" | "planned" | "unitId"> = { timing: origin, reason: origin === "declared" ? null : words(timing?.reason) || null, planned: planned.size > 0, unitId: sceneId };
    const placesOf = (shots: readonly FilmPlanShotPlaceholder[]) => [...new Set(shots.map((shot) => shot.placeName))];
    const sequences = rows(scene.sequences).map(record).filter((row): row is Record<string, unknown> => !!row);
    if (!sequences.length) {
      if (shotRows.length > 0) scened = false;
      return [{ ...base, id: filmDirectorSceneId(sceneId, 1), number: count(scene.sceneNumber) ?? at + 1, title: null, places: placesOf(shotRows), seconds: frames === null ? null : frames / fps,
        startSeconds: start === null ? null : start / fps, what: words(scene.intention), shots: shotRows }];
    }
    /* The scenes the Director set up inside this story unit, each with its own shots, under the id it stores or reads. */
    return sequences.map((sequence, index) => {
      const first = count(sequence.firstSlot) ?? 0, shots = shotRows.slice(first, first + (count(sequence.slotCount) ?? 0));
      const id = isFilmDirectorSceneId(sequence.id) ? sequence.id : filmDirectorSceneId(sceneId, index + 1);
      return { ...base, id, number: index + 1, title: words(sequence.title) || null, places: placesOf(shots), seconds: shots.reduce((sum, shot) => sum + shot.seconds, 0),
        startSeconds: shots[0]?.startSeconds ?? null, what: words(sequence.intention), shots };
    });
  }).map((scene, index) => ({ ...scene, number: index + 1 }));
  const totalFrames = count(content.totalFrames), targetFrames = count(record(content.target)?.durationFrames);
  const fit = totalFrames === null ? "unresolved" : targetFrames === null ? "no-target" : totalFrames === targetFrames ? "fits" : totalFrames < targetFrames ? "short" : "long";
  return {
    status: plan.status === "accepted" ? "accepted" : "draft",
    version: plan.version,
    fps,
    totalSeconds: totalFrames === null ? null : totalFrames / fps,
    targetSeconds: targetFrames === null ? null : targetFrames / fps,
    fit, directorTimed, scened,
    shotCount: scenes.reduce((sum, scene) => sum + scene.shots.length, 0),
    scenes,
  };
}

/**
 * THE SCENE TIMING, READ ON THE CARD: its length against the target, then each scene's length, shots and what happens.
 * The first line is the fit; the card leads with it when the plan does not fill the film.
 */
export function filmScenesPlainLines(preview: FilmPlanPreview | null): string[] {
  if (!preview) return [];
  const lines: string[] = [];
  const total = preview.totalSeconds === null ? null : filmPlanClock(preview.totalSeconds);
  const target = preview.targetSeconds === null ? null : filmPlanClock(preview.targetSeconds);
  if (preview.fit === "short" || preview.fit === "long") lines.push(`The scenes run ${total} in all; your film's target is ${target}.`);
  else if (preview.fit === "fits") lines.push(`The scenes run ${total} in all, your film's target.`);
  else if (preview.fit === "no-target") lines.push(`The scenes run ${total} in all.`);
  else lines.push("Some scenes have no length yet.");
  for (const scene of preview.scenes.slice(0, 8)) {
    const lengths = scene.shots.map((shot) => shot.seconds);
    const range = lengths.length ? (Math.min(...lengths) === Math.max(...lengths) ? ` of ${filmPlanSeconds(lengths[0])}` : ` of ${filmPlanSeconds(Math.min(...lengths)).replace(" s", "")}–${filmPlanSeconds(Math.max(...lengths))}`) : "";
    const length = scene.seconds === null ? "no length yet" : `${filmPlanClock(scene.seconds)} in ${scene.shots.length} shot${scene.shots.length === 1 ? "" : "s"}${range}`;
    const where = scene.title && scene.places.length ? ` · ${scene.places.join(", ")}` : "";
    lines.push(`Scene ${scene.number}${scene.title ? ` · ${scene.title}` : ""} · ${length}${where}${scene.what ? `: “${scene.what}”` : ""}`);
  }
  if (preview.scenes.length > 8) lines.push(`…and ${preview.scenes.length - 8} more scenes.`);
  return lines;
}

/**
 * The Director's correction for a plan it timed off the target, with the exact numbers: the target in frames and
 * seconds, and each shot's hold bounds. Sent only by the artist's press.
 */
export function filmScenesTargetNote(preview: FilmPlanPreview): string | null {
  const bounds = filmPlanShotBounds(preview.fps);
  if ((preview.fit !== "short" && preview.fit !== "long") || preview.totalSeconds === null || preview.targetSeconds === null) return null;
  const total = Math.round(preview.totalSeconds * preview.fps), target = Math.round(preview.targetSeconds * preview.fps);
  return [
    `The scenes total ${total} frames (${filmPlanClock(preview.totalSeconds)}), but the film's target is ${target} frames (${filmPlanClock(preview.targetSeconds)}) at ${preview.fps} fps.`,
    `Time the scenes the story gives no length so that all scenes together total exactly ${target} frames.`,
    `Each shot holds between ${bounds.minFrames} and ${bounds.maxFrames} frames, so use as many shots as that length needs, up to 64 in a scene.`,
    "Keep the same events in the same order; give each new shot its own visible event.",
  ].join(" ");
}

/**
 * A TIMING WITH NO SCENES SET UP (owner, 2026-11-17: "it should be setting up scenes and then shots"). Recorded before
 * the timing set scenes up inside the story: the Director's correction asks it to, keeping the length and events.
 */
export function filmScenesSetUpNote(preview: FilmPlanPreview): string | null {
  if (preview.scened || preview.totalSeconds === null) return null;
  const total = Math.round(preview.totalSeconds * preview.fps);
  return [
    "Set up the scenes first, then the shots: divide the story into consecutive scenes wherever the place changes, time jumps or the purpose turns, each with a two-to-five word title and an intention, and give each scene its own shots in its place.",
    `Keep the film at exactly ${total} frames (${filmPlanClock(preview.totalSeconds)}) and the same events in the same order.`,
  ].join(" ");
}
