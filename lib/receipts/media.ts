import type { GenerationReceiptArtifactBindingProjection } from "@/lib/receipts/types";

export type GenerationReceiptArtifactMediaKind =
  | "image"
  | "video"
  | "audio"
  | "file";

export interface GenerationReceiptArtifactMedia {
  kind: GenerationReceiptArtifactMediaKind;
  mediaKind: string;
  filename: string;
  src: string;
}

function hasTraversal(value: string): boolean {
  return (
    value.includes("..")
    || value.startsWith("/")
    || value.startsWith("\\")
    || /^[a-zA-Z]:/.test(value)
  );
}

/**
 * Turn a contract-validated receipt artifact projection into a media URL.
 * The recorded identity is immutable evidence. This locator-only proxy does
 * not reverify today's file bytes against the recorded hash.
 * Filesystem access remains server-side behind `/api/comfy/view`; this helper
 * accepts only durable ComfyUI input/output locators and never reads raw event
 * payloads directly.
 */
export function generationReceiptArtifactMedia(
  artifact: GenerationReceiptArtifactBindingProjection,
): GenerationReceiptArtifactMedia | null {
  if (artifact.state !== "present" || !artifact.identity) return null;

  const locator = artifact.identity.locator;
  const filename = locator.filename;
  const subfolder = locator.subfolder;
  const type = locator.type;
  if (
    typeof filename !== "string"
    || filename.trim().length === 0
    || typeof subfolder !== "string"
    || hasTraversal(filename)
    || hasTraversal(subfolder)
    || (type !== "input" && type !== "output")
  ) {
    return null;
  }

  const mediaKind = artifact.identity.mediaKind;
  const kind: GenerationReceiptArtifactMediaKind =
    mediaKind === "image" || mediaKind === "video" || mediaKind === "audio"
      ? mediaKind
      : "file";
  const params = new URLSearchParams({ filename, subfolder, type });
  return {
    kind,
    mediaKind,
    filename,
    src: `/api/comfy/view?${params.toString()}`,
  };
}
