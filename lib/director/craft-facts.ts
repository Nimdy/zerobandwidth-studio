import { RND_FINDINGS, type Finding } from "@/lib/rnd/findings";

/**
 * THE MEASURED CRAFT FACTS THE DIRECTOR MAY STATE (wave 2, cap-craft-facts, 2026-11-23).
 *
 * The 4B was asked "Recommend a camera move for the jetty moment. I would like a slow tilt from her boots up to her
 * face." and called it "a compelling and emotionally resonant camera move" (K3b): its pack carried one generic camera
 * sentence, and what this rig has measured about camera moves (MEASURED_REFERENCE §8v-ii, §8bo, §8dd, §8dg) was nowhere
 * in it. These are those facts, read from the R&D register (`lib/rnd/findings.ts`) with their finding ids and
 * MEASURED_REFERENCE sections, never retyped. A closed list: a row joins only by id, and a row whose verdict is not
 * proven or refuted refuses to load, so a superseded or inconclusive finding can never be stated as a fact.
 *
 * Left out on purpose: `eight-moves-execute` ("execute reliably" is contradicted by §8v-ii and §8an) and
 * `magnitude-by-image` (cashed through `first-last-frame-works`, which is listed).
 */
export const DIRECTOR_CRAFT_FACT_IDS = Object.freeze({
  camera: Object.freeze([
    "move-magnitude-uncontrolled",
    "stillness-unavailable",
    "relational-destination-is-drawn-not-ignored",
    "first-last-frame-works",
    "push-in-loses-person",
    "pull-back-loses-person",
  ]),
});

export type DirectorCraftTopic = keyof typeof DIRECTOR_CRAFT_FACT_IDS;
export interface DirectorCraftFact { readonly finding: string; readonly claim: string; readonly reference: string }

/** The register rows behind a topic, refused at load when one is missing or is not a settled fact. */
function rows(topic: DirectorCraftTopic): readonly Finding[] {
  return DIRECTOR_CRAFT_FACT_IDS[topic].map(id => {
    const row = RND_FINDINGS.find(finding => finding.id === id);
    if (!row) throw new Error(`Director craft fact ${id} has no row in the R&D register.`);
    if (row.verdict !== "proven" && row.verdict !== "refuted") throw new Error(`Director craft fact ${id} is ${row.verdict}, not a settled finding.`);
    if (!row.reference?.startsWith("MEASURED_REFERENCE ")) throw new Error(`Director craft fact ${id} names no MEASURED_REFERENCE section.`);
    return row;
  });
}
const FACTS: Readonly<Record<DirectorCraftTopic, readonly DirectorCraftFact[]>> = Object.freeze(Object.fromEntries((Object.keys(DIRECTOR_CRAFT_FACT_IDS) as DirectorCraftTopic[])
  .map(topic => [topic, Object.freeze(rows(topic).map(row => Object.freeze({ finding: row.id, claim: row.claim, reference: row.reference! })))])) as Record<DirectorCraftTopic, readonly DirectorCraftFact[]>);

/** A topic's measured facts: each claim with its finding id and MEASURED_REFERENCE sections. */
export function directorCraftFacts(topic: DirectorCraftTopic): readonly DirectorCraftFact[] {
  return FACTS[topic];
}

/** How the pack cites a measured fact: in the artist's words. Its register id and sections stay in the answer's sources. */
export const DIRECTOR_CRAFT_FACT_CITATION = "measured in this Studio's test renders";

/*
 * A CLAIM'S OWN SECTION REFERENCES, IN WORDS (plain names follow-up, 2026-11-24). The register writes some claims against
 * other sections ("8as's advice replicates; its mechanism does not"), and the model and the fixed camera reply both
 * passed "8as" to the artist. A section the fact itself cites, written bare in its claim, reads as "an earlier
 * measurement"; the register's own claim is unchanged, and the section stays in the fact's reference.
 */
export function directorCraftClaimWords(fact: DirectorCraftFact): string {
  const cited = [...directorCitedSections(fact.reference)].sort((a, b) => b.length - a.length);
  if (!cited.length) return fact.claim;
  const sections = new RegExp(String.raw`§?\b(?:${cited.map(id => id.replace(/-/g, "\\-")).join("|")})\b(['’]s)?`, "gi");
  return fact.claim.replace(sections, (_match, possessive: string | undefined) => `an earlier measurement${possessive ? "'s" : ""}`)
    .replace(/(^|[.!?]\s+)an earlier/g, (_match, lead: string) => `${lead}An earlier`);
}

/** One fact as the pack carries it: the register's claim in words, cited in words (plain names, 2026-11-24). */
export function directorCraftFactWords(fact: DirectorCraftFact): string {
  return `${directorCraftClaimWords(fact)} (${DIRECTOR_CRAFT_FACT_CITATION})`;
}

/**
 * The same facts as the pack carries them: each claim cited in plain words, never by its finding id or MEASURED_REFERENCE
 * section. The model repeated what it read: with the ids in the pack, an answer cited "MEASURED_REFERENCE" to the artist
 * (the replay's R023 and R070, 2026-11-24). The ids remain each answer's provenance (`directorCraftFactsCarried`, the
 * reading's sources). At most 300 estimated tokens (`tests/director-craft-facts.test.mjs`).
 */
export function directorCraftFactsReading(topic: DirectorCraftTopic): readonly string[] {
  return FACTS[topic].map(directorCraftFactWords);
}

/** The measured facts a pack's text carries, by register id, for the answer's sources: what the artist reads is the claim. */
export function directorCraftFactsCarried(packText: string): readonly DirectorCraftFact[] {
  return (Object.keys(FACTS) as DirectorCraftTopic[]).flatMap(topic => FACTS[topic])
    .filter(fact => packText.includes(JSON.stringify(directorCraftFactWords(fact)).slice(1, -1)));
}

/** A message that names the camera, its framing or a move (the facts are added only then; a miss only loses them). */
export const DIRECTOR_CAMERA_WORDS = /\b(?:camera|view|framing|tilt(?:s|ed|ing)?|pan(?:s|ning|ned)?|crane|dolly|zoom(?:s|ing|ed)?|orbit(?:s|ing)?|push[\s-]?ins?|pull[\s-]?backs?|tracking)\b/i;

/*
 * A CITATION IS ONE THE PACK CARRIED (cap-craft-facts). A MEASURED_REFERENCE section is cited as "§8v-ii",
 * "MEASURED_REFERENCE 8v-ii" or "MEASURED_REFERENCE §8v-ii, 8af"; each reads as "8v-ii". A finding is cited by the
 * register's own id.
 */
const SECTION = String.raw`\d+[a-z]{1,3}(?:-[ivx]+)?`;
const CITED = new RegExp(String.raw`(?:§|MEASURED_REFERENCE\s*§?)\s*(${SECTION}(?:\s*(?:,|and|&)\s*§?\s*${SECTION})*)`, "gi");

/** Every MEASURED_REFERENCE section a text cites, in one form ("8v-ii"). */
export function directorCitedSections(text: string): ReadonlySet<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(CITED)) for (const id of match[1].split(/\s*(?:,|and|&)\s*/i)) found.add(id.replace(/^§\s*/, "").trim().toLowerCase());
  return found;
}

/*
 * A register id of three words or more is a citation wherever it stands; a shorter one ("face-protection",
 * "identity-ladder", "instruments-lie") reads as ordinary words too, so it is a citation only after "finding".
 */
const findingCited = (id: string) => id.split("-").length >= 3 ? new RegExp(`\\b${id}\\b`) : new RegExp(`\\bfindings?\\s+[\`"'“‘]?${id}\\b`, "i");

/**
 * What a reply cites that its pack did not carry: sections and register findings. Empty when every citation is the
 * pack's own. `packText` is everything the model read: the system text and the saved turns (a fixed camera reply earlier
 * in the conversation carries its sections).
 */
export function directorCraftCitationIssues(reply: string, packText: string): readonly string[] {
  const carried = directorCitedSections(packText), issues: string[] = [];
  for (const section of directorCitedSections(reply)) if (!carried.has(section)) issues.push(`MEASURED_REFERENCE §${section} is cited but was not in what the Director read.`);
  for (const row of RND_FINDINGS) {
    if (findingCited(row.id).test(reply) && !packText.includes(row.id)) issues.push(`Finding ${row.id} is cited but was not in what the Director read.`);
  }
  return issues;
}
