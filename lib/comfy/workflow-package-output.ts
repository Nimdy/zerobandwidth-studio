import type { WorkflowDeclaredArtifact } from "./workflow-catalog-types";
import type { ComfyRef } from "../projects/types";
import { badRef } from "../projects/validate";

export type WorkflowPackageOutputResolutionStatus =
  | "resolved"
  | "unsupported-declaration"
  | "history-unavailable"
  | "history-missing"
  | "history-malformed"
  | "output-missing"
  | "output-ambiguous"
  | "output-invalid";

interface WorkflowPackageOutputResolutionBase {
  status: WorkflowPackageOutputResolutionStatus;
  ok: boolean;
  message: string;
  observedCount: number;
}

export interface WorkflowPackageOutputResolved
  extends WorkflowPackageOutputResolutionBase {
  status: "resolved";
  ok: true;
  output: ComfyRef;
}

export interface WorkflowPackageOutputFailure
  extends WorkflowPackageOutputResolutionBase {
  status: Exclude<WorkflowPackageOutputResolutionStatus, "resolved">;
  ok: false;
}

export type WorkflowPackageOutputResolution =
  | WorkflowPackageOutputResolved
  | WorkflowPackageOutputFailure;

export interface ResolveWorkflowPackageOutputInput {
  history: unknown;
  promptId: string;
  declaration: WorkflowDeclaredArtifact;
}

const EXTENSIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  image: Object.freeze([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"]),
  video: Object.freeze([".mp4", ".webm", ".mov", ".mkv", ".m4v", ".gif"]),
  audio: Object.freeze([".wav", ".mp3", ".flac", ".aac", ".m4a", ".ogg"]),
});

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function mediaMatches(filename: string, mediaKind: string): boolean {
  const extensions = EXTENSIONS[mediaKind];
  if (!extensions) return false;
  const lower = filename.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

function candidateRef(value: unknown): ComfyRef | null {
  const candidate = record(value);
  if (!candidate || typeof candidate.filename !== "string") return null;
  const ref: ComfyRef = {
    filename: candidate.filename,
    subfolder:
      typeof candidate.subfolder === "string" ? candidate.subfolder : "",
    type: typeof candidate.type === "string" ? candidate.type : "output",
  };
  return ref;
}

function outputRefs(outputs: Record<string, unknown>): ComfyRef[] {
  const refs: ComfyRef[] = [];
  const seen = new Set<string>();
  for (const nodeOutput of Object.values(outputs)) {
    const object = record(nodeOutput);
    if (!object) continue;
    for (const value of Object.values(object)) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        const ref = candidateRef(item);
        if (!ref) continue;
        const identity = JSON.stringify([ref.type, ref.subfolder, ref.filename]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        refs.push(ref);
      }
    }
  }
  return refs;
}

/**
 * Resolve the first tracer's deliberately narrow artifact contract. A package
 * with multiple roles or outputs needs explicit node selectors in its catalog;
 * this helper refuses to guess until that contract exists.
 */
export function resolveSingleWorkflowPackageOutput(
  input: ResolveWorkflowPackageOutputInput,
): WorkflowPackageOutputResolution {
  const failure = (
    status: WorkflowPackageOutputFailure["status"],
    message: string,
    observedCount = 0,
  ): WorkflowPackageOutputFailure => ({
    status,
    ok: false,
    message,
    observedCount,
  });

  const declaration = input.declaration;
  if (
    !declaration
    || declaration.direction !== "output"
    || declaration.cardinality !== "one"
    || !Object.hasOwn(EXTENSIONS, declaration.mediaKind)
  ) {
    return failure(
      "unsupported-declaration",
      "This Workflow Package output needs a singular image, video, or audio declaration.",
    );
  }
  if (input.history === null || input.history === undefined) {
    return failure(
      "history-unavailable",
      `ComfyUI history was unavailable for prompt ${input.promptId}.`,
    );
  }
  const history = record(input.history);
  if (!history) {
    return failure("history-malformed", "ComfyUI history is not an object.");
  }
  if (!Object.hasOwn(history, input.promptId)) {
    return failure(
      "history-missing",
      `ComfyUI history has no entry for prompt ${input.promptId}.`,
    );
  }
  const entry = record(history[input.promptId]);
  const outputs = record(entry?.outputs);
  if (!entry || !outputs) {
    return failure(
      "history-malformed",
      `ComfyUI history for ${input.promptId} has no outputs object.`,
    );
  }
  /*
   * AN INPUT IS NEVER THE RESULT (2026-11-20). ComfyUI v0.45's LoadVideo reports the clip it loaded among a prompt's
   * outputs, as a reference of type "input" in ComfyUI's input folder. Every clip-in package (the shot clip effects, the
   * Lab's Video → Video effects, Retake) saves one result and so read as two videos: the first Retake Runs, the first
   * clip-in renders since the v0.45 update, were all refused "produced 2 video artifacts; refusing to guess". A reference
   * into the input folder cannot be the declared output (the check below refuses one), so it is not counted. A preview
   * ("temp") or a second saved output is counted as before, and two real outputs are still refused.
   */
  const allRefs = outputRefs(outputs).filter((ref) => ref.type !== "input");
  const matching = allRefs.filter((ref) =>
    mediaMatches(ref.filename, declaration.mediaKind),
  );
  if (matching.length === 0) {
    return failure(
      "output-missing",
      `Declared output ${declaration.id} produced no ${declaration.mediaKind} artifact.`,
      0,
    );
  }
  if (matching.length !== 1) {
    return failure(
      "output-ambiguous",
      `Declared singular output ${declaration.id} produced ${matching.length} ${declaration.mediaKind} artifacts; refusing to guess.`,
      matching.length,
    );
  }
  const output = matching[0];
  if (output.type !== "output" || badRef(output)) {
    return failure(
      "output-invalid",
      `Declared output ${declaration.id} is not a traversal-safe durable output reference.`,
      1,
    );
  }
  return {
    status: "resolved",
    ok: true,
    message: `Resolved declared output ${declaration.id}.`,
    observedCount: 1,
    output,
  };
}
