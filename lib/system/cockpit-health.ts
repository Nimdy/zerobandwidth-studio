import { checkHealth } from "@/lib/comfy/client";
import { servedBuildIdentity, type ServedBuildIdentity } from "@/lib/system/build-identity";
import {
  currentRuntimePolicy,
  currentRuntimePolicySource,
  hostLabelForProfileId,
  type RuntimePolicy,
} from "@/lib/system/hardware/profiles";

export interface ComfyReachability {
  readonly online: boolean;
  readonly url: string;
  readonly detail?: string;
}

export interface HostHealth extends ComfyReachability {
  readonly profileId: RuntimePolicy["id"];
  readonly hostLabel: string;
  readonly generationQualified: boolean;
  readonly policySource: "env" | "facts" | "fallback";
}

export interface CockpitHealth extends HostHealth {
  /**
   * The build this Next process serves: `{ buildId, slot, servedRevision }` (lib/system/build-identity.ts). The deploy
   * activator compares it with the build it installed, or after a rollback the build it restored.
   */
  readonly build: ServedBuildIdentity;
}

export function attachHostIdentity(
  health: ComfyReachability,
  policy: RuntimePolicy = currentRuntimePolicy(),
  policySource: "env" | "facts" | "fallback" = currentRuntimePolicySource(),
): HostHealth {
  return {
    ...health,
    profileId: policy.id,
    hostLabel: hostLabelForProfileId(policy.id),
    generationQualified: policy.generationQualified,
    policySource,
  };
}

export async function cockpitHealth(): Promise<CockpitHealth> {
  const [comfy, build] = await Promise.all([checkHealth(), servedBuildIdentity()]);
  return { ...attachHostIdentity(comfy), build };
}
