/**
 * Game-like character builder: a structured config compiles into a description,
 * and each reference angle (front/side/back/headshot) gets its own framing
 * prompt. Pure + client-safe.
 */
import type {
  CharacterConfig,
  CharacterUploadView,
  CharacterView,
} from "./types";
import { stripScreenGraphics } from "./prompt";

export const CHARACTER_VIEWS: CharacterView[] = [
  "front",
  "body",
  "side",
  "back",
  "headshot",
];

/** Upload writes stay deliberately narrow. `body` is the only promoted slot
 * outside the historical four because Front Full-Body is a required baseline. */
// `body` used to be appended here because it was writable but not renderable.
// It is a CharacterView now, so uploads and renders cover the same slots.
export const CHARACTER_UPLOAD_VIEWS: CharacterUploadView[] = [...CHARACTER_VIEWS];

/** Exact write contract for the recovery runner's managed character slots. */
export function isCharacterView(value: unknown): value is CharacterView {
  return (
    typeof value === "string" &&
    CHARACTER_VIEWS.includes(value as CharacterView)
  );
}

export function isCharacterUploadView(
  value: unknown,
): value is CharacterUploadView {
  return (
    typeof value === "string" &&
    CHARACTER_UPLOAD_VIEWS.includes(value as CharacterUploadView)
  );
}

/** Dropdown options for the builder (free text is still allowed via the input). */
export const CONFIG_OPTIONS = {
  gender: ["woman", "man", "androgynous person", "non-binary person"],
  build: [
    "slim",
    "athletic",
    "curvy",
    "muscular",
    "petite",
    "tall and lean",
    "stocky",
  ],
  skinTone: [
    "fair",
    "warm golden",
    "olive",
    "deep brown",
    "porcelain",
    "tan",
    "ebony",
  ],
  hairStyle: [
    "short cropped",
    "buzzcut",
    "wavy shoulder-length",
    "long straight",
    "curly",
    "box braids",
    "high ponytail",
    "undercut",
    "afro",
    "slicked back",
  ],
  hairColor: [
    "black",
    "dark brown",
    "chestnut",
    "blonde",
    "platinum",
    "auburn",
    "silver",
    "neon-dyed",
  ],
  eyeColor: ["brown", "hazel", "green", "blue", "grey", "amber"],
} as const;

/** UI field groups (game-creator style panels). */
export const CONFIG_GROUPS: {
  title: string;
  fields: {
    key: keyof CharacterConfig;
    label: string;
    options?: readonly string[];
    placeholder?: string;
  }[];
}[] = [
  {
    title: "Body",
    fields: [
      { key: "gender", label: "Presenting", options: CONFIG_OPTIONS.gender },
      { key: "age", label: "Age", placeholder: "late 20s" },
      { key: "build", label: "Build", options: CONFIG_OPTIONS.build },
      { key: "skinTone", label: "Skin", options: CONFIG_OPTIONS.skinTone },
    ],
  },
  {
    title: "Hair & eyes",
    fields: [
      {
        key: "hairStyle",
        label: "Hair style",
        options: CONFIG_OPTIONS.hairStyle,
      },
      {
        key: "hairColor",
        label: "Hair color",
        options: CONFIG_OPTIONS.hairColor,
      },
      { key: "eyeColor", label: "Eye color", options: CONFIG_OPTIONS.eyeColor },
    ],
  },
  {
    title: "Wardrobe",
    fields: [
      {
        key: "top",
        label: "Top",
        placeholder: "charcoal linen blazer over black slip",
      },
      {
        key: "bottom",
        label: "Bottom",
        placeholder: "tailored wide-leg trousers",
      },
      {
        key: "footwear",
        label: "Footwear",
        placeholder: "black leather boots",
      },
      {
        key: "accessories",
        label: "Accessories",
        placeholder: "silver rings, small gold hoops",
      },
    ],
  },
  {
    title: "Vibe",
    fields: [
      {
        key: "vibe",
        label: "Presence / energy",
        placeholder: "quiet intensity, magnetic",
      },
    ],
  },
];

/**
 * Fields a "look" (wardrobe variant) edits — identity (Body) stays fixed so
 * it's the same person in a new outfit. Reuses the character builder groups.
 */
export const LOOK_GROUPS = CONFIG_GROUPS.filter((g) => g.title !== "Body");

/** Compile the structured config into a natural-language character description. */
export function compileCharacter(c: CharacterConfig): string {
  const parts: string[] = [];
  const person = [c.age, c.build, c.gender]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ");
  if (person) parts.push(person);
  if (c.skinTone?.trim()) parts.push(`${c.skinTone.trim()} skin`);
  const hair = [c.hairColor, c.hairStyle]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ");
  if (hair) parts.push(`${hair} hair`);
  if (c.eyeColor?.trim()) parts.push(`${c.eyeColor.trim()} eyes`);
  const wardrobe = [c.top, c.bottom, c.footwear]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(", ");
  if (wardrobe) parts.push(`wearing ${wardrobe}`);
  if (c.accessories?.trim()) parts.push(c.accessories.trim());
  if (c.vibe?.trim()) parts.push(c.vibe.trim());
  return parts.join(", ");
}

/*
 * OWNERSHIP OF THE DESCRIPTION. The compiler owns a description only while
 * it is empty or exactly what the compiler last produced. The moment anything
 * else is written there (by a producer, or by the casting room, whose
 * official step writes a BEING's anatomy that no builder field can hold) the
 * description is authored, and the builder records what its fields say
 * without touching it.
 *
 * 2026-08-28: the create form got this rule. 2026-09-05: the Edit card and
 * the look editor had kept the unconditional compile, and "Measure from
 * photo" recompiled after filling fields, so opening Edit on a casting-made
 * being, touching one dropdown (or measuring the photograph) and pressing
 * Save replaced "translucent particle-filament ... ring-glyph core ... tail
 * of cyan ribbons" with "late 30s man, tan skin, blue eyes". Every render
 * reads the description. One rule, one place, four callers.
 */
export function descriptionIsBuilderOwned(
  description: string,
  config: CharacterConfig | undefined,
): boolean {
  return description.trim() === "" || description === compileCharacter(config ?? {});
}

/** The description after a builder field changes: rewritten only while the compiler owns it. */
export function descriptionAfterBuilderChange(
  current: string,
  previous: CharacterConfig | undefined,
  next: CharacterConfig,
): string {
  return descriptionIsBuilderOwned(current, previous) ? compileCharacter(next) : current;
}

/**
 * Render size for each reference angle. Also the export size for pose-mannequin
 * images — the pose path VAE-encodes the mannequin, so ITS dimensions become
 * the output dimensions and must match the plain text-to-image path.
 */
export const VIEW_DIMS: Record<
  CharacterView,
  { width: number; height: number }
> = {
  front: { width: 768, height: 1152 },
  body: { width: 768, height: 1152 },
  side: { width: 768, height: 1152 },
  back: { width: 768, height: 1152 },
  headshot: { width: 768, height: 960 },
};

const VIEW_FRAMING: Record<CharacterView, string> = {
  front:
    "full-body character reference, standing front view facing the camera, whole figure from head to feet in frame",
  // Identical framing to `front` on purpose: this IS the full-body front. The
  // two slots exist because the Studio renamed the producer-facing one.
  body:
    "full-body character reference, standing front view facing the camera, whole figure from head to feet in frame",
  side: "full-body character reference, standing side profile view, whole figure from head to feet in frame",
  back: "full-body character reference, standing back view facing away from the camera, whole figure from head to feet in frame",
  headshot:
    "headshot portrait, face and shoulders, facing the camera, sharp focus on the face",
};

/** The Z-Image prompt for one reference angle of a character. */
export function viewPrompt(description: string, view: CharacterView): string {
  return [
    // Positive-side screen-graphics guard (same chokepoint as composeShotPrompt):
    // at cfg≈1 the trailing "no text/logo" is inert, so a description like
    // "band-logo t-shirt" (very common from a VLM reading a photo) would burn a
    // literal logo/watermark/text into the reference sheet. Strip it here.
    stripScreenGraphics(description.trim()),
    VIEW_FRAMING[view],
    "plain seamless off-white studio background, soft even lighting, photorealistic, high detail",
    "no text, no watermark, no logo",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The view prompt for a QWEN-EDIT-GROUNDED render: an uploaded reference image
 * (front/headshot) owns identity, so the text claims the NEW camera angle and
 * holds the likeness/wardrobe constant while Qwen-Image-Edit rotates the subject.
 * Front→side is reliable; front→back is best-effort. Used by "generate the rest".
 */
export function groundedViewPrompt(
  description: string,
  view: CharacterView,
): string {
  // Identity comes from the reference IMAGE — the description is supplementary and
  // may be empty (upload-only characters, since the auto-describe VLM was removed).
  const desc = stripScreenGraphics(description.trim());
  return [
    desc
      ? `the exact same person from the reference image, ${desc}, with identical face, hairstyle, and outfit`
      : "the exact same person from the reference image, identical face, hairstyle, and outfit",
    VIEW_FRAMING[view],
    "plain seamless off-white studio background, soft even lighting, photorealistic, high detail",
    "no text, no watermark, no logo",
  ]
    .filter(Boolean)
    .join(", ");
}
