import "server-only";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { getProject } from "./store";
import {
  inspectStillIdentityLegibility,
  type StillIdentityLegibility,
} from "./still-identity-legibility";

/**
 * Read one Shot's current still and report whether its face can carry the
 * character into a clip. See `still-identity-legibility.ts` for why this is an
 * advisory and can never refuse anything.
 *
 * `legibility: null` is an honest "could not measure" — a missing still, or a
 * probe that was cold or absent — and is deliberately NOT an error, so a panel
 * can stay quiet rather than showing a scary empty state over an advisory.
 */
export interface StillIdentityLegibilityProjection {
  readonly shotId: string;
  /** The still this reading belongs to; a later still invalidates it. */
  readonly keyframeFilename: string | null;
  readonly castCount: number;
  /** Which rig's measured evidence this reading used; null when it has none. */
  readonly hardwareProfileId: string | null;
  readonly legibility: StillIdentityLegibility | null;
}

export class StillIdentityLegibilityError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "StillIdentityLegibilityError";
    this.status = status;
  }
}

export async function projectStillIdentityLegibility(
  projectId: string,
  shotId: string,
): Promise<StillIdentityLegibilityProjection> {
  const project = await getProject(projectId);
  if (!project) throw new StillIdentityLegibilityError("That project is not in the library.", 404);
  const shot = project.shots.find((entry) => entry.id === shotId);
  if (!shot) throw new StillIdentityLegibilityError("That shot is not in this project.", 404);

  const castCount = shot.castMemberIds?.length ?? 0;
  /*
   * The rig is read HERE rather than baked in, because the face size a render
   * needs was measured differently on each: the 5090 held identity at a 101px
   * face and the Spark lost it at 98px. A reading carries its rig so nothing
   * downstream can apply one rig's numbers to the other's pictures.
   */
  const hardwareProfileId = currentRuntimePolicy().id;
  if (!shot.keyframe) {
    return { shotId, keyframeFilename: null, castCount, hardwareProfileId, legibility: null };
  }
  return {
    shotId,
    keyframeFilename: shot.keyframe.filename,
    castCount,
    hardwareProfileId,
    legibility: await inspectStillIdentityLegibility(shot.keyframe, castCount, hardwareProfileId),
  };
}
