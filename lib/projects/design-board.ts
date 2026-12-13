/**
 * Canvas board domain rules: asset types, reference-render prompts, and the
 * prompt fragments woven into shots. Pure + client-safe (types only) so the
 * board UI can preview exactly what the render/prompt routes will do.
 *
 * The type system is deliberately OPEN-ENDED: an asset's `type` is a free
 * string, and DESIGN_ASSET_TYPES below is just suggestion DATA (chips in the
 * UI), not an enum — whatever the user invents next is as first-class as
 * "style". Behavior hangs off the resolved `promptRole`, never the raw type.
 */
import type { DesignAsset } from "./types";

/** How an asset participates in prompts: a look, a place, or a thing. */
export type DesignPromptRole = "style" | "setting" | "subject";

export interface DesignAssetType {
  id: string;
  label: string;
  emoji: string;
  promptRole: DesignPromptRole;
}

/** Suggested types — shipped as data so custom types stay first-class. */
export const DESIGN_ASSET_TYPES: DesignAssetType[] = [
  { id: "style", label: "Style", emoji: "🎨", promptRole: "style" },
  { id: "prop", label: "Prop", emoji: "🎭", promptRole: "subject" },
  // NOTE: no "Location" suggestion — locations are LIBRARY entities (rendered
  // references + 4 coverage angles + lighting looks) linked to scenes via the
  // scene pickers; a canvas card would be a weaker duplicate. Existing
  // location-ref assets keep working via resolveAssetType's custom-type path.
  { id: "motif", label: "Motif", emoji: "🔁", promptRole: "style" },
  { id: "wardrobe", label: "Wardrobe", emoji: "👗", promptRole: "subject" },
];

/**
 * Resolve any type string — suggested or invented — to full type info.
 * Custom types default to the "subject" role: a thing the camera can feature
 * is the safest reading of "something I haven't discovered yet".
 */
export function resolveAssetType(type: string): DesignAssetType {
  const id = type.trim();
  // Legacy canvas location cards (pre-library linking) keep their role.
  if (id === "location-ref") {
    return { id: "location-ref", label: "Location", emoji: "📍", promptRole: "setting" };
  }
  const known = DESIGN_ASSET_TYPES.find((t) => t.id === id);
  if (known) return known;
  return {
    id,
    label: id ? id.charAt(0).toUpperCase() + id.slice(1) : "Asset",
    emoji: "🧩",
    promptRole: "subject",
  };
}

/** Reference-render dimensions per prompt role (multiples of 32 for Z-Image). */
export function designAssetDims(type: string): { width: number; height: number } {
  // Settings read as places → wide establishing frame; boards/things → square.
  return resolveAssetType(type).promptRole === "setting"
    ? { width: 1024, height: 576 }
    : { width: 1024, height: 1024 };
}

const NO_TEXT = "no text, no watermark, no logo";

/** The Z-Image prompt for an asset's reference render, composed per prompt role. */
export function designAssetRefPrompt(asset: Pick<DesignAsset, "type" | "description">): string {
  const desc = asset.description.trim();
  const role = resolveAssetType(asset.type).promptRole;
  if (role === "style") {
    return [
      `style reference board, ${desc}, cohesive visual style study`,
      "premium color grade, high detail",
      NO_TEXT,
    ].join(", ");
  }
  if (role === "setting") {
    return [
      desc,
      "wide cinematic establishing reference of the location, no people, atmospheric depth, photorealistic, high detail",
      NO_TEXT,
    ].join(", ");
  }
  // subject — a prop/wardrobe/anything rendered like a studio product reference.
  return [
    `studio reference of ${desc}`,
    "single subject centered on a clean seamless neutral backdrop, soft even lighting, photorealistic, high detail",
    NO_TEXT,
  ].join(", ");
}

/**
 * Join fragments with "; " keeping whole fragments within maxChars — a cut
 * mid-description would leave dangling half-sentences in the render prompt.
 * Only when the very first fragment alone overflows is it hard-truncated.
 */
export function compactJoin(fragments: string[], maxChars: number): string {
  const parts = fragments.map((f) => f.trim()).filter(Boolean);
  let out = "";
  for (const part of parts) {
    const next = out ? `${out}; ${part}` : part;
    if (next.length > maxChars) break;
    out = next;
  }
  if (!out && parts.length > 0) {
    return `${parts[0].slice(0, Math.max(1, maxChars - 1))}…`;
  }
  return out;
}

/** Character budget for the project-wide style contract in shot prompts. */
export const STYLE_CONTRACT_MAX_CHARS = 300;

/**
 * The project-wide style contract: every style-role asset's description
 * (style, motif, and any future style-role type), compacted to budget. "" when
 * the board has none — old projects compose byte-identical prompts.
 */
export function styleContract(
  assets: DesignAsset[] | undefined,
  maxChars = STYLE_CONTRACT_MAX_CHARS,
): string {
  if (!assets?.length) return "";
  const fragments = assets
    .filter((a) => resolveAssetType(a.type).promptRole === "style")
    .map((a) => a.description);
  return compactJoin(fragments, maxChars);
}

/**
 * The per-shot "Featuring" fragment: descriptions of the subject-role assets a
 * shot references, in the shot's own order. Missing/deleted ids and non-subject
 * roles (already woven project-wide or as Setting) are silently skipped.
 */
export function featuringFragment(
  assets: DesignAsset[] | undefined,
  ids: string[] | undefined,
): string {
  if (!assets?.length || !ids?.length) return "";
  const byId = new Map(assets.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const fragments: string[] = [];
  for (const id of ids) {
    const asset = byId.get(id);
    if (!asset || seen.has(id)) continue;
    seen.add(id);
    if (resolveAssetType(asset.type).promptRole !== "subject") continue;
    const desc = asset.description.trim();
    if (desc) fragments.push(desc);
  }
  return fragments.join("; ");
}
