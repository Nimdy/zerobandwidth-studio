import type { ComfyRef } from "@/lib/projects/types";

/**
 * Canonical decomposition for a ComfyUI input selector. This guarantees the
 * selector stored in a graph and the local ref-to-path projection name the
 * same file instead of relying on later basename/subfolder sanitization.
 */
export function isCanonicalWorkflowPackageInputRef(
  value: unknown,
): value is ComfyRef & { type: "input" } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Partial<ComfyRef>;
  if (
    ref.type !== "input"
    || typeof ref.filename !== "string"
    || ref.filename.length === 0
    || ref.filename === "."
    || ref.filename === ".."
    || ref.filename.includes("/")
    || ref.filename.includes("\\")
    || ref.filename.includes("\0")
    || typeof ref.subfolder !== "string"
    || ref.subfolder.includes("\\")
    || ref.subfolder.includes("\0")
  ) return false;
  if (ref.subfolder.length === 0) return true;
  if (ref.subfolder.startsWith("/") || ref.subfolder.endsWith("/")) return false;
  return ref.subfolder
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

export function workflowPackageInputSelector(
  locator: Pick<ComfyRef, "filename" | "subfolder">,
): string {
  return locator.subfolder.length > 0
    ? `${locator.subfolder}/${locator.filename}`
    : locator.filename;
}
