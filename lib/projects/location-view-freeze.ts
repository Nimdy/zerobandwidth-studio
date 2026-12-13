/**
 * WHICH KEPT VIEWS FREEZING A PLACE ADDS, BY ITS RECORDS ALONE (wave 2 PT4, 2026-11-24). Accepting a Film place freezes
 * its library picture's exact bytes into the project, and with them every view kept for that picture in the library,
 * earlier films' included; those become this film's still options (`frozenLocationViewAdditions`,
 * `frozenLocationCoverageAdditions` in store.ts). The evaluation found each place accept announced only "Film places
 * version N was accepted." while 2 to 4 earlier-film views were frozen with it.
 *
 * This is the rule those two apply before their byte checks, so the Director's preview ("and the N views kept for it in
 * earlier films") and the write share one owner: a slot view kept through the angles lane (its provenance names the Run),
 * a coverage view kept the same way with an id a still direction can name, an edit only when it was made from the very
 * picture the project froze (or would freeze) as the place's wide, and nothing the descriptor already holds. Metadata only:
 * it hashes no file, so a 5 s poll can call it. A preview can exceed the write when a kept file's bytes have changed since,
 * which the write's byte check then refuses; the accept reply says the count actually frozen.
 */
import { STILL_LOCATION_VIEWS, stillLocationViewKind } from "./still-location-view";
import { isLocationCoverageId } from "./location-coverage";
import { badRef } from "./validate";
import type { Location, LocationAngleView, Project } from "./types";

type FrozenDescriptor = NonNullable<Project["locationDescriptors"]>[string];
export interface LocationViewsToFreeze {
  /** Slot views (`views[slot]`) the descriptor does not hold yet. */
  readonly slots: readonly LocationAngleView[];
  /** Coverage views by id, in the library's order, the descriptor does not hold yet: what a preview counts (each id once). */
  readonly coverageIds: readonly string[];
  /**
   * Every coverage entry whose record qualifies, by its index in the library's list, duplicates of an id included (fix
   * round part 2, finding 6): the write checks each one's bytes in order and keeps the first of an id whose bytes match,
   * exactly as it did before this owner existed, so a duplicate after a changed file is still frozen.
   */
  readonly coverage: readonly { readonly index: number; readonly id: string }[];
}

export function locationViewsToFreeze(loc: Pick<Location, "views" | "viewProvenance" | "coverage">,
  frozen: Pick<FrozenDescriptor, "artifactSha256" | "views" | "coverage">): LocationViewsToFreeze {
  const slots: LocationAngleView[] = [];
  for (const slot of STILL_LOCATION_VIEWS) {
    if (frozen.views?.[slot]) continue;
    const ref = loc.views?.[slot] ?? null, made = loc.viewProvenance?.[slot];
    if (!ref || badRef(ref) || !made || made.schema !== "location-angle-keep-v1" || made.view !== slot || typeof made.runId !== "string" || !made.runId.trim()) continue;
    if (made.method === "edit" && (!made.picture || !frozen.artifactSha256 || made.picture.sha256 !== frozen.artifactSha256)) continue;
    slots.push(slot);
  }
  const held = new Set((frozen.coverage ?? []).map((entry) => entry.id)), coverageIds: string[] = [], coverage: { index: number; id: string }[] = [];
  (loc.coverage ?? []).forEach((entry, index) => {
    const made = entry?.provenance;
    if (!entry || held.has(entry.id) || !isLocationCoverageId(entry.id) || !entry.ref || badRef(entry.ref) || !made
      || made.schema !== "location-angle-keep-v1" || made.runId !== entry.id || made.kind !== entry.kind || !STILL_LOCATION_VIEWS.includes(made.view)
      || stillLocationViewKind(made.view) !== entry.kind || typeof entry.toward !== "string" || made.artifactSha256 !== entry.artifactSha256 || made.byteLength !== entry.byteLength) return;
    if (made.method === "edit" && (!made.picture || !frozen.artifactSha256 || made.picture.sha256 !== frozen.artifactSha256)) return;
    coverage.push({ index, id: entry.id });
    if (!coverageIds.includes(entry.id)) coverageIds.push(entry.id);
  });
  return { slots, coverageIds, coverage };
}
