import { CAST_POLICY_LIMIT } from "@/lib/projects/cast-policy";
import type { JsonValue } from "@/lib/receipts/types";
import { planningJsonValue } from "./staleness";
import { planningReader as read, type PlanningParse } from "./director-types";
import { MEDIUM_CASTS, PITCH_LETTERS, pitchPlaceId, type PitchLetter, type PitchMediumFamily, type PitchCastForm,
  type PitchCastV1, type PitchPaletteEntryV1, type PitchPlaceV1 } from "./look-types";
import { namedColour } from "./named-colours";

/** Film choices have scene identities, not song sections/layers. The production-design vocabulary is shared. */
export interface FilmPitchV1 {
  readonly letter: PitchLetter;
  readonly title: string;
  readonly logline: string;
  readonly idea: string;
  readonly visualLaw: string;
  readonly worldSentence: string;
  readonly anchors: readonly string[];
  readonly places: readonly PitchPlaceV1[];
  readonly palette: readonly PitchPaletteEntryV1[];
  readonly medium: { readonly family: PitchMediumFamily; readonly phrase: string };
  readonly capture: string | null;
  readonly styleId: string | null;
  readonly styleName: string | null;
  readonly castForm: PitchCastForm;
  readonly cast: readonly PitchCastV1[];
  readonly story: readonly { readonly sceneId: string; readonly intention: string; readonly placeIds: readonly string[] }[];
  readonly keyFrames: readonly { readonly title: string; readonly sceneId: string; readonly placeId: string;
    readonly presence: "none" | "anonymous" | "cast" | "ensemble"; readonly characterId: string | null; readonly characterIds?: readonly string[];
    readonly size: "wide" | "medium" | "close" | "detail" | "fill" | "open"; readonly words: string }[];
  readonly risks: readonly { readonly what: string; readonly axis: string }[];
}
export interface FilmLookV1 { readonly version: 1; readonly pitches: readonly FilmPitchV1[]; readonly chosen: PitchLetter | null }
function dense<T>(value: unknown, path: string, each: (value: unknown, path: string) => T, max = 256): T[] {
  if (Array.isArray(value)) for (let at = 0; at < value.length; at++) if (!Object.hasOwn(value, at)) read.fail(path, "has a missing entry");
  return read.list(value, path, each, { max });
}
function exactKeys(raw: Record<string, unknown>, keys: readonly string[], path: string): void {
  if (Object.keys(raw).some((key) => !keys.includes(key))) read.fail(path, "has unsupported fields");
}
function text(value: unknown, path: string, max = 600): string { return read.text(value, path, { max }); }
function pitch(value: unknown, path: string, letter: PitchLetter): FilmPitchV1 {
  const raw = read.object(value, path);
  exactKeys(raw, ["letter", "title", "logline", "idea", "visualLaw", "worldSentence", "anchors", "places", "palette", "medium", "capture", "styleId", "styleName", "castForm", "cast", "story", "keyFrames", "risks"], path);
  if (raw.letter !== letter) read.fail(path + ".letter", `must be ${letter}`);
  const palette = dense(raw.palette, path + ".palette", (entry, at) => {
    const row = read.object(entry, at), colour = namedColour(text(row.name, at + ".name", 60));
    if (!colour) return read.fail(at + ".name", "must name a colour in the shared vocabulary");
    if (row.hex !== undefined && row.hex !== colour.hex) read.fail(at + ".hex", "must match the named colour");
    return { name: colour.name, hex: colour.hex, role: text(row.role, at + ".role", 160), group: read.id(row.group, at + ".group") };
  }, 16);
  if (!palette.length) read.fail(path + ".palette", "must name at least one colour");
  const groups = new Set(palette.map((row) => row.group));
  const places = dense(raw.places, path + ".places", (entry, at): PitchPlaceV1 => {
    const row = read.object(entry, at), name = text(row.name, at + ".name", 80), id = pitchPlaceId(name);
    if (row.id !== undefined && row.id !== id) read.fail(at + ".id", "must match its name-derived identity");
    const paletteGroup = read.id(row.paletteGroup, at + ".paletteGroup");
    if (!groups.has(paletteGroup)) read.fail(at + ".paletteGroup", "is outside this pitch");
    /* Optional library binding (look@6). Absent or null is a new place, so every earlier version reads as it was. */
    const locationId = row.locationId === undefined || row.locationId === null ? null : text(row.locationId, at + ".locationId", 128);
    if (locationId !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(locationId)) read.fail(at + ".locationId", "must be a library location id");
    return { id, name, oneLine: text(row.oneLine, at + ".oneLine", 400), kind: read.oneOf(row.kind, at + ".kind", ["built", "natural", "abstract"] as const),
      timeOfDay: text(row.timeOfDay, at + ".timeOfDay", 40), paletteGroup,
      ...(row.scale === undefined ? {} : { scale: read.oneOf(row.scale, at + ".scale", ["vast", "room", "close"] as const) }),
      ...(locationId === null ? {} : { locationId }),
      /* Optional (look@7): absent or null on every earlier pitch, which reads exactly as it was. */
      ...(row.setting === undefined || row.setting === null ? {} : { setting: read.oneOf(row.setting, at + ".setting", ["interior", "exterior"] as const) }) };
  }, 32);
  if (!places.length) read.fail(path + ".places", "must name a place");
  read.uniqueIds(places, path + ".places");
  const placeIds = new Set(places.map((entry) => entry.id));
  /* A PLACE IS NAMED THREE WAYS (2026-11-16). With the film's library in the prompt the planner names a scene's place by
     its name ("Circuit Vault") or by its bound library id as often as by the code id ("circuit-vault"), and each one cost
     a repair round: a live look took 18.5 minutes for three. All three name one place of this pitch exactly, so they read
     as its code id; anything else is still refused. */
  const placeRef = (entry: unknown, at: string): string => {
    if (typeof entry === "string") {
      const wanted = entry.trim(), lower = wanted.toLowerCase();
      const place = places.find((row) => row.id === wanted) ?? places.find((row) => row.name.trim().toLowerCase() === lower)
        ?? places.find((row) => "locationId" in row && row.locationId === wanted)
        /* And its id written with the name's own accents (owner's film, 2026-12-04: "hvervárgata-crag" threw away three finished
           looks and had them all written again). */
        ?? places.find((row) => row.id === pitchPlaceId(wanted));
      if (place) return place.id;
    }
    return read.id(entry, at);
  };
  const castForm = read.oneOf(raw.castForm, path + ".castForm", ["human", "drawn", "light-being", "nobody"] as const);
  const cast = dense(raw.cast, path + ".cast", (entry, at): PitchCastV1 => {
    const row = read.object(entry, at), why = text(row.why, at + ".why", 300);
    return row.needs !== undefined ? { needs: text(row.needs, at + ".needs", 160), why }
      : { characterId: text(row.characterId, at + ".characterId", 128), form: text(row.form, at + ".form", 80), why };
  }, 32);
  if (castForm === "nobody" && cast.length) read.fail(path + ".cast", "cannot cast someone when castForm is nobody");
  const ids = cast.flatMap((entry) => "characterId" in entry ? [entry.characterId] : []);
  if (new Set(ids).size !== ids.length) read.fail(path + ".cast", "repeats a character");
  const mediumRow = read.object(raw.medium, path + ".medium");
  const medium = { family: read.oneOf(mediumRow.family, path + ".medium.family", Object.keys(MEDIUM_CASTS) as PitchMediumFamily[]), phrase: read.text(mediumRow.phrase, path + ".medium.phrase", { max: 300 }) };
  const story = dense(raw.story, path + ".story", (entry, at) => {
    const row = read.object(entry, at), sceneId = text(row.sceneId, at + ".sceneId", 200);
    const named = dense(row.placeIds, at + ".placeIds", (entry, path) => placeRef(entry, path), 32);
    if (!named.length || new Set(named).size !== named.length || named.some((id) => !placeIds.has(id))) read.fail(at + ".placeIds", "must name distinct places in this pitch");
    return { sceneId, intention: text(row.intention, at + ".intention", 600), placeIds: named };
  });
  if (!story.length || new Set(story.map((row) => row.sceneId)).size !== story.length) read.fail(path + ".story", "needs distinct source scene identities");
  const scenes = new Map(story.map((row) => [row.sceneId, row]));
  const keyFrames = dense(raw.keyFrames, path + ".keyFrames", (entry, at) => {
    const row = read.object(entry, at), sceneId = text(row.sceneId, at + ".sceneId", 200), placeId = placeRef(row.placeId, at + ".placeId");
    if (!scenes.get(sceneId)?.placeIds.includes(placeId)) read.fail(at, "must reference its scene and a place that scene names");
    const presence = read.oneOf(row.presence, at + ".presence", ["none", "anonymous", "cast", "ensemble"] as const);
    const characterId = row.characterId === null ? null : text(row.characterId, at + ".characterId", 128);
    if ((presence === "cast" && (!characterId || !ids.includes(characterId))) || (presence !== "cast" && characterId !== null)) read.fail(at + ".characterId", "must agree with the frame's presence and pitch cast");
    const characterIds=presence==="ensemble"?dense(row.characterIds,at+".characterIds",(id,path)=>text(id,path,128),CAST_POLICY_LIMIT.ensemble):undefined;
    if(characterIds&&(characterIds.length!==CAST_POLICY_LIMIT.ensemble||new Set(characterIds).size!==characterIds.length||characterIds.some(id=>!ids.includes(id))))read.fail(at+".characterIds","must retain both distinct ordered identities in this pitch");
    if(presence!=="ensemble"&&row.characterIds!==undefined)read.fail(at+".characterIds","belongs only to an ensemble frame");
    return { title: text(row.title, at + ".title", 80), sceneId, placeId, presence, characterId,...(characterIds?{characterIds}:{}),
      size: read.oneOf(row.size, at + ".size", ["wide", "medium", "close", "detail", "fill", "open"] as const), words: text(row.words, at + ".words", 1000) };
  }, 8);
  if (!keyFrames.length) read.fail(path + ".keyFrames", "needs a proposed proof frame");
  return { letter, title: text(raw.title, path + ".title", 80), logline: text(raw.logline, path + ".logline", 300), idea: text(raw.idea, path + ".idea", 2000),
    visualLaw: text(raw.visualLaw, path + ".visualLaw", 400), worldSentence: text(raw.worldSentence, path + ".worldSentence", 400),
    anchors: dense(raw.anchors, path + ".anchors", (entry, at) => text(entry, at, 120), 16), places, palette, medium,
    capture: raw.capture === null ? null : read.text(raw.capture, path + ".capture", { max: 600 }),
    styleId: raw.styleId === null ? null : text(raw.styleId, path + ".styleId", 128),
    styleName: raw.styleName === null ? null : read.text(raw.styleName, path + ".styleName", { max: 120 }), castForm, cast, story, keyFrames,
    risks: dense(raw.risks, path + ".risks", (entry, at) => { const row = read.object(entry, at); return { what: text(row.what, at + ".what", 400), axis: text(row.axis, at + ".axis", 80) }; }, 16) };
}
export function parseFilmLookV1(value: unknown): PlanningParse<FilmLookV1> {
  return read.guarded("The Film look", () => {
    const raw = read.object(value, "film.look"); exactKeys(raw, ["version", "pitches", "chosen"], "film.look");
    if (raw.version !== 1) read.fail("film.look.version", "must be 1");
    const pitches = dense(raw.pitches, "film.look.pitches", (entry, at) => pitch(entry, at, PITCH_LETTERS[Number(at.match(/\[(\d+)\]$/)?.[1])]), 3);
    if (pitches.length !== 3) read.fail("film.look.pitches", "must contain exactly A, B and C");
    return { version: 1, pitches, chosen: raw.chosen === null ? null : read.oneOf(raw.chosen, "film.look.chosen", PITCH_LETTERS) };
  });
}
export function chosenFilmPitch(value: unknown): FilmPitchV1 | null {
  const parsed = parseFilmLookV1(value);
  return parsed.ok && parsed.value.chosen ? parsed.value.pitches.find((pitch) => pitch.letter === parsed.value.chosen) ?? null : null;
}
/** Selection changes only the choice; no pass calls it to adopt its own proposal. */
export function chooseFilmLook(value: unknown, choice: string): PlanningParse<FilmLookV1> {
  const parsed = parseFilmLookV1(value);
  return parsed.ok ? parseFilmLookV1({ ...parsed.value, chosen: choice }) : parsed;
}

/** Acceptance validates the declaration but records only the explicit choice change.
 * A recorded artist version may intentionally keep edge whitespace in its prose. */
export function chooseRecordedFilmLook(value: unknown, choice: string): PlanningParse<JsonValue> {
  const checked = chooseFilmLook(value, choice); if (!checked.ok) return checked;
  return read.guarded("The recorded Film choice", () => {
    const raw = planningJsonValue(value);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return read.fail("film.look", "must be an object");
    return { ...raw, chosen: choice };
  });
}
