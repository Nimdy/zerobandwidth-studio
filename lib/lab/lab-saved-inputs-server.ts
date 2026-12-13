import "server-only";

import type { ComfyRef } from "@/lib/projects/types";
import { locateLabInput } from "@/lib/lab/lab-inputs-server";
import { listLabInputOrigins, type LabInputOrigin } from "@/lib/lab/lab-input-origins-store";

/**
 * THE INPUTS THE LAB MADE ITSELF, as the picture wells list them
 * (`GET /api/lab/inputs`): each saved frame or copied character picture with
 * the origin recorded when it was made, and whether its file is still in the
 * store. A read of the origins table and of file names; no bytes are hashed
 * here, because choosing one hands only its digest on, and every use of the
 * bytes (an admission, a send) re-hashes them.
 */

export interface LabSavedInput {
  readonly input: {
    readonly sha256: string;
    readonly ref: ComfyRef;
    readonly width: number | null;
    readonly height: number | null;
    readonly byteLength: number | null;
  };
  readonly origin: LabInputOrigin;
  readonly createdAt: string;
  /** False when the store no longer holds the picture (it was removed by hand); such a row cannot be used. */
  readonly onDisk: boolean;
}

export async function listLabSavedInputs(kind: LabInputOrigin["kind"], limit = 40): Promise<readonly LabSavedInput[]> {
  const rows = listLabInputOrigins(kind, limit);
  const listed: LabSavedInput[] = [];
  for (const row of rows) {
    const located = await locateLabInput(row.sha256);
    listed.push(Object.freeze({
      input: Object.freeze({
        sha256: row.sha256,
        ref: located?.ref ?? { filename: `${row.sha256}.png`, subfolder: "lab/inputs", type: "output" },
        width: row.origin.kind === "take-frame" ? row.origin.width : null,
        height: row.origin.kind === "take-frame" ? row.origin.height : null,
        byteLength: located?.byteLength ?? null,
      }),
      origin: row.origin,
      createdAt: row.createdAt,
      onDisk: located !== null && located.mediaKind === "image",
    }));
  }
  return Object.freeze(listed);
}
