/**
 * Type-aware idea generation for the Canvas board — LOCAL and deterministic
 * (seeded), like the Director. Each suggested type has a bank of authored
 * templates with {color}/{mood} slots filled from the PROJECT's own color
 * world + mood, so ideas come out already on-brand. Custom types blend the
 * subject-ish banks so an invented type is never left with an empty tray.
 */
import { resolveAssetType } from "@/lib/projects/design-board";

export interface DesignSuggestion {
  name: string;
  description: string;
}

interface SuggestionSource {
  mood?: string;
  colorWorld?: string;
  genre?: string;
}

/** Deterministic PRNG — same seed, same tray (reshuffle = seed + 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: T[], fallback: T): T {
  if (!list.length) return fallback;
  return list[Math.floor(rng() * list.length)];
}

function shuffled<T>(rng: () => number, list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function terms(value: string | undefined, fallback: string[]): string[] {
  const parts = (value ?? "")
    .split(/[,·]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1 && s.length < 40);
  return parts.length ? parts : fallback;
}

const FALLBACK_COLORS = ["electric cyan", "violet-magenta", "chrome white", "sunrise gold"];
const FALLBACK_MOODS = ["hypnotic", "intimate", "kinetic", "melancholy"];

const BANKS: Record<string, DesignSuggestion[]> = {
  style: [
    { name: "35mm night film", description: "35mm film photography, heavy grain, {color} practical lights, deep shadows, {mood} night exteriors" },
    { name: "Chiaroscuro portrait", description: "single hard key light, chiaroscuro contrast, {color} rim light, black negative space, painterly {mood} portraits" },
    { name: "VHS memory", description: "degraded VHS texture, chromatic bleed, {color} timestamp glow, soft tracking errors, nostalgic {mood} haze" },
    { name: "Liquid chrome", description: "liquid chrome and glass surfaces, {color} reflections, specular highlights, sterile studio black, futuristic {mood} sheen" },
    { name: "Golden-hour anamorphic", description: "anamorphic widescreen, golden-hour backlight, {color} lens flares, long shadows, {mood} cinematic sprawl" },
    { name: "Ink & smoke", description: "ink-in-water diffusion, drifting smoke, {color} pigment blooms, slow swirling motion, {mood} abstraction" },
    { name: "Brutalist minimal", description: "brutalist concrete geometry, fog, one {color} accent per frame, vast negative space, austere {mood} formality" },
    { name: "Neo-noir neon", description: "neo-noir framing, rain-slick reflections, {color} neon signage, venetian-blind shadows, {mood} tension" },
    { name: "Dream pastel", description: "overexposed pastel dreamscape, {color} gradients, soft focus bloom, floating dust motes, weightless {mood} calm" },
    { name: "Documentary handheld", description: "handheld vérité, available light, honest skin texture, {color} ambient spill, unpolished {mood} intimacy" },
  ],
  prop: [
    { name: "Cracked gold telephone", description: "vintage rotary telephone in cracked gold leaf, worn brass dial" },
    { name: "Storm in a bottle", description: "corked glass bottle containing a miniature storm cloud, {color} lightning inside" },
    { name: "Analog synth altar", description: "wall of patched analog synthesizers, glowing {color} LEDs, tangled cables" },
    { name: "Shattered mirror", description: "tall shattered mirror, each shard reflecting a different {mood} moment" },
    { name: "Burning polaroid", description: "polaroid photograph curling as it burns, {color} ember glow at the edge" },
    { name: "Brass diving helmet", description: "antique brass diving helmet, fogged glass porthole, {color} light leaking from inside" },
    { name: "Hovering orb", description: "levitating obsidian orb, thin {color} light seam around its equator" },
    { name: "Dead flowers in neon", description: "wilted bouquet wrapped in a bent {color} neon tube, petals falling" },
    { name: "Reel-to-reel ghost", description: "reel-to-reel tape machine playing by itself, tape spilling into the air" },
    { name: "Chrome mask", description: "featureless chrome mask on a velvet stand, warping {color} reflections" },
  ],
  "location-ref": [
    { name: "Flooded ballroom", description: "abandoned ballroom flooded ankle-deep, chandelier reflections, {color} light through broken windows" },
    { name: "Rooftop at blue hour", description: "brutalist rooftop at blue hour, city grid below, {color} skyline haze" },
    { name: "Overgrown greenhouse", description: "victorian greenhouse reclaimed by vines, shafts of {color} light through fogged glass" },
    { name: "Neon parking garage", description: "empty parking garage, {color} strip lights, wet concrete, long echoing perspective" },
    { name: "Salt flat mirror", description: "endless salt flat after rain, perfect sky mirror, {mood} horizon" },
    { name: "Night train interior", description: "empty night train carriage, flickering {color} fluorescents, tunnel lights strobing past" },
    { name: "Desert drive-in", description: "derelict desert drive-in theater, torn screen, {color} dusk gradient behind" },
    { name: "Cathedral of servers", description: "vast dark data hall, aisles of blinking {color} server lights like votive candles" },
    { name: "Tide-pool cave", description: "sea cave at low tide, bioluminescent {color} pools, wet stone glitter" },
    { name: "Snowed-in motel", description: "roadside motel buried in snow, one lit window, {color} vacancy sign buzzing" },
  ],
  motif: [
    { name: "Falling ash", description: "slow falling ash drifting through every scene, catching {color} light" },
    { name: "Circling birds", description: "distant flock of birds circling, always in the sky, {mood} omen" },
    { name: "Ripples", description: "concentric ripples in water, coffee, glass, echoing across scenes" },
    { name: "Red thread", description: "a single {color} thread appearing across locations, connecting subjects" },
    { name: "Clocks without hands", description: "clock faces with missing hands recurring in the background" },
    { name: "Light through blinds", description: "banded light through blinds sweeping across walls as time passes" },
    { name: "Static bloom", description: "brief {color} analog static blooming at emotional peaks" },
    { name: "Moths to light", description: "moths gathering around every practical light source" },
    { name: "Reflections mis-match", description: "reflections that lag or differ slightly from their subject" },
    { name: "Petals on water", description: "single flower petals landing on still water, {mood} punctuation" },
  ],
  wardrobe: [
    { name: "Iridescent bomber", description: "oversized iridescent bomber jacket shifting {color} hues, chrome zips" },
    { name: "Monochrome tailoring", description: "sharp monochrome suit, {color} pocket silk, patent boots" },
    { name: "Desert layers", description: "sun-bleached layered linen, dust-worn boots, {color} scarf in the wind" },
    { name: "Club armor", description: "sculptural PVC jacket, {color} underglow piping, mirrored visor" },
    { name: "Silk and chains", description: "flowing {color} silk slip with layered silver chains, bare feet" },
    { name: "Retro tracksuit", description: "vintage {color} tracksuit, white tube socks, classic leather sneakers" },
    { name: "Painter's whites", description: "paint-splattered white coveralls, {color} pigment stains, rolled cuffs" },
    { name: "Feathered coat", description: "floor-length feathered coat catching {color} stage light" },
  ],
};

/** Custom/invented types get a blended tray rather than an empty one. */
const CUSTOM_BLEND = ["prop", "motif", "location-ref"];

/**
 * Ideas for the add-asset form, tuned to the selected TYPE and colored by the
 * project's palette/mood. Same (type, seed) in, same tray out.
 */
export function designSuggestions(
  type: string,
  source: SuggestionSource,
  seed = 1,
  count = 5,
): DesignSuggestion[] {
  const resolved = resolveAssetType(type);
  const rng = mulberry32(seed * 2654435761 + resolved.id.length);
  const colors = terms(source.colorWorld, FALLBACK_COLORS);
  const moods = terms(source.mood, FALLBACK_MOODS);

  const bank =
    BANKS[resolved.id] ??
    CUSTOM_BLEND.flatMap((id) => BANKS[id]).map((s) => ({
      ...s,
      // An invented type reads its own name back so the tray feels intentional.
      description: s.description,
    }));

  return shuffled(rng, bank)
    .slice(0, Math.max(1, count))
    .map((s) => ({
      name: s.name,
      description: s.description
        .replaceAll("{color}", pick(rng, colors, FALLBACK_COLORS[0]))
        .replaceAll("{mood}", pick(rng, moods, FALLBACK_MOODS[0])),
    }));
}
