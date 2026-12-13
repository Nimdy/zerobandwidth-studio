/**
 * Canvas v2, step 0 — what a library resource IS, declared once.
 *
 * Character, Item and Location are three instances of the same thing: a
 * description, a hash-bound identity source, a generated reference set, an
 * evidence lifecycle over each generated artifact, and a consumption contract
 * saying how a Shot binds it. Today each is written out separately.
 *
 * The evidence lifecycle used to be written TWICE — `character-managed-reference-*`
 * and `ltx-ingredients-canary-*`, 23 modules each sharing 15 identical suffixes,
 * 21,665 lines implementing one protocol. The canary half is gone: every one of
 * its eight fixtures qualified `ltx-ingredients`, the LTX 2.3 package, and the
 * 2.3 purge (2026-08-18) deleted that package's template. See
 * `docs/CANVAS_V2_DESIGN.md`.
 *
 * THIS FILE CHANGES NO BEHAVIOUR. It is a faithful restatement of what the code
 * already does, so later steps can repoint consumers at one declaration instead
 * of hand-syncing facts across three subsystems. Every claim here is bound to the
 * constant it mirrors by `tests/resource-kinds.test.mjs`; if a kind's real shape
 * moves and this does not, that test fails rather than the descriptor quietly
 * lying.
 *
 * It describes the PRESENT, including the parts that are uneven — items and
 * locations genuinely have no candidate/review/adopt lifecycle today, and saying
 * so is the point. Step 3 is where that stops being true; until then a descriptor
 * claiming otherwise would be aspiration dressed as fact.
 */
import { CHARACTER_VIEWS } from "./character-config";

/**
 * How an artifact produced for this kind becomes the resource's CURRENT one.
 *
 * Deliberately separate from reviewability. These were one fused `lifecycle` value
 * (`candidate-review-adopt` / `direct-adopt`), which encoded a false coupling: it
 * made "can a human leave a note" a consequence of "does adoption need a ceremony",
 * so the kinds with cheap adoption silently lost the ability to be commented on.
 * Owner's decision, 2026-08-17: review is auditing and optional feedback, never a
 * gate. See `docs/CANVAS_V2_DESIGN.md` §7.1.
 */
export type ResourceAdoption =
  /** A Candidate is issued, reviewed, then adopted by an explicit command. */
  | "explicit"
  /** The Run's output becomes current on success. */
  | "direct";

export interface ResourceReferenceView {
  /** Stable id, as stored on the resource. */
  readonly id: string;
  readonly label: string;
  /**
   * Is this the view whose exact bytes downstream Runs bind?
   * Exactly one view per kind may be the identity source, or none.
   */
  readonly isIdentitySource?: true;
}

export interface ResourceKindDescriptor {
  readonly id: "character" | "item" | "location";
  readonly label: string;
  /** Plural id the Canvas studio uses for its tab and `?tab=` deep links. */
  readonly tabId: "characters" | "items" | "locations";
  readonly emoji: string;
  /** Store file under `data/`, relative. */
  readonly storeFile: string;
  /** The generated reference set, in declaration order. */
  readonly referenceSet: readonly ResourceReferenceView[];
  readonly adoption: ResourceAdoption;
  /**
   * Can a human attach a verdict + note to an artifact of this kind?
   *
   * TRUE for every kind, and stated rather than assumed. The review surface is a
   * cross-model workbench: a note inherits the Run's `recipeQualification.scope`,
   * so "this worked well" stays attached to the exact configuration that earned
   * it and remains legible after a base-model change. It is never required.
   */
  readonly reviewable: true;
  /** Project field holding the FROZEN snapshot a Shot renders against. */
  readonly descriptorField: "castDescriptors" | "locationDescriptors" | null;
  /** Does a Shot bind this kind by a library id that must resolve at render? */
  readonly boundByLibraryId: boolean;
}

/**
 * `headshot` is the identity source, not `front`.
 *
 * `verifiedCharacterSource` re-verifies the SELECTED Source Artifact against the
 * bytes on disk at render, and the four-panel pack is generated FROM it. Naming
 * `front` here would describe the historical 4-angle coverage set rather than the
 * thing every downstream Run actually binds.
 */
const CHARACTER: ResourceKindDescriptor = {
  id: "character",
  label: "Character",
  tabId: "characters",
  emoji: "🧑‍🎤",
  storeFile: "characters.json",
  referenceSet: Object.freeze([
    Object.freeze({ id: "headshot", label: "Headshot", isIdentitySource: true as const }),
    Object.freeze({ id: "front", label: "Front" }),
    Object.freeze({ id: "body", label: "Full body" }),
    Object.freeze({ id: "side", label: "Side" }),
    Object.freeze({ id: "back", label: "Back" }),
  ]),
  adoption: "explicit",
  reviewable: true,
  descriptorField: "castDescriptors",
  boundByLibraryId: true,
};

/**
 * Locations declare ONE generated reference that any lane reads: the establishing
 * image. `views` is the legacy 4-angle coverage set that the establishing lane
 * never writes — its absence means nothing, and reading it as a render signal has
 * already produced one false "unsettled location" alarm
 * (`CHARACTER_MAKEOVER_PLAN.md` §7). It is deliberately NOT in the reference set.
 */
const LOCATION: ResourceKindDescriptor = {
  id: "location",
  label: "Location",
  tabId: "locations",
  emoji: "🗺",
  storeFile: "locations.json",
  referenceSet: Object.freeze([
    Object.freeze({ id: "establishing", label: "Establishing", isIdentitySource: true as const }),
  ]),
  // Adoption is direct today and that is FINE — an establishing image that renders
  // correctly should not need a ceremony to become current. Reviewability is a
  // separate axis and is on.
  adoption: "direct",
  reviewable: true,
  descriptorField: "locationDescriptors",
  boundByLibraryId: true,
};

/** Items carry one reference image and no frozen per-shot descriptor — a Shot binds them by id. */
const ITEM: ResourceKindDescriptor = {
  id: "item",
  label: "Item",
  tabId: "items",
  emoji: "🎨",
  storeFile: "items.json",
  referenceSet: Object.freeze([
    Object.freeze({ id: "image", label: "Reference", isIdentitySource: true as const }),
  ]),
  adoption: "direct",
  reviewable: true,
  descriptorField: null,
  boundByLibraryId: true,
};

export const RESOURCE_KINDS: readonly ResourceKindDescriptor[] =
  Object.freeze([CHARACTER, ITEM, LOCATION]);

export function resourceKind(id: string): ResourceKindDescriptor | null {
  return RESOURCE_KINDS.find((kind) => kind.id === id) ?? null;
}

/** The view whose bytes downstream Runs bind, or null when the kind has none. */
export function identitySourceView(
  kind: ResourceKindDescriptor,
): ResourceReferenceView | null {
  return kind.referenceSet.find((view) => view.isIdentitySource) ?? null;
}

/** Re-exported so the test can bind the descriptor to the live constant. */
export { CHARACTER_VIEWS };

/**
 * The Canvas studio's tab set, DERIVED.
 *
 * The studio hardcoded this list beside three hardcoded library components. It is
 * the smallest true instance of "one shell renders any kind from its descriptor"
 * (`CANVAS_V2_DESIGN.md` §3d): the tabs now come from the registry, so a fourth
 * kind appears without editing the shell. The panels themselves are still
 * per-kind components — that is step 4, not step 0.
 *
 * Labels use the PLURAL tab id and the kind's own label pluralised by the studio,
 * so this stays a restatement rather than a rename.
 */
export const CANVAS_TABS: readonly {
  readonly id: ResourceKindDescriptor["tabId"];
  readonly label: string;
  readonly emoji: string;
}[] = Object.freeze(
  RESOURCE_KINDS.map((kind) =>
    Object.freeze({
      id: kind.tabId,
      label: `${kind.label}s`,
      emoji: kind.emoji,
    })),
);
