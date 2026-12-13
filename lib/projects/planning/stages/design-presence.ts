import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { projectPresenceCast } from "../cast-projection-server";
import { parsePresenceV1, presenceWardrobeConfirmed, type PresenceV1 } from "../director-types";
import { lookCastFindings, type PitchV1 } from "../look-types";
import { lintPlanningProse, voiceFormFindings, type PlanningFinding } from "../planning-findings";
import { designPresenceMessages, type DesignPresencePromptMaterial } from "../prompts/design-presence";
import { PLANNING_SOURCE_REFS, planningCastableDigest, type PlanningCastDigest } from "../sources";
import { planningCastLibrary, planningInputShas } from "../sources-server";
import { pitchMaterialStems } from "../spectacle-checks";
import { registerPlannerStage, type PlannerParse } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  LOOK_REF,
  NOTES_REF,
  acceptedChosenPitch,
  libraryNames,
  recordedCast,
  recordedCastable,
  recordedChosenPitch,
  recordedNotes,
} from "./shared";

/**
 * S10, PRESENCE (design §3.4, §6.2, §7.5): who is in the piece, by FORM and
 * PRONOUN, from the chosen pitch's cast and the library's recorded forms, and
 * what each non-person presence is drawn as.
 *
 * WARDROBE COMES ONLY FROM THE ARTIST (D5, R2). The brain never saw the
 * reference, so a pass writes every person with `wardrobe: null`, and a
 * wardrobe the brain wrote anyway is dropped with a finding. The artist enters
 * their wardrobe through the stage's edit path (`PUT .../planning/design-presence`),
 * whose validator admits a wardrobe only with origin "artist" or
 * "bible-quote", or one confirmed against the adopted reference. Nothing in
 * product code carries any character's clothes.
 */

interface Material extends DesignPresencePromptMaterial {
  /** Who this piece may cast (`planningCastableDigest`): the library, or only its own officials when the artist turned the library off. */
  readonly library: PlanningCastDigest;
  /** Every library name, whether or not this piece may cast it (W22). */
  readonly libraryNames: readonly string[];
}

/** A person's wardrobe may be stored only when it may be composed (D5); anything else is refused, not kept. */
export function presenceWardrobeError(presence: PresenceV1): string | null {
  for (const person of presence.people) {
    if (person.wardrobe === null) continue;
    /* No reference sha reaches a validator, so only the artist's own words and a bible quote pass here. */
    if (!presenceWardrobeConfirmed(person.wardrobe, null) && person.wardrobe.confirmedBy === undefined) {
      return `The presence: ${person.characterId}'s wardrobe has origin "${person.wardrobe.origin}". Wardrobe words come only from the artist or a bible quote, or are confirmed against the adopted reference (D5); write origin "artist" for your own.`;
    }
  }
  return null;
}

function parseAnswer(answer: unknown): PlannerParse<PresenceV1> {
  const findings: PlanningFinding[] = [];
  /* The brain was asked for no wardrobe; whatever it wrote is dropped before anything reads it. */
  const stripped = answer && typeof answer === "object" && Array.isArray((answer as { people?: unknown }).people)
    ? {
      ...(answer as Record<string, unknown>),
      people: ((answer as { people: unknown[] }).people).map((person, index) => {
        if (person && typeof person === "object" && (person as { wardrobe?: unknown }).wardrobe != null) {
          findings.push({
            code: "WARDROBE", severity: "report", path: `people[${index}].wardrobe`,
            message: "The brain wrote a wardrobe it was not asked for; it was dropped. Wardrobe comes from the artist (D5).",
            measuredRef: "design §6.2 R2, D5",
          });
          return { ...(person as Record<string, unknown>), wardrobe: null };
        }
        return person;
      }),
    }
    : answer;
  const parsed = parsePresenceV1(stripped);
  return parsed.ok ? { ok: true, value: parsed.value, findings } : parsed;
}

/**
 * CAST FOLLOWS THE LOOK, AGAIN HERE. The look pass raises a wrong-form cast as
 * a block, but a block that survived two retakes still reached the draft, and
 * the artist could choose that pitch; presence then copied a photographic
 * cast into a painted film and the stills bound its photograph as identity
 * (review 2026-09-24). So presence re-reads the rule on the pitch it builds on.
 */
export function presencePitchCastFindings(pitch: PitchV1, library: PlanningCastDigest): PlanningFinding[] {
  return lookCastFindings({ version: 1, pitches: [pitch], chosen: pitch.letter }, library).findings
    .filter((finding) => finding.severity === "block")
    .map((finding) => ({ ...finding, path: "people", message: `The chosen pitch breaks cast-follows-the-look: ${finding.message}` }));
}

/** The presence held to the chosen pitch and who this piece may cast: exactly its cast, with the library's own forms and pronouns. */
function checkPresence(presence: PresenceV1, pitch: PitchV1, library: PlanningCastDigest, names: readonly string[]): { value: PresenceV1; findings: PlanningFinding[] } {
  const findings: PlanningFinding[] = [...presencePitchCastFindings(pitch, library)];
  const wanted = pitch.cast.flatMap((entry) => ("characterId" in entry ? [entry.characterId] : []));
  const got = presence.people.map((person) => person.characterId);
  const extra = got.filter((id) => !wanted.includes(id));
  const missing = wanted.filter((id) => !got.includes(id));
  if (extra.length || missing.length) {
    findings.push({
      code: "CAST", severity: "block", path: "people",
      message: `The presence must name exactly the chosen pitch's cast. ${extra.length ? `It adds ${extra.join(", ")}. ` : ""}${missing.length ? `It leaves out ${missing.join(", ")}.` : ""}`.trim(),
      measuredRef: "owner 2026-09-24: cast follows the look; D9 never cast by default",
    });
  }
  const byId = new Map(library.characters.map((character) => [character.id, character]));
  const people = presence.people.map((person, index) => {
    const recorded = byId.get(person.characterId)?.castForm;
    if (!recorded) return person;
    if (recorded.form !== person.form || recorded.pronoun !== person.pronoun) {
      findings.push({
        code: "FORM", severity: "report", path: `people[${index}]`,
        message: `The library records ${person.characterId} as "${recorded.form}", ${recorded.pronoun}; the pass wrote "${person.form}", ${person.pronoun}. The library's record is kept.`,
      });
    }
    return { ...person, form: recorded.form, pronoun: recorded.pronoun };
  });
  const embodiment = pitch.castForm === "nobody" ? "other" : pitch.castForm;
  for (const entry of pitch.cast) {
    if ("needs" in entry) {
      findings.push({
        code: "NEEDS", severity: "report", path: "people",
        message: `The chosen pitch needs ${entry.needs}; the library has none, so nobody stands in for it.`,
      });
    }
  }
  const value: PresenceV1 = { embodiment, people, nonPerson: presence.nonPerson };
  const voiceWords = value.nonPerson.flatMap((being, index) => [
    { path: `nonPerson[${index}].renderedAs`, text: being.renderedAs, renderBound: true },
    ...being.phrases.map((text, p) => ({ path: `nonPerson[${index}].phrases[${p}]`, text, renderBound: true })),
  ]);
  findings.push(...lintPlanningProse(
    [
      ...voiceWords,
      ...value.people.map((person, index) => ({ path: `people[${index}].relativeScale`, text: person.relativeScale ?? "", renderBound: true })),
    ],
    { names },
  ));
  /* A voice with a face or a body is made of the world's own material, or it is drawn as a person (the wow lab; unmeasured). */
  findings.push(...voiceFormFindings(voiceWords, pitchMaterialStems(pitch)));
  return { value, findings };
}

registerPlannerStage<Material, null, PresenceV1>({
  stage: "design-presence",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.presence,
  passVersion: "design-presence@2",
  order: DIRECTOR_STAGE_ORDER["design-presence"],
  roomPass: "design-presence",
  /* Mechanical: forms and pronouns come from the library; only the voices' pictures are written. */
  brain: { thinking: false, maxTokens: 3_000, temperature: 0.5 },
  /* Who the piece may cast is its own input (`source.castable`): turning the library off stales an accepted presence, and a new draft is a new run. */
  inputs: (project) => planningInputShas(project, [LOOK_REF, NOTES_REF, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable]),
  gather: async (context) => {
    const pitch = recordedChosenPitch(context);
    const installed = await recordedCast(context);
    const library = await recordedCastable(context);
    const byId = new Map(library.characters.map((character) => [character.id, character]));
    const castMembers = pitch.cast.flatMap((entry) => {
      if (!("characterId" in entry)) return [];
      const character = byId.get(entry.characterId);
      return character ? [{ characterId: entry.characterId, library: character }] : [];
    });
    return { pitch, notes: recordedNotes(context), castMembers, library, libraryNames: libraryNames(installed) };
  },
  messages: (material, _page, retake) => designPresenceMessages(material, retake),
  parse: (answer) => parseAnswer(answer),
  check: (presence, material) => checkPresence(presence, material.pitch, material.library, material.libraryNames),
  leakFields: (presence) => [
    ...presence.nonPerson.flatMap((being, index) => [
      { path: `nonPerson[${index}].renderedAs`, text: being.renderedAs },
      ...being.phrases.map((text, p) => ({ path: `nonPerson[${index}].phrases[${p}]`, text })),
    ]),
  ],
  validate: (content: JsonValue) => {
    const parsed = parsePresenceV1(content);
    if (!parsed.ok) return parsed.error;
    return presenceWardrobeError(parsed.value);
  },
  summary: (presence) => `${presence.people.length} cast, ${presence.nonPerson.length} non-person presence${presence.nonPerson.length === 1 ? "" : "s"}`,
  /* Whoever wrote the version: exactly the chosen pitch's cast, and a cast the look can carry. */
  guard: async ({ project, content }) => {
    const parsed = parsePresenceV1(content);
    if (!parsed.ok) return parsed.error;
    const pitch = acceptedChosenPitch(project);
    if (!pitch) return "No pitch is chosen yet, so nothing says who this piece casts. Choose the look first.";
    const installed = await planningCastLibrary();
    const library = planningCastableDigest(project, installed);
    const problems = [
      ...presencePitchCastFindings(pitch, library),
      ...checkPresence(parsed.value, pitch, library, libraryNames(installed)).findings.filter((finding) => finding.code === "CAST" && finding.severity === "block"),
    ];
    const messages = [...new Set(problems.map((finding) => finding.message))];
    return messages.length ? messages.join(" ") : null;
  },
  /* Accepting (or the artist's edit) puts the cast on the References roster, through the from-library owner. */
  project: (context) => projectPresenceCast(context),
});
