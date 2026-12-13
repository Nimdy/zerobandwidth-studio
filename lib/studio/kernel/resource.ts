/**
 * PEOPLE, PLACES AND THINGS — one model for all three.
 *
 * ## The problem this replaces
 *
 * Characters, items and locations are three separately-written applications that
 * share a tab bar: 2,081 / 547 / 884 lines of panel behind 44 / 4 / 8 route
 * trees. They do not merely differ in polish, they disagree on fundamentals.
 * Locations are the only kind that generates through a Workflow Package with a
 * receipt. Characters — the kind the docs call "working end to end" — generate
 * through an unpackaged legacy route whose telemetry rows never close. Items have
 * never been used once, and casting one silently refuses every keyframe in the
 * project.
 *
 * An earlier attempt at this (`lib/projects/resource-kinds.ts`) wrote the
 * descriptor honestly and then stopped: it states of itself that it "changes no
 * behaviour", and its only consumer takes three tab labels from it. It described
 * the present rather than pulling the three kinds toward each other.
 *
 * ## What this model asserts
 *
 * Every kind supports the SAME FOUR VERBS, and a kind that cannot do one says so
 * in data rather than by omitting a button:
 *
 *   describe  — say what it is, in words
 *   generate  — make candidate images of it
 *   review    — look at candidates and judge them
 *   adopt     — bind one as the thing itself, hash-bound from then on
 *
 * The asymmetries stay visible as `CapabilityGap`s instead of being smoothed over.
 * A surface renders the gap — "locations cannot be reviewed yet" — which is
 * honest, and which keeps the remaining work legible instead of letting three
 * different shapes quietly persist behind one tab bar.
 */

export type ResourceKindId = "person" | "place" | "thing";

export type ResourceVerb = "describe" | "generate" | "review" | "adopt";

export type VerbSupport =
  /** Works today, with a Workflow Package and a receipt behind it. */
  | "receipted"
  /** Works today, but through a route that leaves no receipt. */
  | "unreceipted"
  /** Not available for this kind yet. */
  | "absent";

export interface CapabilityGap {
  verb: ResourceVerb;
  support: VerbSupport;
  /** What is missing, in one sentence. Shown to the producer, so no field names. */
  note: string;
}

export interface ResourceKind {
  id: ResourceKindId;
  /** Singular, as a producer would say it. */
  label: string;
  plural: string;
  /** One line: what this kind is FOR. */
  purpose: string;
  /** How the four verbs actually behave for this kind today. */
  support: Readonly<Record<ResourceVerb, VerbSupport>>;
  /** Every verb that is not fully receipted, with the reason. */
  gaps: readonly CapabilityGap[];
  /** Can a shot cast this kind today without breaking the shot? */
  castableOntoShot: boolean;
}

function gapsFor(support: Readonly<Record<ResourceVerb, VerbSupport>>, notes: Partial<Record<ResourceVerb, string>>): readonly CapabilityGap[] {
  return Object.freeze(
    (Object.keys(support) as ResourceVerb[])
      .filter((verb) => support[verb] !== "receipted")
      .map((verb) => Object.freeze({
        verb,
        support: support[verb],
        note: notes[verb] ?? "Not available yet.",
      })),
  );
}

const PERSON_SUPPORT = Object.freeze({
  describe: "receipted" as const,
  // Was "unreceipted", describing a route deleted in b3a7f6e. Character
  // generation runs the packaged `character-reference@1` lane, whose admission
  // writes a Generation Receipt inside the same transaction as the job row
  // (`character-reference-workflow-package-server.ts:315`) — the whole point of
  // that promotion was that a receipt for a character view had been structurally
  // impossible.
  generate: "receipted" as const,
  review: "absent" as const,
  adopt: "unreceipted" as const,
});

const PLACE_SUPPORT = Object.freeze({
  describe: "receipted" as const,
  generate: "receipted" as const,
  review: "absent" as const,
  adopt: "receipted" as const,
});

const THING_SUPPORT = Object.freeze({
  describe: "receipted" as const,
  generate: "receipted" as const,
  review: "absent" as const,
  adopt: "receipted" as const,
});

export const RESOURCE_KINDS: readonly ResourceKind[] = Object.freeze([
  Object.freeze({
    id: "person" as const,
    label: "Person",
    plural: "Cast",
    purpose: "Someone who has to look like themselves in every shot they appear in.",
    support: PERSON_SUPPORT,
    gaps: gapsFor(PERSON_SUPPORT, {
      review:
        "There is no way to look at several candidates and choose between them; the first result becomes the character.",
      adopt:
        "The identity image is bound by hash and checked on every later render, but the act of binding it is not itself receipted.",
    }),
    castableOntoShot: true,
  }),
  Object.freeze({
    id: "place" as const,
    label: "Place",
    plural: "Places",
    purpose: "Somewhere shots happen, so the same room looks like the same room.",
    support: PLACE_SUPPORT,
    gaps: gapsFor(PLACE_SUPPORT, {
      review: "Generated views are adopted directly, with no candidate step.",
    }),
    /*
     * FALSE since #57 (2026-08-19), corrected here 2026-08-25.
     *
     * `Shot.locationId`, `Project.location` and `Project.sceneLocations` are
     * deleted along with every reader, so there is no attachment to offer. The
     * shelf kept advertising one, and both /studio surfaces render a "not
     * yet" / "not castable" badge that this flag was suppressing.
     */
    castableOntoShot: false,
  }),
  Object.freeze({
    id: "thing" as const,
    label: "Thing",
    plural: "Things",
    purpose: "An object that recurs: a guitar, a jacket, a car.",
    support: THING_SUPPORT,
    gaps: gapsFor(THING_SUPPORT, {
      review: "Generated images are adopted directly, with no candidate step.",
    }),
    /*
     * TRUE from 2026-08-18 to #57, FALSE since, corrected here 2026-08-25.
     *
     * The note this replaces recorded why items became castable: the keyframe
     * policy used to refuse whenever a project carried items, so offering it had
     * handed the producer a button that disabled their whole project, and the
     * relaxation fixed that. #57 then deleted `Shot.designAssetIds` and
     * `Project.itemIds` outright, along with the sheet's item panels
     * (`frozenSheetPrompt` passes `items: []`), so there is nothing left to
     * attach and the flag was advertising a control that cannot exist.
     */
    castableOntoShot: false,
  }),
]);

export function resourceKind(id: ResourceKindId): ResourceKind {
  const kind = RESOURCE_KINDS.find((k) => k.id === id);
  if (!kind) throw new Error(`Unknown resource kind: ${id}`);
  return kind;
}

/** Kinds a shot may cast today without breaking the shot. */
export function castableKinds(): readonly ResourceKind[] {
  return RESOURCE_KINDS.filter((k) => k.castableOntoShot);
}
