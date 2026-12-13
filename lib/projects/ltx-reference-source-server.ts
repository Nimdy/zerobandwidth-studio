import "server-only";

import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import { INPUT_DIR, promoteToInput, removeInputFile } from "@/lib/comfy/comfy-io";
import { ltxMsrReferenceInputStem } from "@/lib/comfy/ltx-reference-lane";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  keyframeFitIsQuantisationOnly,
  keyframeFitPlan,
} from "@/lib/comfy/keyframe-fit";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { msrCastReferences } from "@/lib/projects/ingredients-plan";
import { verifiedCharacterSourceArtifact } from "@/lib/projects/character-source-server";
import { ltxMsrFrozenRef, parseLtxMsrInputs, type LtxMsrInputsV1, type LtxMsrSubjectInput } from "@/lib/projects/ltx-msr-input-contract";
import {
  ltxReferenceSourceIdentityMatches,
  type LtxReferenceJobSnapshot,
  type LtxReferenceSourceIdentity,
} from "@/lib/projects/ltx-reference-snapshot";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";

/** Admission-only: create two exclusive Run copies from the exact bytes identified. */
export async function freezeLtxMsrInputs(runId: string, project: Project, shot: Shot): Promise<LtxMsrInputsV1> {
  const references = msrCastReferences(project, shot);
  if (references.length !== 2) {
    throw new Error(`MSR requires two cast members with Source Artifacts; this Shot resolves ${references.length}.`);
  }
  const created: ComfyRef[] = [];
  const subjects: LtxMsrSubjectInput[] = [];
  try {
    await fs.mkdir(INPUT_DIR, { recursive: true });
    for (const [index, entry] of references.entries()) {
      const slot = index === 0 ? "msrReference1" : "msrReference2";
      const frozen = ltxMsrFrozenRef(runId, slot, entry.ref);
      const selectedSource = entry.descriptor?.sourceArtifact;
      const authority = entry.motionReference
        ? null
        : selectedSource
          ? await verifiedCharacterSourceArtifact(selectedSource)
          : null;
      // A frozen motion reference owns its bytes by its own recorded digest; a
      // recorded Source selection owns its; a fresh hash may establish
      // authority only for historical image-only descriptors.
      const expected = entry.motionReference
        ? { sha256: entry.motionReference.sha256, byteLength: entry.motionReference.byteLength }
        : authority
          ? { sha256: authority.artifactSha256, byteLength: authority.byteLength }
          : await identifyLocalArtifact(entry.ref);
      const { bytes, sha256, byteLength } = await readExactLocalArtifactBytes(entry.ref, expected);
      // Open exclusively so failure cleanup can own only this attempt's files.
      // In particular, a retry/collision must never remove an older Run input.
      const handle = await fs.open(path.join(INPUT_DIR, frozen.filename), "wx");
      created.push(frozen);
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      subjects.push({ slot, characterId: entry.characterId, source: { ...entry.ref }, frozen,
        identity: { sha256, byteLength } });
    }
    const result = parseLtxMsrInputs({ version: 1, subjects }, runId);
    if (!result) throw new Error("The MSR subject inputs do not satisfy their versioned Run contract.");
    return result;
  } catch (error) {
    for (const ref of created) await removeInputFile(ref);
    throw error;
  }
}

/**
 * The start frame does not share the render's shape.
 *
 * Separate from the integrity error because it is not corruption: the bytes are
 * exactly what was adopted. The image is simply the wrong shape for this shot,
 * and the lane refuses rather than letting the ComfyUI node crop the subject's
 * head off where nobody can see it happen.
 */
export class LtxReferenceStartFrameShapeError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = "LtxReferenceStartFrameShapeError";
  }
}

/**
 * Accept one start-frame shape: the shot's own.
 *
 * A keyframe rendered by the sovereign package is `shot.width x shot.height` by
 * construction, so this passes for every keyframe the app produces and fails for
 * the images that were silently destroying identity — character-library panels
 * (portrait) adopted onto landscape shots.
 *
 * The tolerance is the /32 quantisation residual and nothing more. That residual
 * is unavoidable (`clip-dims.ts` documents why the grid cannot express exact
 * 16:9 near the VRAM budget) and costs at most 5.2%, versus the 57.3% an
 * off-aspect panel loses.
 */
export async function assertLtxReferenceStartFrameShape(
  project: { ltxRenderBudgetId?: string | null },
  shot: {
    label: string;
    width: number;
    height: number;
    ltxRenderBudgetId?: string | null;
  },
  ref: ComfyRef,
): Promise<void> {
  const latent = ltxClipDims(
    shot.width,
    shot.height,
    resolveLtxTargetPixels({
      pinnedBudgetId: shot.ltxRenderBudgetId,
      projectBudgetId: project.ltxRenderBudgetId,
    } as Parameters<typeof resolveLtxTargetPixels>[0]),
  );

  // Deliberately NOT a refusal when the image cannot be measured.
  //
  // This guard exists for the SILENT failure — a perfectly valid image of the
  // wrong shape, which ComfyUI crops without complaint. An undecodable or
  // missing start frame is already a loud failure at `LoadImage`, and the frozen
  // artifact identity check covers the bytes. Refusing here as well would invent
  // a second failure mode for a condition already handled, and would turn every
  // caller that has not yet materialised real pixels into an admission error.
  //
  // So: judge shape when shape is knowable, and stay silent otherwise. That
  // keeps this check purely additive — it can only ever refuse a render that
  // would have produced a mis-framed clip.
  let width: number | undefined;
  let height: number | undefined;
  try {
    ({ width, height } = await sharp(refToPath(ref), {
      failOn: "error",
      limitInputPixels: 80_000_000,
    }).metadata());
  } catch {
    return;
  }
  if (!width || !height) return;

  const plan = keyframeFitPlan({
    sourceWidth: width,
    sourceHeight: height,
    latentWidth: latent.width,
    latentHeight: latent.height,
  });
  if (keyframeFitIsQuantisationOnly(plan)) return;

  const lost = (plan.discardedFraction * 100).toFixed(1);
  const edges = plan.axis === "vertical" ? "top and bottom" : "left and right";
  throw new LtxReferenceStartFrameShapeError(
    `The start frame for “${shot.label}” is ${width}×${height}, but this shot renders `
    + `${latent.width}×${latent.height}. LTX crops the start frame to the render's shape from `
    + `its centre, so ${lost}% would be cut off its ${edges}. On a portrait reference that `
    + "removes the face, and the clip becomes a different person. No render was queued. "
    + `Use a start frame at this shot's proportions (${shot.width}×${shot.height}), or set the `
    + "shot's canvas to match the reference you want to use.",
  );
}

export class LtxReferenceArtifactIntegrityError extends Error {
  readonly expected: LtxReferenceSourceIdentity;
  readonly observed: LtxReferenceSourceIdentity | null;
  readonly ref: ComfyRef;

  constructor(input: {
    message: string;
    expected: LtxReferenceSourceIdentity;
    observed: LtxReferenceSourceIdentity | null;
    ref: ComfyRef;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "LtxReferenceArtifactIntegrityError";
    this.expected = { ...input.expected };
    this.observed = input.observed ? { ...input.observed } : null;
    this.ref = { ...input.ref };
  }
}

/**
 * Rehash one source or promoted artifact and compare it with the exact bytes
 * identified when the Run was admitted. The local identity helper checks the
 * file before and after streaming, so an in-place write cannot pass as stable.
 */
export async function assertLtxReferenceArtifactIdentity(
  snapshot: LtxReferenceJobSnapshot,
  ref: ComfyRef,
  label: string,
): Promise<LtxReferenceSourceIdentity> {
  let observed: LtxReferenceSourceIdentity;
  try {
    observed = await identifyLocalArtifact(ref);
  } catch (error) {
    throw new LtxReferenceArtifactIntegrityError({
      message: `${label} could not be read and verified against its enqueue-time identity. Queue a fresh Run.`,
      expected: snapshot.sourceKeyframeIdentity,
      observed: null,
      ref,
      cause: error,
    });
  }
  if (!ltxReferenceSourceIdentityMatches(snapshot, observed)) {
    throw new LtxReferenceArtifactIntegrityError({
      message: `${label} bytes differ from the enqueue-time keyframe identity. Queue a fresh Run.`,
      expected: snapshot.sourceKeyframeIdentity,
      observed,
      ref,
    });
  }
  await assertLtxMsrInputIdentities(snapshot);
  return observed;
}

/** Reused at admission recovery, preparation, pre-submit and settlement. */
export async function assertLtxMsrInputIdentities(snapshot: LtxReferenceJobSnapshot): Promise<void> {
  for (const subject of snapshot.msrInputs?.subjects ?? []) {
    let observed: LtxReferenceSourceIdentity | null = null;
    let cause: unknown;
    try {
      observed = await identifyLocalArtifact(subject.frozen);
    } catch (error) {
      cause = error;
    }
    if (!observed || observed.sha256 !== subject.identity.sha256
      || observed.byteLength !== subject.identity.byteLength) {
      throw new LtxReferenceArtifactIntegrityError({
        message: `The frozen MSR subject ${subject.slot} cannot be verified against its enqueue-time identity. Queue a fresh Run.`,
        expected: subject.identity, observed, ref: subject.frozen, cause,
      });
    }
  }
}

/** New Runs consume only frozen bytes. Legacy Runs retain their recorded staging policy. */
export async function prepareLtxMsrReferenceNames(
  snapshot: LtxReferenceJobSnapshot, project: Project, shot: Shot,
): Promise<string[]> {
  if (snapshot.msrInputs) {
    await assertLtxMsrInputIdentities(snapshot);
    return snapshot.msrInputs.subjects.map(subject => subject.frozen.filename);
  }
  const references = msrCastReferences(project, shot);
  if (references.length < 2) throw new Error("MSR requires two cast members with Source Artifacts.");
  const names: string[] = [];
  for (const [index, entry] of references.slice(0, 2).entries()) {
    const staged = await promoteToInput(entry.ref, ltxMsrReferenceInputStem(snapshot.outputPrefix, index + 1));
    const expected = snapshot.msrReferenceNames?.[index];
    if (expected && expected !== staged) {
      throw new Error("The legacy MSR subject reference staged under a different name than its admission. Queue a fresh Run.");
    }
    names.push(staged);
  }
  return names;
}
