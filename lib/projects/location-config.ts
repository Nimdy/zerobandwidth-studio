/**
 * Game-like location builder: a structured config compiles into a description,
 * each coverage angle (establishing/medium/detail/alternate) gets its own
 * framing prompt, and lighting looks reshoot the same place under new light.
 * Pure + client-safe. Mirrors character-config.ts.
 */
import type { LocationConfig, LocationView } from "./types";

export const LOCATION_VIEWS: LocationView[] = ["establishing", "medium", "detail", "alternate"];

export const LOCATION_OPTIONS = {
  place: [
    "city street", "alley", "hotel room", "apartment", "rooftop", "beach",
    "coastal road", "forest", "desert", "warehouse", "nightclub", "subway",
    "parking garage", "field", "mountain",
  ],
  timeOfDay: ["dawn", "morning", "midday", "golden hour", "dusk", "blue hour", "night", "midnight"],
  weather: ["clear", "overcast", "rain", "heavy rain", "fog", "mist", "storm", "snow", "humid haze"],
  lighting: [
    "neon", "natural daylight", "golden sunlight", "moonlight", "firelight",
    "harsh fluorescent", "candlelight", "backlit", "practical lights",
  ],
  mood: ["lonely", "intimate", "euphoric", "tense", "serene", "eerie", "nostalgic", "dreamlike", "gritty"],
} as const;

export const LOCATION_GROUPS: {
  title: string;
  fields: { key: keyof LocationConfig; label: string; options?: readonly string[]; placeholder?: string }[];
}[] = [
  {
    title: "Place & time",
    fields: [
      { key: "place", label: "Place", options: LOCATION_OPTIONS.place },
      { key: "timeOfDay", label: "Time of day", options: LOCATION_OPTIONS.timeOfDay },
      { key: "weather", label: "Weather", options: LOCATION_OPTIONS.weather },
    ],
  },
  {
    title: "Light & mood",
    fields: [
      { key: "lighting", label: "Lighting", options: LOCATION_OPTIONS.lighting },
      { key: "mood", label: "Mood", options: LOCATION_OPTIONS.mood },
    ],
  },
  {
    title: "Details",
    fields: [
      { key: "elements", label: "Key elements", placeholder: "wet asphalt, neon signage, palm fronds" },
      { key: "palette", label: "Palette", placeholder: "cyan, magenta, wet asphalt" },
    ],
  },
];

/** Compile the structured config into a natural-language location description. */
export function compileLocation(c: LocationConfig): string {
  const parts: string[] = [];
  if (c.place?.trim()) parts.push(c.place.trim());
  const time = [c.timeOfDay, c.weather].map((s) => s?.trim()).filter(Boolean).join(", ");
  if (time) parts.push(time);
  if (c.lighting?.trim()) parts.push(`${c.lighting.trim()} lighting`);
  if (c.elements?.trim()) parts.push(c.elements.trim());
  if (c.palette?.trim()) parts.push(`palette: ${c.palette.trim()}`);
  if (c.mood?.trim()) parts.push(`${c.mood.trim()} mood`);
  return parts.join(", ");
}

const VIEW_FRAMING: Record<LocationView, string> = {
  establishing:
    "wide establishing master shot showing the whole empty space, deep atmospheric perspective, scene-setting coverage",
  // NB: never say "where a performer would stand" — under z-image (cfg=1,
  // negatives inert) that positive-side phrase conjures a person into an empty
  // location. Describe the EMPTY staging area instead.
  medium:
    "medium shot at eye level looking across the empty staging area of the space, natural eye-level camera",
  detail:
    "close-up detail shot of the location's textures and atmosphere, shallow depth of field, tactile surfaces",
  alternate:
    "reverse angle from the opposite side of the space, looking back across the empty location for coverage",
};

/**
 * The Z-Image prompt for one coverage angle of a location. The "empty" language
 * is on the POSITIVE side on purpose: z-image runs cfg=1 so the negative is
 * inert, and a bare "no people" tail loses to any subject language upstream.
 */
export function locationViewPrompt(view: LocationView, description: string): string {
  return [
    description.trim(),
    VIEW_FRAMING[view],
    "completely empty and unpopulated, no people, no person, no figures, deserted",
    "photorealistic, high detail, premium color grade",
    "no text, no watermark, no logo",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Lighting/time-of-day presets for location looks. Each description is a
 * lighting fragment ONLY — light quality, color, and mood. It never names or
 * changes the place itself, so the same fragment re-lights any location.
 */
export const LOCATION_LOOK_PRESETS: { id: string; label: string; description: string }[] = [
  {
    id: "golden-hour",
    label: "Golden hour",
    description:
      "warm low golden-hour sunlight, long soft shadows, amber highlights, gentle honeyed haze",
  },
  {
    id: "night-neon",
    label: "Night neon",
    description:
      "night, saturated neon glow, cyan and magenta rim light, deep shadows, glossy reflections catching colored light",
  },
  {
    id: "blue-hour",
    label: "Blue hour",
    description:
      "blue-hour twilight, cool indigo ambient light, warm practicals glowing against a fading sky",
  },
  {
    id: "overcast",
    label: "Overcast",
    description:
      "soft overcast daylight, diffuse shadowless light, muted desaturated tones, quiet gray glow",
  },
  {
    id: "rain-wet-streets",
    label: "Rain-wet",
    description:
      "rain-soaked light, wet surfaces mirroring every light source, drizzle haze, moody specular highlights",
  },
  {
    id: "dawn-fog",
    label: "Dawn fog",
    description:
      "pale dawn light through drifting fog, soft diffusion, cold blue-gray cast warming faintly at the horizon",
  },
  {
    id: "harsh-noon",
    label: "Harsh noon",
    description:
      "harsh overhead noon sun, hard-edged shadows, high contrast, bleached highlights, unforgiving clarity",
  },
  {
    id: "candlelit",
    label: "Candlelit",
    description:
      "warm candlelight and practical lamps, flickering amber pools of light, soft falloff into darkness",
  },
];
