import { CAST_POLICY_LIMIT, projectCastPolicy, type CastPolicy } from "@/lib/projects/cast-policy";
import type { Project } from "@/lib/projects/types";
import { projectBibleSha256 } from "@/lib/projects/project-bible";
import { parseShotVisualSpecV1, parseShotVisualFieldsV1, planningReader as read, type ShotVisualSpecV1, type ShotVisualFieldsV1, type PlanningParse } from "./director-types";
import { filmPlanningApplies } from "./film-sources";

export interface FilmCastPolicySourceV1 { readonly version: 1; readonly policy: CastPolicy }
export const FILM_CAST_POLICY_REF = "source.film-cast-policy:";
export function parseFilmCastPolicySource(value: unknown): FilmCastPolicySourceV1 {
  const row = read.object(value, "Film cast policy");
  if (Object.keys(row).length !== 2 || row.version !== 1 || !["none", "single", "ensemble"].includes(row.policy as string)) throw new Error("Film cast policy must be an exact resolved policy snapshot.");
  return Object.freeze({ version: 1, policy: row.policy as CastPolicy });
}
export function filmCastPolicySource(project: Pick<Project, "kind" | "song" | "castPolicy" | "shots">): FilmCastPolicySourceV1 | null {
  return filmPlanningApplies(project) ? { version: 1, policy: projectCastPolicy(project) } : null;
}
export function filmCastPolicySourceSha256(value: FilmCastPolicySourceV1): string {
  return projectBibleSha256(JSON.stringify(parseFilmCastPolicySource(value)));
}
export interface FilmEnsemblePresence {
  readonly kind: "ensemble";
  /** Ordered identities remain ordered through the existing castMemberIds/reference authority. */
  readonly members: readonly { readonly characterId: string; readonly wardrobe: "upper" | "full" | "hand" | "back" }[];
}
export type FilmVisualSpecV1 = ShotVisualFieldsV1 & { readonly presence: ShotVisualSpecV1["presence"] | FilmEnsemblePresence };
function exactVisualText<T>(raw: unknown, parsed: T, key = ""): T {
  if (typeof raw === "string" && typeof parsed === "string" && ["words","subject","what","gazeTarget","action","destination","envStems"].includes(key)) {
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(raw)) read.fail(key,"contains an unpaired surrogate");
    return raw as T;
  }
  if (Array.isArray(parsed)) return parsed.map((entry,at)=>exactVisualText(Array.isArray(raw)?raw[at]:undefined,entry,key)) as T;
  if (parsed && typeof parsed === "object") {const source=raw&&typeof raw==="object"?raw as Record<string,unknown>:{};
    return Object.fromEntries(Object.entries(parsed).map(([name,entry])=>[name,exactVisualText(source[name],entry,name)])) as T;}
  return parsed;
}
/** Shared shape validation, followed by exact Film text retention. Historical music normalization is unchanged. */
export function parseFilmVisualSpecV1(value: unknown): PlanningParse<FilmVisualSpecV1> {
  const parsed=parseFilmVisualShape(value);if(!parsed.ok)return parsed;
  return read.guarded("The Film picture words",()=>exactVisualText(value,parsed.value));
}
function parseFilmVisualShape(value: unknown): PlanningParse<FilmVisualSpecV1> {
  const object = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const group = object?.presence && typeof object.presence === "object" ? object.presence as Record<string, unknown> : null;
  if (group?.kind !== "ensemble") return parseShotVisualSpecV1(value);
  return read.guarded("The Film ensemble picture", () => {
    if (Object.keys(group).length !== 2 || !Array.isArray(group.members) || group.members.length !== CAST_POLICY_LIMIT.ensemble) read.fail("presence.members", "must name both ordered members of the supported ensemble");
    const members = Array.from(group.members as unknown[]).map((value, at) => {
      const row = read.object(value, `presence.members[${at}]`);
      if (Object.keys(row).length !== 2) read.fail("presence.members", "has unsupported member fields");
      return { characterId: read.text(row.characterId, "characterId", { max: 128 }), wardrobe: read.oneOf(row.wardrobe, "wardrobe", ["upper", "full", "hand", "back"] as const) };
    });
    if (new Set(members.map((member) => member.characterId)).size !== members.length) read.fail("presence.members", "repeats an identity");
    const fields = parseShotVisualFieldsV1(value); if (!fields.ok) return read.fail("visual", fields.error);
    if (fields.value.placement !== "unset" || fields.value.head !== null || fields.value.gazeTarget !== null) read.fail("visual", `an ensemble uses its accepted picture words for individual staging; a single-person placement/head/gaze cannot silently govern both people; presence.kind "ensemble" requires placement:"unset", head:null and gazeTarget:null; received placement:${JSON.stringify(fields.value.placement)}, head:${JSON.stringify(fields.value.head)} and gazeTarget:${JSON.stringify(fields.value.gazeTarget)}`);
    const { placeId, facetId, ...rest } = fields.value;
    return { placeId, facetId, presence: { kind: "ensemble" as const, members }, ...rest };
  });
}
export function filmVisualCastIds(value: FilmVisualSpecV1): readonly string[] {
  return value.presence.kind === "ensemble" ? value.presence.members.map((member) => member.characterId)
    : value.presence.kind === "cast" || value.presence.kind === "cast-distant" ? [value.presence.characterId] : [];
}
/** Reuses the existing cast-policy limit; this does not widen it or infer a new policy from the desired shot. */
export function filmVisualCastPolicyError(value: FilmVisualSpecV1, source: FilmCastPolicySourceV1): string | null {
  const policy = parseFilmCastPolicySource(source).policy, count = filmVisualCastIds(value).length;
  return count > CAST_POLICY_LIMIT[policy] ? `This Film is under ${policy} cast policy, which permits ${CAST_POLICY_LIMIT[policy]} identities per shot; the declared picture requires ${count}. Change the explicit policy or the artist's shot decision; do not split or drop a person automatically.` : null;
}
