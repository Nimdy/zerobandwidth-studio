import "server-only";
import { getJob, settledWorkflowPackageJobsForResource, type JobRecord } from "@/lib/projects/gpu-job-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { chooseItemRender, getItem, itemRenderSourceSha256, itemRenderSourceSnapshot } from "@/lib/projects/item-store";
import { projectItemWorkflowPackagePayload } from "@/lib/projects/item-workflow-package-contract";
import type { ComfyRef, DesignAsset } from "@/lib/projects/types";

/**
 * EVERY RENDER AN ITEM HAS HAD (2026-09-29, the item studio; the owner: "items
 * should also have multiple renders"). The location studio's gallery, for
 * items: a read of the item's settled ledger Runs, each with the output and the
 * digest the worker checked before adopting it. Nothing is copied or stored.
 */
export interface ItemRenderEntry {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly prompt: string | null;
  readonly seed: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly settledAt: string;
  /** This render is the item's image now. */
  readonly current: boolean;
  /** Drawn from the item's CURRENT type, name and description, so it can be made the image again. */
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

/** The Run's payload, read as historical evidence; one that no longer parses is left out of the gallery. */
function runSource(job: JobRecord): { sourceSha256: string; bindings: readonly { slotId: string; value: unknown }[] } | null {
  try {
    const payload = projectItemWorkflowPackagePayload(job.payload);
    return { sourceSha256: payload.resource.sourceSha256, bindings: payload.bindings };
  } catch {
    return null;
  }
}

/** Every succeeded reference Run of this item that produced a picture, newest first. Read-only. */
export async function listItemRenders(itemId: string): Promise<{ item: DesignAsset; entries: ItemRenderEntry[] } | null> {
  const item = await getItem(itemId);
  if (!item) return null;
  const words = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  const entries: ItemRenderEntry[] = [];
  for (const job of settledWorkflowPackageJobsForResource("item", itemId)) {
    if (job.status !== "succeeded" || job.resourceId !== itemId) continue;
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
      current: item.imageRunId === job.id,
      sameWords: source.sourceSha256 === words,
    });
  }
  return { item, entries };
}

export class ItemRenderUseError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ItemRenderUseError";
    this.status = status;
  }
}

/**
 * Make one earlier render this item's image. Refused unless the Run is this
 * item's own succeeded reference Run, its output bytes still match the digest
 * the worker recorded, nothing is rendering, and it was drawn from the item's
 * current words.
 */
export async function chooseItemRenderById(itemId: string, runId: string): Promise<DesignAsset> {
  const job = getJob(runId);
  if (!job || job.kind !== "workflow-package" || job.resourceType !== "item" || job.resourceId !== itemId) {
    throw new ItemRenderUseError("That render is not one of this item's.", 404);
  }
  if (job.status !== "succeeded") throw new ItemRenderUseError("That Run did not finish, so it has no picture to use.", 409);
  const output = settledOutput(job);
  const source = runSource(job);
  if (!output || !source) throw new ItemRenderUseError("That Run recorded no readable picture.", 409);
  let identity: { sha256: string; byteLength: number };
  try {
    identity = await identifyLocalArtifact(output.ref);
  } catch {
    throw new ItemRenderUseError("That render's picture is no longer on disk.", 409);
  }
  if (identity.sha256 !== output.sha256 || identity.byteLength !== output.byteLength) {
    throw new ItemRenderUseError("That render's picture changed on disk since its Run recorded it, so it is not used.", 409);
  }
  const result = await chooseItemRender(itemId, runId, source.sourceSha256, output.ref);
  switch (result.outcome) {
    case "used":
    case "already-current":
      return result.item!;
    case "missing":
      throw new ItemRenderUseError("Item not found.", 404);
    case "busy":
      throw new ItemRenderUseError("A render is running for this item; wait for it to finish.", 409);
    case "diverged":
      throw new ItemRenderUseError("That render was drawn from earlier words. Put the words back, or render again from these.", 409);
  }
}
