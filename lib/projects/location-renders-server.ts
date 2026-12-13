import "server-only";
import { getJob, settledWorkflowPackageJobsForResource, type JobRecord } from "@/lib/projects/gpu-job-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  getLocation,
  locationEstablishingSourceSha256,
  locationEstablishingSourceSnapshot,
  chooseLocationRender,
} from "@/lib/projects/location-store";
import { projectLocationEstablishingWorkflowPackagePayload } from "@/lib/projects/location-workflow-package-contract";
import type { ComfyRef, Location } from "@/lib/projects/types";

/**
 * EVERY RENDER A LOCATION HAS HAD (2026-09-29).
 *
 * A Location holds one image and a re-render replaces it, while the earlier
 * pictures stay on disk under names nothing recorded. The ledger already has
 * all of them: each settled Run wrote the output it produced, with the digest
 * the worker checked before adopting it. So the gallery is a read of rows that
 * were always there (the storyboard panel's history route did this first), and
 * nothing is copied or stored.
 */
export interface LocationRenderEntry {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly prompt: string | null;
  readonly seed: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly settledAt: string;
  /** This render is the location's image now. */
  readonly current: boolean;
  /** Drawn from the record's CURRENT words, so it can be made the image again. */
  readonly sameWords: boolean;
}

interface SettledOutput {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

function settledOutput(job: JobRecord): SettledOutput | null {
  const output = (job.result as { workflowPackageOutput?: Record<string, unknown> } | undefined)?.workflowPackageOutput;
  const ref = output?.ref as Record<string, unknown> | undefined;
  if (!ref || typeof ref.filename !== "string" || typeof output?.sha256 !== "string" || typeof output.byteLength !== "number") return null;
  return {
    ref: { filename: ref.filename, subfolder: typeof ref.subfolder === "string" ? ref.subfolder : "", type: ref.type === "input" ? "input" : "output" },
    sha256: output.sha256,
    byteLength: output.byteLength,
  };
}

function binding(bindings: readonly { slotId: string; value: unknown }[], slotId: string): unknown {
  return bindings.find((entry) => entry.slotId === slotId)?.value;
}

/** The Run's payload, read as historical evidence; a payload that no longer parses is left out of the gallery. */
function runSource(job: JobRecord): { sourceSha256: string; bindings: readonly { slotId: string; value: unknown }[] } | null {
  try {
    const payload = projectLocationEstablishingWorkflowPackagePayload(job.payload);
    return { sourceSha256: payload.resource.sourceSha256, bindings: payload.bindings };
  } catch {
    return null;
  }
}

function currentSourceSha256(location: Location): string {
  return locationEstablishingSourceSha256(locationEstablishingSourceSnapshot(location));
}

/** Every succeeded establishing Run of this location that produced a picture, newest first. Read-only. */
export async function listLocationRenders(locationId: string): Promise<{ location: Location; entries: LocationRenderEntry[] } | null> {
  const location = await getLocation(locationId);
  if (!location) return null;
  const words = currentSourceSha256(location);
  const entries: LocationRenderEntry[] = [];
  for (const job of settledWorkflowPackageJobsForResource("location", locationId)) {
    if (job.status !== "succeeded" || job.resourceId !== locationId) continue;
    const output = settledOutput(job);
    const source = runSource(job);
    if (!output || !source) continue;
    const prompt = binding(source.bindings, "prompt");
    const seed = binding(source.bindings, "seed");
    const width = binding(source.bindings, "width");
    const height = binding(source.bindings, "height");
    entries.push({
      runId: job.id,
      ref: output.ref,
      prompt: typeof prompt === "string" ? prompt : null,
      seed: typeof seed === "number" ? seed : null,
      width: typeof width === "number" ? width : null,
      height: typeof height === "number" ? height : null,
      settledAt: job.finishedAt ?? job.updatedAt,
      current: location.imageRunId === job.id,
      sameWords: source.sourceSha256 === words,
    });
  }
  return { location, entries };
}

export class LocationRenderUseError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LocationRenderUseError";
    this.status = status;
  }
}

/**
 * Make one earlier render this location's image. Refused unless the Run is
 * this location's own succeeded establishing Run, its output bytes still match
 * the digest the worker recorded, nothing is rendering, and it was drawn from
 * the record's current words.
 */
export async function chooseLocationRenderById(locationId: string, runId: string): Promise<Location> {
  const job = getJob(runId);
  if (!job || job.kind !== "workflow-package" || job.resourceType !== "location" || job.resourceId !== locationId) {
    throw new LocationRenderUseError("That render is not one of this location's.", 404);
  }
  if (job.status !== "succeeded") throw new LocationRenderUseError("That Run did not finish, so it has no picture to use.", 409);
  const output = settledOutput(job);
  const source = runSource(job);
  if (!output || !source) throw new LocationRenderUseError("That Run recorded no readable picture.", 409);
  let identity: { sha256: string; byteLength: number };
  try {
    identity = await identifyLocalArtifact(output.ref);
  } catch {
    throw new LocationRenderUseError("That render's picture is no longer on disk.", 409);
  }
  if (identity.sha256 !== output.sha256 || identity.byteLength !== output.byteLength) {
    throw new LocationRenderUseError("That render's picture changed on disk since its Run recorded it, so it is not used.", 409);
  }
  const result = await chooseLocationRender(locationId, runId, source.sourceSha256, output.ref);
  switch (result.outcome) {
    case "used":
    case "already-current":
      return result.location!;
    case "missing":
      throw new LocationRenderUseError("Location not found.", 404);
    case "busy":
      throw new LocationRenderUseError("A render is running for this location; wait for it to finish.", 409);
    case "diverged":
      throw new LocationRenderUseError("That render was drawn from earlier words. Put the words back, or render again from these.", 409);
  }
}
