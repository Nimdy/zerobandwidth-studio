import { gpuBusy } from "@/lib/projects/gpu-busy";
import { LTX25_MAX_SECONDS, LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { LTX_RENDER_BUDGETS } from "@/lib/projects/ltx-render-budget";
import { interpretHardwareSnapshot } from "@/lib/system/hardware/facts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { collectHardwareSnapshot } from "@/lib/system/hardware/snapshot";
import { readComputeMode, studioModeRequired } from "./compute-mode";

export interface AgentCapabilities {
  readonly generation: {
    readonly image: boolean;
    readonly video: boolean;
    readonly imageToVideo: boolean;
    readonly available: boolean;
    readonly unavailableCode: string | null;
  };
  readonly analysis: {
    readonly image: boolean;
    readonly video: boolean;
  };
  readonly hardware: {
    readonly profileId: string;
    readonly generationQualified: boolean;
    readonly arch: string;
    readonly memoryModel: string;
    readonly gpuName: string | null;
  };
  readonly limits: {
    readonly video: {
      readonly maxSeconds: number;
      readonly measuredSafeSeconds: number;
      readonly geometries: readonly string[];
    };
  };
  readonly system: {
    readonly computeMode: string;
    readonly busy: boolean;
  };
}

export interface AgentCapabilitiesDependencies {
  readonly gpuBusy: () => string | null;
  readonly facts: () => ReturnType<typeof interpretHardwareSnapshot>;
  readonly policy: () => ReturnType<typeof currentRuntimePolicy>;
  readonly computeMode: () => ReturnType<typeof readComputeMode>;
}

const live: AgentCapabilitiesDependencies = {
  gpuBusy,
  facts: () => interpretHardwareSnapshot(collectHardwareSnapshot()),
  policy: () => currentRuntimePolicy(),
  computeMode: readComputeMode,
};

/** Side-effect free. Never includes tokens, env, paths, or service handles. */
export function agentCapabilities(
  overrides: Partial<AgentCapabilitiesDependencies> = {},
): AgentCapabilities {
  const deps = { ...live, ...overrides };
  const facts = deps.facts();
  const policy = deps.policy();
  const mode = deps.computeMode();
  const modeBlocked = studioModeRequired(policy.id, mode);
  const busy = Boolean(deps.gpuBusy());
  const unqualified = !policy.generationQualified;
  const available = !modeBlocked && !unqualified && !busy;
  const unavailableCode = modeBlocked
    ? "STUDIO_MODE_REQUIRED"
    : unqualified
      ? "UNAVAILABLE"
      : busy
        ? "BUSY"
        : null;
  return {
    generation: {
      image: true,
      video: false,
      imageToVideo: false,
      available,
      unavailableCode,
    },
    analysis: {
      image: false,
      video: false,
    },
    hardware: {
      profileId: policy.id,
      generationQualified: policy.generationQualified,
      arch: facts.arch,
      memoryModel: facts.memoryModel,
      gpuName: facts.gpus[0]?.name ?? null,
    },
    limits: {
      video: {
        maxSeconds: LTX25_MAX_SECONDS,
        measuredSafeSeconds: LTX25_MEASURED_SAFE_SECONDS,
        geometries: Object.values(LTX_RENDER_BUDGETS).map((b) => b.example),
      },
    },
    system: {
      computeMode: mode,
      busy,
    },
  };
}
