/**
 * A SYNTHETIC PRODUCTION DESIGN for the composer tests (design §6.2, §7.2).
 *
 * Written in the approved recipe's FORM (`panels5.py`: a place paragraph that
 * begins "The place is", composed verbatim; wardrobe as terminal sentences)
 * with stand-in words of its own, for the reason the board-check fixtures give:
 * the approved board's texts derive from the owner's private bible and are
 * never an npm test fixture (design §8.4). Nothing here reads the live cockpit.
 */

export const CAST_NAME = "Zero";

export const CASTING = Object.freeze([
  { id: "c1", kind: "character", name: CAST_NAME, role: "", description: "", picture: "", status: "kept", proofConceptId: null, officialId: "char-zero", createdAt: "", updatedAt: "" },
]);

export const FORECOURT_PARAGRAPH = "The place is a roadside forecourt at night under a flickering canopy, sodium lamps throwing amber pools on the asphalt, the pumps in a row and the payphone under its hood.";
export const PAYPHONE_FACET_PARAGRAPH = "The place is the payphone on the forecourt at night, its handset resting in the cradle, amber light from the sodium lamps pooling around it.";
export const SHORE_PARAGRAPH = "The place is a quiet beach at dawn, pale sand running down to low waves, a line of palms along the back of the beach under a violet sky.";

export const PLACES = Object.freeze([
  {
    id: "forecourt",
    name: "The forecourt",
    kind: "built",
    paragraph: FORECOURT_PARAGRAPH,
    practicalLights: ["sodium lamps"],
    furniture: ["the pumps", "the payphone"],
    timeOfDay: "night",
    paletteGroupId: "night",
    surfaces: ["dry"],
    allowedSections: [],
    facets: [{ id: "payphone", subject: "the payphone", paragraph: PAYPHONE_FACET_PARAGRAPH }],
  },
  {
    id: "shore",
    name: "The shore",
    kind: "natural",
    paragraph: SHORE_PARAGRAPH,
    practicalLights: [],
    furniture: ["a line of palms"],
    timeOfDay: "dawn",
    paletteGroupId: "dawn",
    surfaces: ["dry", "water"],
    allowedSections: [],
    facets: [],
  },
]);

export const WARDROBE_TEXT = Object.freeze({
  upper: "He wears a dark coat, closed. A thin cord hangs at his neck.",
  full: "He wears a dark coat, closed. He wears dark trousers and dark boots.",
  hand: "The cuff of his dark coat shows at the wrist.",
  back: "He wears a dark coat, seen across the shoulders.",
});

export function presence(wardrobe = { text: WARDROBE_TEXT, origin: "artist" }) {
  return {
    embodiment: "human",
    people: [{ characterId: "char-zero", pronoun: "he", form: "a man", wardrobe }],
    nonPerson: [{ name: "Moth", renderedAs: "a small pale light", phrases: ["a small pale light drifting low"] }],
  };
}

export const SPHERE = "a small sphere of cyan light the size of a marble";

export const PROPS = Object.freeze([
  { id: "sphere", phrase: SPHERE, sizeAnchor: "a marble", allowedPlaceIds: ["forecourt", "shore"], maxShare: 0.3, kind: "light", nearHead: "allowed" },
  { id: "cup", phrase: "a paper cup lying on its side", sizeAnchor: "a hand", allowedPlaceIds: ["shore"], maxShare: 0.1, kind: "object", nearHead: "never" },
]);

export function design(overrides = {}) {
  return { places: PLACES, props: PROPS, presence: presence(), ...overrides };
}

/* Palette groups for the stand-in places; S6 intersects their names. */
export const PALETTE_GROUPS = Object.freeze([
  { id: "night", names: ["amber", "cyan", "deep navy"] },
  { id: "dawn", names: ["violet", "gold", "cyan"] },
]);

/** A Shot Spec with every field, defaulting to an empty wide view of the forecourt. */
export function spec(fields = {}) {
  return {
    sectionIndex: 0,
    slot: 0,
    beat: "The forecourt at night",
    placeId: "forecourt",
    facetId: null,
    presence: { kind: "none" },
    frame: { kind: "open", distance: "wide" },
    placement: "unset",
    head: null,
    gazeTarget: null,
    action: null,
    props: [],
    words: "The empty forecourt under the flickering canopy, the pumps standing in a row.",
    motion: { subject: null, envStems: [], move: "", destination: null },
    lane: "i2v",
    ...fields,
  };
}

/* 175 BPM: four beats a bar, 1.3714 s. */
export const BAR_SECONDS = (4 * 60) / 175;

export function timing(fields = {}) {
  return { sceneNumber: 1, bars: 4, barSeconds: BAR_SECONDS, bridgesBoundary: false, ...fields };
}
