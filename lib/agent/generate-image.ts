import { randomUUID } from "node:crypto";
import { previewStillDirection, acceptStillDirection, StillDirectionError } from "@/lib/projects/artist-still-direction-server";
import { stillDirectionExpected } from "@/lib/projects/artist-still-direction-authority";
import { gpuBusy } from "@/lib/projects/gpu-busy";
import { ASPECTS, isOfferedAspect } from "@/lib/projects/presets";
import type { AspectId } from "@/lib/projects/types";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { ProjectKeyframeWorkflowPackageAdmissionError } from "@/lib/projects/project-keyframe-workflow-package-server";
import { addShot, createProject, getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import type { AgentCaller } from "./auth";
import { studioModeRequired, readComputeMode } from "./compute-mode";
import { AgentError, type AgentErrorCode } from "./errors";

const ACCEPTED_KEYS = new Set(["prompt", "seed", "aspect"]);
const FORBIDDEN_KEYS = [
  "graph",
  "workflow",
  "output_path",
  "outputPath",
  "packageId",
  "unet",
  "checkpoint",
  "comfy",
];

export interface AgentGenerateImageInput {
  readonly prompt: string;
  readonly seed?: number;
  readonly aspect?: AspectId;
}

export interface AgentGenerateImageResult {
  readonly jobId: string;
  readonly runId: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly caller: AgentCaller;
  readonly status: "admitted";
}

export interface AgentGenerateImageDependencies {
  readonly gpuBusy: () => string | null;
  readonly computeMode: typeof readComputeMode;
  readonly profileId: () => ReturnType<typeof currentRuntimePolicy>["id"];
  readonly generationQualified: () => boolean;
  readonly createProject: typeof createProject;
  readonly addShot: typeof addShot;
  readonly updateShot: typeof updateShot;
  readonly getProject: typeof getProjectReadOnly;
  readonly preview: typeof previewStillDirection;
  readonly accept: typeof acceptStillDirection;
  readonly admit: typeof admitProjectKeyframeArtistWorkflowPackage;
}

const live: AgentGenerateImageDependencies = {
  gpuBusy,
  computeMode: readComputeMode,
  profileId: () => currentRuntimePolicy().id,
  generationQualified: () => currentRuntimePolicy().generationQualified,
  createProject,
  addShot,
  updateShot,
  getProject: getProjectReadOnly,
  preview: previewStillDirection,
  accept: acceptStillDirection,
  admit: admitProjectKeyframeArtistWorkflowPackage,
};

function admissionCode(code: ProjectKeyframeWorkflowPackageAdmissionError["code"]): AgentErrorCode {
  switch (code) {
    case "active-run":
      return "ACTIVE_RUN";
    case "package-unavailable":
      return "PACKAGE_UNAVAILABLE";
    case "admission-held":
      return "ADMISSION_HELD";
    case "source-conflict":
      return "SOURCE_CONFLICT";
    case "not-found":
      return "NOT_FOUND";
    case "internal":
      return "UNAVAILABLE";
  }
}

export function parseAgentGenerateImageBody(value: unknown): AgentGenerateImageInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AgentError("INVALID_REQUEST", "Request must be a JSON object.");
  }
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_KEYS.includes(key)) {
      throw new AgentError(
        "INVALID_REQUEST",
        "Agents express intent only. Graphs, checkpoints, and output paths are refused.",
      );
    }
    if (!ACCEPTED_KEYS.has(key)) {
      throw new AgentError("INVALID_REQUEST", `Unexpected field: ${key}.`);
    }
  }
  const promptError = validatePromptText(body.prompt, "executable");
  if (promptError) throw new AgentError("INVALID_REQUEST", promptError);
  const prompt = body.prompt as string;
  if (!prompt.trim()) {
    throw new AgentError("INVALID_REQUEST", "Prompt is required.");
  }
  let seed: number | undefined;
  if (body.seed !== undefined) {
    if (typeof body.seed !== "number" || !Number.isInteger(body.seed) || body.seed < 0 || body.seed > 2_147_483_647) {
      throw new AgentError("INVALID_REQUEST", "seed must be an integer between 0 and 2147483647.");
    }
    seed = body.seed;
  }
  let aspect: AspectId | undefined;
  if (body.aspect !== undefined) {
    if (!isOfferedAspect(body.aspect)) {
      throw new AgentError("INVALID_REQUEST", "aspect must be an offered canvas (16:9).");
    }
    aspect = body.aspect;
  }
  return { prompt, ...(seed !== undefined ? { seed } : {}), ...(aspect ? { aspect } : {}) };
}

export async function generateAgentImage(
  input: AgentGenerateImageInput,
  caller: AgentCaller,
  overrides: Partial<AgentGenerateImageDependencies> = {},
): Promise<AgentGenerateImageResult> {
  const deps = { ...live, ...overrides };
  if (studioModeRequired(deps.profileId(), deps.computeMode())) {
    throw new AgentError(
      "STUDIO_MODE_REQUIRED",
      "This Spark is in CODING mode. A human must switch to STUDIO before local generation.",
    );
  }
  if (!deps.generationQualified()) {
    throw new AgentError(
      "UNAVAILABLE",
      "This host's generation path is not qualified.",
    );
  }
  if (deps.gpuBusy()) {
    throw new AgentError("BUSY", "A heavy GPU job is already running. Try again when it finishes.", {
      retryable: true,
      retryAfterMs: 8_000,
    });
  }
  const aspect = input.aspect ?? "16:9";
  const dims = ASPECTS[aspect];
  const project = await deps.createProject({
    name: `agent-${caller}-image-${randomUUID().slice(0, 8)}`,
    kind: "visual",
    castPolicy: "none",
    aspect,
  });
  const shot = await deps.addShot(project.id, {
    label: "Agent still",
    prompt: input.prompt,
    width: dims.width,
    height: dims.height,
  });
  if (!shot) throw new AgentError("UNAVAILABLE", "The agent still could not be created.");
  if (input.seed !== undefined) {
    await deps.updateShot(project.id, shot.id, { seed: input.seed });
  }
  const current = await deps.getProject(project.id);
  const liveShot = current?.shots.find((s) => s.id === shot.id);
  if (!current || !liveShot) throw new AgentError("UNAVAILABLE", "The agent still could not be reloaded.");
  const expected = stillDirectionExpected(current, liveShot);
  const draft = {
    version: 1 as const,
    composition: { source: "words" as const, text: input.prompt },
    identities: [] as const,
    subjectText: "",
    treatment: { mode: "custom" as const, text: "" },
    exactInstruction: input.prompt,
  };
  try {
    const previewed = await deps.preview(project.id, shot.id, { expected, draft });
    await deps.accept(project.id, shot.id, {
      expected,
      draft,
      previewSha256: previewed.preview.previewSha256,
    });
    const admitted = await deps.admit({
      projectId: project.id,
      shotId: shot.id,
    });
    if (!admitted.runId) {
      throw new AgentError("UNAVAILABLE", "Admission did not produce a run.");
    }
    return {
      jobId: admitted.runId,
      runId: admitted.runId,
      projectId: project.id,
      shotId: shot.id,
      caller,
      status: "admitted",
    };
  } catch (error) {
    if (error instanceof AgentError) throw error;
    if (error instanceof StillDirectionError) {
      throw new AgentError(
        error.status === 404 ? "NOT_FOUND" : error.status === 400 ? "INVALID_REQUEST" : "SOURCE_CONFLICT",
        error.message,
        { status: error.status },
      );
    }
    if (error instanceof ProjectKeyframeWorkflowPackageAdmissionError) {
      const code = admissionCode(error.code);
      throw new AgentError(code, error.message, {
        status: error.status,
        retryable: code === "ACTIVE_RUN" || code === "ADMISSION_HELD",
      });
    }
    throw new AgentError("UNAVAILABLE", "The still could not be admitted.");
  }
}
