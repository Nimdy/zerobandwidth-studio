import { existsSync } from "node:fs";
import path from "node:path";
import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { hasTraversal } from "@/lib/projects/validate";

/**
 * TELEMETRY OUTLIVES ITS MEDIA (2026-12-02). Telemetry rows are kept after a project, a Run or its output files are
 * deleted, so a historical row can name a picture that no longer exists; the page then asked `/api/comfy/view` for
 * it, got a 404 and drew a broken image. This marks every media reference in a telemetry response (an object with
 * `filename`, `subfolder` and `type`) whose file is gone from ComfyUI's output or input folder with
 * `available: false`, so the page shows an unavailable-media placeholder and never requests it. It changes only the
 * RESPONSE: the stored telemetry and measurement records are read, never written, and nothing is recreated.
 *
 * A `temp` reference, or one this host cannot resolve, is left as it is (the page falls back on the image's own
 * error); only a file that this host's ComfyUI folder demonstrably lacks is marked.
 */
type MediaLike = { filename: string; subfolder: string; type: string };

function isMediaRef(value: unknown): value is MediaLike {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.filename === "string" && typeof ref.subfolder === "string" && typeof ref.type === "string";
}

/** Whether this host's ComfyUI folder holds the file; null when it cannot say. */
export function telemetryMediaPresent(ref: MediaLike, roots: { output: string; input: string } = { output: OUTPUT_DIR, input: INPUT_DIR }): boolean | null {
  const root = ref.type === "output" ? roots.output : ref.type === "input" ? roots.input : null;
  if (!root || !ref.filename || hasTraversal(ref.filename) || hasTraversal(ref.subfolder)) return null;
  if (!existsSync(root)) return null;
  return existsSync(path.join(root, ref.subfolder, ref.filename));
}

/** A copy of `value` with every missing media reference marked `available: false`. */
export function markUnavailableTelemetryMedia<T>(value: T, roots?: { output: string; input: string }): T {
  const seen = new Map<string, boolean | null>();
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    if (isMediaRef(node)) {
      const key = `${node.type}\u0000${node.subfolder}\u0000${node.filename}`;
      if (!seen.has(key)) seen.set(key, telemetryMediaPresent(node, roots));
      return seen.get(key) === false ? { ...node, available: false } : node;
    }
    return Object.fromEntries(Object.entries(node).map(([key, entry]) => [key, walk(entry)]));
  };
  return walk(value) as T;
}
