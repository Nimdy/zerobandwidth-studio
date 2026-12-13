import { styleCatalogEntry } from "@/lib/projects/style-catalog";
import { getStyle } from "@/lib/projects/style-store";

/**
 * WHAT A PRODUCER IS ALLOWED TO HAVE ADOPTED, and how it is written down.
 *
 * Lives here rather than in the route for the reason every other rule in this
 * tree does: a route file cannot be imported by the test harness -- `next/server`
 * does not resolve outside Next -- so a rule written inline there is a rule that
 * cannot be tested, which on this project is the same as a rule that does not
 * hold. The route keeps the HTTP shape and nothing else.
 *
 * ## The vocabulary, and why it was the blocker
 *
 * `POST .../storyboard-board/style-adopted` validated adopted ids through
 * `styleCatalogEntry` alone, which knows only the eight shipped builtins. So the
 * one record intended to measure a producer's OWN taste could only ever contain
 * house looks -- the exact sameness #81 exists to remove.
 *
 * That is also why "the ledger has a writer and no reader, so build the reader"
 * was the wrong diagnosis: a reader over this ledger would have ranked eight
 * builtins forever. The writer's vocabulary was the blocker, and a reader is
 * worth building only once these rows can say something a recommender could not
 * have guessed.
 */
export type AdoptedLook = {
  /**
   * The id AS WRITTEN TO THE LEDGER, namespaced by where it came from.
   *
   * A builtin id is a slug and a library id is a uuid, so the two are already
   * distinguishable by eye -- but not by a query, and not once a library entry
   * is deleted and its uuid means nothing. A recommender grouping both into one
   * namespace would rank a dead entry against a live builtin and never know.
   *
   * Prefixing costs nothing today, because there are 0 rows of this kind on
   * disk, and cannot be added later without a migration over rows whose whole
   * value is that they are a historical record.
   */
  readonly ref: string;
  readonly name: string;
  /** Never empty: the Glass Box renders this as a bullet and a blank one reads as a bug. */
  readonly note: string;
};

/**
 * One look, from EITHER place a producer can pick one.
 *
 * Returns null for anything that is neither, so an unknown id is refused rather
 * than recorded as an adoption of nothing. That refusal is the half that breaks
 * if the widening is ever rewritten as "accept any string".
 */
export async function resolveAdoptedLook(id: unknown): Promise<AdoptedLook | null> {
  if (typeof id !== "string" || !id) return null;
  const builtin = styleCatalogEntry(id);
  if (builtin) return { ref: `builtin:${builtin.id}`, name: builtin.name, note: builtin.note };
  const entry = await getStyle(id);
  if (!entry) return null;
  return {
    ref: `library:${entry.id}`,
    name: entry.name,
    /*
     * A library note is the producer's own optional words, where a builtin's is
     * authored copy. Falling back to something factual keeps the evidence list
     * free of blank bullets without inventing a description of the style.
     */
    note: entry.note || `From your style library: ${entry.tags.length} tags, `
      + `${entry.proof ? "with a proof render" : "no proof render yet"}.`,
  };
}

/**
 * The ledger row for one adoption.
 *
 * THE REJECTED LOOKS ARE THE INFORMATIVE HALF. "Adopted Signal Noir" says
 * little; "adopted Signal Noir over Living Colour and Graphite Document, on this
 * beat" is a preference. Built here rather than at the route so the shape the
 * recommender will one day read is pinned by a test.
 */
export function styleAdoptionLedgerFields(
  adopted: AdoptedLook,
  compared: readonly AdoptedLook[],
  beat: string | null,
): { readonly title: string; readonly thought: string; readonly evidence: string[] } {
  const rejected = compared.filter((entry) => entry.ref !== adopted.ref);
  return {
    title: `Adopted ${adopted.name}`,
    thought: rejected.length
      ? `Chose ${adopted.name} over ${rejected.map((entry) => entry.name).join(" and ")}`
        + `${beat ? `, comparing them on "${beat}"` : ""}.`
      : `Adopted ${adopted.name}${beat ? ` after drawing "${beat}" in it` : ""}.`,
    evidence: [
      `adopted: ${adopted.ref}`,
      ...rejected.map((entry) => `rejected: ${entry.ref}`),
      adopted.note,
    ],
  };
}
