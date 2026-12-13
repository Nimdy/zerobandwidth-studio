import { planningArtifactStaleness, planningJsonValue, planningSha, type PlanningInputs, type PlanningStaleReason } from "./staleness";
import { filmLookBindingProjection, filmPresenceBindingProjection, isLibraryOverrideRef, parseLibraryOverrideRef, planningLookPartsKey } from "./library-scope";
import type { JsonValue } from "@/lib/receipts/types";

/**
 * WHAT A SWAP OR REMOVAL WOULD PUT OUT OF DATE, BEFORE THE ARTIST CONFIRMS IT
 * (owner, 2026-11-16: "make sure it doesnt impact anything down the road").
 * Pure, no writes: given the film's accepted versions and the current inputs
 * now and as they would be after the change, it says which stages and keys go
 * out of date and why (from what each recorded), which of those Update carries
 * forward keeping the artist's choices, which follow once the look is updated,
 * and what stays. The server reads the rows and maps
 * (`film-library-impact-server.ts`); the screen says it in plain words.
 */

export interface FilmImpactVersion {
  readonly stage: string;
  readonly kind: string;
  readonly key: string;
  readonly version: number;
  readonly locked: boolean;
  readonly inputs: PlanningInputs;
  readonly contentSha: string;
  readonly content: JsonValue;
  /** The key's label on the screen (a place's name); the stage's own name when absent. */
  readonly label?: string;
}

/** The look as Update would carry it forward (its content sha and parts), when the look would be carried forward at all. */
export interface FilmImpactCarriedLook {
  readonly contentSha: string;
  /** `planningLookPartsKey` value: the parts' shas. */
  readonly parts: string;
}

export interface FilmImpactChange {
  readonly kind: "character" | "location";
  readonly id: string;
  readonly name: string;
  readonly to: string | null;
  readonly toName: string | null;
}

export type FilmImpactUpdate = "carry-forward" | "pass" | "locked";

export interface FilmImpactEntry {
  readonly stage: string;
  readonly key: string;
  readonly name: string;
  /** Why, in plain words, from what it recorded. */
  readonly why: string;
  readonly update: FilmImpactUpdate;
  /** "now": out of date as soon as the change is saved; "after-look": once the look is updated (it read the look's cast or a place's binding). */
  readonly when: "now" | "after-look";
  readonly reasons: readonly string[];
}

export interface FilmLibraryImpact {
  readonly affected: readonly FilmImpactEntry[];
  readonly stays: readonly { readonly stage: string; readonly key: string; readonly name: string }[];
  /** The artist's decisions that stay as they are, in plain words. */
  readonly keeps: readonly string[];
  /** Key frames of the chosen look that bind a changed record. */
  readonly frames: number;
  readonly sentence: string;
}

/** The short name of each Film stage on the impact sheet. */
export const FILM_IMPACT_STAGE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "film-notes": "Story breakdown", "film-look": "Look", "film-design-style": "Visual style", "film-design-presence": "Cast",
  "film-design-place": "Places", "film-design-props": "Props", "film-design-angles": "Locations plan", "film-scenes": "Scene timing", "film-blocking": "Blocking", "film-shots": "Shot list",
});
const CARRIED = new Set(["film-look", "film-design-presence"]);

const changeWords = (change: FilmImpactChange) => change.to === null ? `Removing ${change.name}` : `Swapping ${change.name} for ${change.toName ?? change.to}`;

/** The chosen pitch of an accepted look (loosely: the server already validated it). */
function chosenPitch(content: JsonValue): { letter: string; keyFrames: { title?: string; characterId?: string | null; characterIds?: string[] }[]; places: { id?: string; name?: string; locationId?: string }[] } | null {
  const look = content as { chosen?: unknown; pitches?: unknown };
  if (!look || typeof look !== "object" || typeof look.chosen !== "string" || !Array.isArray(look.pitches)) return null;
  const pitch = (look.pitches as { letter?: unknown }[]).find((row) => row && row.letter === look.chosen) as never;
  return pitch ? { ...(pitch as object), letter: look.chosen } as never : null;
}

function overrideIds(reasons: readonly PlanningStaleReason[]): { kind: string; id: string; to: string | null }[] {
  return reasons.flatMap((reason) => { const parsed = parseLibraryOverrideRef(reason.input); return parsed ? [parsed] : []; });
}

function whyWords(version: FilmImpactVersion, reasons: readonly PlanningStaleReason[], changes: readonly FilmImpactChange[], when: "now" | "after-look"): string {
  const ids = overrideIds(reasons), named = (id: string) => changes.find((row) => row.id === id || row.to === id)?.name ?? id;
  if (version.stage === "film-look") {
    const pitch = chosenPitch(version.content);
    const bits: string[] = [];
    for (const change of ids) {
      if (change.kind === "character") {
        const frames = (pitch?.keyFrames ?? []).filter((frame) => frame.characterId === change.id || frame.characterIds?.includes(change.id)).length;
        bits.push(`casts ${named(change.id)}${frames ? ` in ${frames} key frame${frames === 1 ? "" : "s"}` : ""}`);
      } else {
        const places = (pitch?.places ?? []).filter((place) => place.locationId === change.id).map((place) => place.name ?? place.id);
        bits.push(`stages ${places.join(" and ") || "a place"} in ${named(change.id)}`);
      }
    }
    return `Look ${pitch?.letter ?? ""} ${bits.join("; ") || "reads this record"}.`.replace(/\s+/g, " ");
  }
  if (version.stage === "film-design-presence") return when === "after-look" ? "How the cast appears follows the look's cast." : `How ${ids.map((row) => named(row.id)).join(" and ") || "the cast"} appears.`;
  if (version.stage === "film-design-place") return when === "after-look" ? `The look stages ${version.label ?? version.key} in another library place.` : `${version.label ?? version.key} is designed on ${ids.length ? named(ids[0].id) : "the place the look binds"}.`;
  return when === "after-look" ? "It reads the whole look, so it follows once the look is updated." : "It reads this record.";
}

/**
 * The impact of the film's library going from `before` to `after` (the current
 * inputs now and with the change applied). `carriedLook`, when given, is the
 * look as Update would carry it forward; versions that read the look are then
 * checked against it, so the cast design and a re-bound place show as going
 * out of date once the look is updated, and the style, props and other places
 * show as staying.
 */
export function filmLibraryImpact(input: {
  readonly versions: readonly FilmImpactVersion[];
  readonly before: ReadonlyMap<string, string>;
  readonly after: ReadonlyMap<string, string>;
  readonly changes: readonly FilmImpactChange[];
  readonly carriedLook?: FilmImpactCarriedLook | null;
}): FilmLibraryImpact {
  const affected: FilmImpactEntry[] = [], stays: { stage: string; key: string; name: string }[] = [];
  const name = (version: FilmImpactVersion) => version.stage === "film-design-place" ? `${FILM_IMPACT_STAGE_NAMES[version.stage]}: ${version.label ?? version.key}` : FILM_IMPACT_STAGE_NAMES[version.stage] ?? version.stage;
  const look = input.versions.find((version) => version.stage === "film-look") ?? null;
  const afterLook = new Map(input.after);
  if (input.carriedLook && look) {
    afterLook.set("film.look:", input.carriedLook.contentSha);
    afterLook.set(planningLookPartsKey("film.look:", input.carriedLook.contentSha), input.carriedLook.parts);
  }
  const newly = (version: FilmImpactVersion, map: ReadonlyMap<string, string>) => {
    const was = new Set(planningArtifactStaleness(version, input.before).reasons.map((reason) => reason.input));
    return planningArtifactStaleness(version, map).reasons.filter((reason) => !was.has(reason.input));
  };
  for (const version of input.versions) {
    const now = newly(version, input.after);
    const later = now.length || version.stage === "film-look" || !input.carriedLook ? [] : newly(version, afterLook).filter((reason) => reason.input === "film.look:");
    const reasons = now.length ? now : later;
    if (!reasons.length) { stays.push({ stage: version.stage, key: version.key, name: name(version) }); continue; }
    const when = now.length ? "now" as const : "after-look" as const;
    const libraryOnly = reasons.every((reason) => isLibraryOverrideRef(reason.input) || reason.input === "film.look:");
    const update: FilmImpactUpdate = version.locked ? "locked" : CARRIED.has(version.stage) && libraryOnly ? "carry-forward" : "pass";
    affected.push({ stage: version.stage, key: version.key, name: name(version), why: whyWords(version, reasons, input.changes, when), update, when, reasons: reasons.map((reason) => reason.input) });
  }
  const pitch = look ? chosenPitch(look.content) : null;
  const changedCharacters = new Set(input.changes.filter((row) => row.kind === "character").map((row) => row.id));
  const frames = (pitch?.keyFrames ?? []).filter((frame) => (frame.characterId && changedCharacters.has(frame.characterId)) || frame.characterIds?.some((id) => changedCharacters.has(id))).length;
  const lookAffected = affected.some((entry) => entry.stage === "film-look");
  const keeps = ["Your story", "Story breakdown"];
  if (pitch) keeps.push(lookAffected ? `Look ${pitch.letter}: its title, palette, rule, places and frame words` : `Look ${pitch.letter}`);
  const style = input.versions.find((version) => version.stage === "film-design-style");
  if (style && !affected.some((entry) => entry.stage === "film-design-style")) keeps.push(style.locked ? "Visual style (locked)" : "Visual style");
  const places = stays.filter((row) => row.stage === "film-design-place").map((row) => row.name.replace(/^Places: /, ""));
  if (places.length) keeps.push(`Places: ${places.join(", ")}`);
  for (const row of stays) if (!["film-notes", "film-look", "film-design-style", "film-design-place"].includes(row.stage) && !keeps.includes(row.name)) keeps.push(row.name);
  return { affected, stays, keeps, frames, sentence: filmImpactSentence(input.changes, affected, keeps, frames, pitch?.letter ?? null) };
}

/** The impact in one plain paragraph, for the confirm sheet. */
export function filmImpactSentence(changes: readonly FilmImpactChange[], affected: readonly FilmImpactEntry[], keeps: readonly string[], frames: number, letter: string | null): string {
  const what = changes.length ? changes.map(changeWords).join(", and ") : "This change";
  const parts = affected.map((entry) => entry.stage === "film-look" && frames ? `${entry.name}${letter ? ` ${letter}` : ""} (its cast and the ${frames} key frame${frames === 1 ? "" : "s"} it touches)`
    : entry.stage === "film-look" && letter ? `${entry.name} ${letter}` : entry.name);
  const head = affected.length ? `${what} affects: ${parts.join(", ")}.` : `${what} puts nothing you accepted out of date.`;
  const locked = affected.filter((entry) => entry.update === "locked").map((entry) => entry.name);
  return [head, keeps.length ? `${keeps.join(", ")} stay.` : "", locked.length ? `${locked.join(" and ")} ${locked.length === 1 ? "is" : "are"} locked, so ${locked.length === 1 ? "it stays" : "they stay"} as accepted until you unlock ${locked.length === 1 ? "it" : "them"}.` : "",
    affected.length ? "Nothing changes until you press Update on each; Update keeps your choices where it can." : ""].filter(Boolean).join(" ");
}

/** The value `planningLookPartsKey` carries for one cast design version: its binding-free part's sha. */
export function filmPresencePartsValue(content: JsonValue): string | null {
  const parts = filmPresenceBindingProjection(content);
  return parts ? JSON.stringify({ free: planningSha(planningJsonValue(parts.free)), cast: "", places: {} }) : null;
}

/** The value `planningLookPartsKey` carries for one look version: its parts' shas, or null for a look with no chosen pitch. */
export function filmLookPartsValue(content: JsonValue): string | null {
  const parts = filmLookBindingProjection(content);
  return parts ? JSON.stringify({ free: planningSha(planningJsonValue(parts.free)), cast: planningSha(planningJsonValue(parts.cast)), places: parts.places }) : null;
}
