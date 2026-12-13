import {
  STORYBOARD_STYLE_CONTRACT_VERSION,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";

/**
 * NAMED LOOKS A PRODUCER PICKS BY, instead of three anonymous paragraphs a 4B
 * model reinvents on every roll.
 *
 * The bake-off this feeds already exists and already behaves correctly:
 * `/storyboard-board/style-candidates` fans three concurrent brain calls, parses
 * each through the same parser the store uses, and WRITES NOTHING -- generating
 * an idea and adopting one are already separate decisions. What it lacked was
 * identity. `STORYBOARD_STYLE_DIRECTIONS` is three prose strings with no id, no
 * name and no lineage, so "the second one, the contrasty one" was the only way
 * to refer to a look, and the candidate's title was invented fresh each time.
 *
 * A catalog entry SEEDS THE EXISTING TYPE. It introduces no new type, no
 * snapshot key and no version bump: `seed` is a `StoryboardStyleContractV1` and
 * goes through `parseStoryboardStyleContract` like anything else. The producer
 * edits all four fields afterwards. The name is the entire difference.
 *
 * ## Authored, not generated, and that is on purpose
 *
 * This is a taste artifact. The local 4B has a measured record of inventing
 * against known facts on this project -- black hair returned as "white hair",
 * boots as "barefoot", and `detectInventions`/`REAL_KNOB_KEYS` exist because it
 * fabricated knobs that do not exist. A named look that means something has to
 * be written by a person, and the owner should edit this list until it is
 * theirs. It is drafted here from work this project has actually made or
 * referenced, so it starts useful rather than starting empty.
 *
 * ## Why the colour lives in `filmLook`, and where it now goes
 *
 * The three sketch fields stay TONAL, and `colour-in-sketch-layer` advises
 * against hue words there. `filmLook` carries the palette.
 *
 * WHAT CHANGED is where `filmLook` can reach. This said it was "structurally
 * unreachable from a sketch prompt", which was true while graphite was the only
 * medium. Now the sketch composer appends it when the board's medium is a
 * COLOUR one -- because both colour clauses say "the palette above", and with
 * `filmLook` withheld and hue advised against everywhere else, "above" resolved
 * to nothing. A producer picked a colour medium, wrote their palette here, and
 * got grey.
 *
 * So an entry's `filmLook` is now doing two jobs: it grades the keyframe, and
 * on a colour board it is also the sketch's palette. Write it as the film's
 * colour and it serves both. Keep hue OUT of the other three, which is what
 * keeps a graphite board monochrome -- measured, and the five-media failure the
 * medium clause exists to prevent.
 *
 * ## What every entry must obey, because both are measured
 *
 * - `staging` states the picture PHYSICALLY and never attaches a person to a
 *   prop. AGENTS.md section 9: "Zero is on the left behind a DJ controller ...
 *   Bandwidth is on the right at a microphone stand" made the lane render the
 *   equipment operator and the person as SEPARATE FIGURES, twice, once
 *   producing three principals from a two-person prompt.
 * - No field names a camera move. A clause merely naming the camera moved a
 *   shot far enough to lose a performer out of frame.
 */
export interface StyleCatalogEntry {
  readonly id: string;
  /** What a producer says out loud to mean this look. */
  readonly name: string;
  /** Where it comes from, so the name is not the only thing carrying meaning. */
  readonly note: string;
  /** One word for the feeling, used to sort and to prompt the brain. */
  readonly energy: string;
  readonly seed: StoryboardStyleContractV1;
}

const V = STORYBOARD_STYLE_CONTRACT_VERSION;

/**
 * One catalog seed, with BOTH TAG FIELDS DELIBERATELY EMPTY.
 *
 * These eight are prose looks -- world, staging, light and grade. Not one of
 * them has ever been rendered with a format tag list attached, and the style
 * library's founding measurement is that a style nobody looked at is worthless
 * precisely because it reads as authoritative: "In the style of Arcane by
 * Fortiche" alone returned a photograph indistinguishable from no style at all.
 *
 * So inventing plausible taxonomy for them here -- "Tech Noir, Neon Noir" under
 * Signal Noir, say -- would ship exactly the unproven vocabulary the library
 * refuses to store without a proof. A producer who wants tags on a board picks a
 * library entry, which carries the render that earned it.
 *
 * The helper exists so that reason is stated ONCE rather than eight times, and
 * so a ninth entry cannot quietly acquire tags without moving this comment.
 */
const styleSeed = (
  prose: Omit<StoryboardStyleContractV1, "version" | "tags" | "styleTags" | "finish">,
): StoryboardStyleContractV1 =>
  Object.freeze({ version: V, tags: "", styleTags: "", finish: "unset", ...prose });

export const STYLE_CATALOG: readonly StyleCatalogEntry[] = Object.freeze([
  {
    id: "signal-noir",
    name: "Signal Noir",
    note: "The house look. Machine spaces at night, one figure of light in them. "
      + "Drawn from the ZeroBandwidth reference boards.",
    energy: "cool",
    seed: styleSeed({
      world: "A city of glass, steel and data infrastructure after midnight. Wet "
        + "surfaces, cable runs, server light, rooms built for machines and "
        + "briefly holding a person.",
      staging: "One figure alone in a space built for machines rather than for "
        + "people, the building indifferent to them.",
      light: "One hard source per frame, everything else falling to deep shadow. "
        + "High contrast, blacks that stay black.",
      filmLook: "Electric cyan and signal violet on deep space black-blue, high "
        + "bloom around every light source, shadows crushed all the way to black.",
    }),
  },
  {
    id: "sodium-rain",
    name: "Sodium Rain",
    note: "Wet street night, one warm lamp against a cold ambient. The look the "
      + "rail-depot boards found on their own.",
    energy: "brooding",
    seed: styleSeed({
      world: "Rain-slick streets and rail infrastructure after midnight. Steam, "
        + "standing water, iron, brick and wet steel.",
      staging: "One figure in the street, the city carrying on around them "
        + "indifferently, the road running away behind.",
      light: "One hard warm overhead source per frame. Everything outside its "
        + "fall goes to deep shadow, and the wet ground carries it.",
      filmLook: "Cold blue-grey ambient against one warm sodium lamp. Deep "
        + "blacks, sodium spill on wet ground, the whole palette confined to those two.",
    }),
  },
  {
    id: "living-colour",
    name: "Living Colour",
    note: "Maximalist beauty with no story to carry. Impossible places, at their "
      + "most saturated. For a montage cut to energy rather than to plot.",
    energy: "euphoric",
    seed: styleSeed({
      world: "Impossible places at their most beautiful. Bioluminescent water, "
        + "cloud meadows, deep-space reefs, structures that grew rather than were built.",
      staging: "The figures are inside the place rather than in front of it, "
        + "belonging to it.",
      light: "Light comes from the world itself rather than from above it. Every "
        + "surface glows a little and the shadows keep their colour.",
      filmLook: "Maximal saturation, luminous throughout, deep colour in the "
        + "shadows rather than black, heavy bloom throughout.",
    }),
  },
  {
    id: "graphite-document",
    name: "Graphite Document",
    note: "Nothing but the staging. When the question is where everyone is and "
      + "what the cut does, and the look is answered later.",
    energy: "plain",
    seed: styleSeed({
      world: "Ordinary places, described for their shapes and materials rather "
        + "than their atmosphere.",
      staging: "Whatever the panel asks for, held still and read at a glance. "
        + "Clear silhouettes, clean separation between figure and ground.",
      light: "Even and readable. Contrast only where it separates one thing from "
        + "another.",
      filmLook: "Naturalistic and unstyled; the grade is decided later.",
    }),
  },
  {
    id: "first-light",
    name: "First Light",
    note: "Luminous skies, particle light, cosmic warmth. Wonder rather than "
      + "threat -- for the discovery half of a piece.",
    energy: "wondrous",
    seed: styleSeed({
      world: "Enormous open skies and horizons, weather made of light, distances "
        + "that keep going. Small human structures under very large air.",
      staging: "One figure under a very large sky, turned toward the light.",
      light: "One vast soft source low on the horizon, warm, with everything "
        + "facing it lit and everything else in soft falloff.",
      filmLook: "Warm horizon against cool upper sky, heavy atmospheric bloom, "
        + "lens flare permitted, nothing crushed.",
    }),
  },
  {
    id: "hard-vector",
    name: "Hard Vector",
    note: "Flat graphic shapes, no rendering. Reads instantly at thumbnail size "
      + "and never pretends to be a photograph.",
    energy: "graphic",
    seed: styleSeed({
      world: "Places reduced to their largest shapes. Architecture as blocks and "
        + "planes, machinery as outline, detail only where it carries meaning.",
      staging: "Strong simple compositions built from a few large shapes, the "
        + "figure a clear silhouette against a plain ground.",
      light: "Flat, with shadow used as a shape rather than as a gradient.",
      filmLook: "A short flat palette held across every frame, hard edges "
        + "between areas of colour, every area flat.",
    }),
  },
  {
    id: "close-and-tactile",
    name: "Close and Tactile",
    note: "Surfaces, hands, material. When the piece is about texture and touch "
      + "rather than about places.",
    energy: "intimate",
    seed: styleSeed({
      world: "Materials at close range. Worn metal, fabric weave, condensation, "
        + "dust, the wear on a thing that has been used.",
      staging: "Hands, faces and worn surfaces rather than rooms, with the "
        + "background falling away soft behind them.",
      light: "Raking light across a surface so its texture reads, with a shallow "
        + "fall to shadow just behind.",
      filmLook: "Muted and warm, shallow depth throughout, film grain visible in "
        + "the shadows.",
    }),
  },
  {
    id: "monolith",
    name: "Monolith",
    note: "The subject dwarfed by something enormous and still. Scale as the "
      + "whole emotional content.",
    energy: "awed",
    seed: styleSeed({
      world: "Enormous still structures of unclear purpose, older or larger than "
        + "anything around them. Empty ground running up to them.",
      staging: "One figure and something enormously larger than they are, with "
        + "clear empty ground between the two.",
      light: "One distant source behind the structure, throwing it forward as a "
        + "silhouette with light spilling around its edges.",
      filmLook: "Near-monochrome with one accent, enormous dynamic range, "
        + "haze holding the distance.",
    }),
  },
]);

/** One entry by id, or null. */
export function styleCatalogEntry(id: string | null | undefined): StyleCatalogEntry | null {
  return STYLE_CATALOG.find((entry) => entry.id === id) ?? null;
}

/**
 * The default three offered to a producer who has expressed no preference.
 *
 * Deliberately the house look, its opposite in energy, and the one that answers
 * staging without answering the look -- so the three cover the space rather than
 * agreeing with each other, which is the failure the outline pass was added to
 * fix elsewhere in this feature.
 */
export const STYLE_CATALOG_DEFAULT_IDS: readonly string[] = Object.freeze([
  "signal-noir",
  "living-colour",
  "graphite-document",
]);
