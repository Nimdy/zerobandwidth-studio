import VOCABULARY from "./named-colours.json" with { type: "json" };

/**
 * THE NAMED COLOURS A PASS MAY USE (ARTIST_DIRECTOR_DESIGN §4.6): the brain
 * chooses a colour by NAME from `named-colours.json`, and code looks up the
 * hex. A hex never comes from the brain, because a hex in render text is
 * characters to an image model (W9), and a hex in a stored option that no
 * person picked is a colour nobody chose.
 *
 * Pure and client-importable: the planning card shows the swatch from the
 * same table the pass validated against.
 */

export interface NamedColour {
  readonly name: string;
  readonly hex: string;
}

export const NAMED_COLOURS: readonly NamedColour[] = Object.freeze(
  VOCABULARY.colours.map((colour) => Object.freeze({ name: colour.name, hex: colour.hex.toUpperCase() })),
);

const BY_NAME: ReadonlyMap<string, NamedColour> = new Map(NAMED_COLOURS.map((colour) => [normalise(colour.name), colour]));

function normalise(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** The vocabulary entry a name means, or null when the name is not one of them (a hex is never one). */
export function namedColour(name: string): NamedColour | null {
  return typeof name === "string" ? BY_NAME.get(normalise(name)) ?? null : null;
}

/** Every name, in file order: what a prompt offers. */
export function namedColourNames(): readonly string[] {
  return NAMED_COLOURS.map((colour) => colour.name);
}
