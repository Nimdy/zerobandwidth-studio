/**
 * A LOCATION'S KEPT VIEWS, MANY OF EACH KIND (owner, 2026-11-18: "keep this one? what if I want them all... and maybe
 * more? ... this should be a experience were new users are having fun generating differnet views and finding that
 * right one ... maybe I would want 8 more different concepts and then I might want them to be its own location later
 * too").
 *
 * A location used to keep ONE view of each angle, in the slots medium, detail and alternate. Its `coverage` is an
 * ordered list instead: any number of each kind, each the exact bytes of one drawing. A slot view kept before this
 * existed stays as stored and reads beside them.
 *
 * Pure and client-safe: the studio, the still panel and the server say which view is which with the same words.
 */
import { LOCATION_ANGLE, locationAngleProblem, type LocationAngleKind } from "./location-angles";

/** How many drawings of one intent a single press may admit, one Lab Run each. */
export const LOCATION_ANGLE_DRAW_COUNT_MAX = 8;

/* A coverage view's id is the Lab Run that drew it, which the Lab names with a UUID. */
const COVERAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether a value can be a coverage view's id (a Lab Run's UUID). A slot name ("detail") or a word ("wide") never is. */
export function isLocationCoverageId(value: unknown): value is string {
  return typeof value === "string" && COVERAGE_ID.test(value);
}

/** The thing as it reads after "toward", keeping the writer's own article ("the mirrored walls"). */
export function locationTargetPhrase(toward: string): string {
  const words = toward.trim().replace(/[.,;:]+$/, "");
  return /^(?:the|a|an|its|their|his|her)\s/i.test(words) ? words.replace(/^\w/, (first) => first.toLowerCase()) : `the ${words}`;
}

/** The artist's words for one kept view: "Side, toward the mirrored walls"; just the angle's label when no target is known. */
export function locationCoverageLabel(entry: { readonly kind: LocationAngleKind; readonly toward?: string | null }): string {
  const label = LOCATION_ANGLE[entry.kind].label;
  const toward = entry.toward?.trim();
  return toward ? `${label}, toward ${locationTargetPhrase(toward)}` : label;
}

/**
 * The picture's own words as phrases a view can look toward: its description split at commas, semicolons, full stops
 * and lines, each phrase once, only what an angle accepts (a thing, not a relation or camera equipment), in order.
 */
export function locationWordPhrases(description: string, max = 12): string[] {
  const seen = new Set<string>();
  return (description ?? "").split(/[,;.\n]/).map((part) => part.trim()).filter((part) => {
    const key = part.toLowerCase();
    if (part.length < 3 || part.length > 60 || seen.has(key) || locationAngleProblem({ kind: "closer", toward: part, from: null })) return false;
    seen.add(key);
    return true;
  }).slice(0, max);
}

/**
 * A NEW PLACE'S WORDS, MADE FROM ONE OF ITS PARENT'S VIEWS: the thing the view looks toward, then the parent's own
 * words, comma-joined the way a location's words are written. Nothing else is added (AGENTS.md: no description beats a
 * wrong description), and where the two do not fit the limit the parent's last phrases give way, never the thing.
 */
export function promotedLocationDescription(parentWords: string, toward: string, maxLength: number): string {
  const thing = toward.trim().replace(/^(?:the|a|an|its)\s+/i, "").replace(/[.,;:]+$/, "");
  const parts = (parentWords ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  while (parts.length > 0 && [thing, ...parts].join(", ").length > maxLength) parts.pop();
  const words = [thing, ...parts].join(", ");
  return words.length > maxLength ? words.slice(0, maxLength).trim() : words;
}
