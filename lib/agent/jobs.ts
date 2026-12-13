import { cancelPrompt, fetchView } from "@/lib/comfy/client";
import { getJob, requestStopJob } from "@/lib/projects/gpu-job-store";
import { hasTraversal } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptJsonObject } from "@/lib/receipts/types";
import { AgentError } from "./errors";

export type AgentJobPhase = "queued" | "running" | "succeeded" | "failed" | "stopped" | "unknown";

const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function phaseOf(status: string): AgentJobPhase {
  if (status === "admitting" || status === "queued") return "queued";
  if (status === "claimed" || status === "running") return "running";
  if (status === "succeeded") return "succeeded";
  if (status === "failed") return "failed";
  if (status === "stopped") return "stopped";
  return "unknown";
}

export interface AgentArtifact {
  readonly runId: string;
  readonly sha256: string | null;
  readonly mediaKind: "image" | "video" | "unknown";
  readonly byteLength: number | null;
  readonly url: string;
}

export interface AgentJobStatus {
  readonly jobId: string;
  readonly runId: string;
  readonly phase: AgentJobPhase;
  readonly error: string | null;
  readonly artifact: AgentArtifact | null;
}

export function assertSafeJobId(jobId: string): string {
  if (!jobId || !JOB_ID.test(jobId)) {
    throw new AgentError("INVALID_REQUEST", "Invalid job id.");
  }
  return jobId;
}

function locatorRef(locator: GenerationReceiptJsonObject | null | undefined): ComfyRef | null {
  if (!locator) return null;
  const filename = locator.filename;
  const subfolder = locator.subfolder;
  const type = locator.type;
  if (typeof filename !== "string" || filename.trim().length === 0) return null;
  if (typeof subfolder !== "string") return null;
  if (type !== "output" && type !== "input") return null;
  if (hasTraversal(filename) || hasTraversal(subfolder)) return null;
  return { filename, subfolder, type };
}

function receiptOutput(runId: string): AgentArtifact | null {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status === "unavailable") return null;
  const output = receipt.artifacts.outputs.find((binding) => binding.state === "present" && binding.identity);
  if (!output?.identity) return null;
  const mediaKind =
    output.identity.mediaKind === "video"
      ? "video"
      : output.identity.mediaKind === "image"
        ? "image"
        : "unknown";
  return {
    runId,
    sha256: output.identity.sha256,
    mediaKind,
    byteLength: output.identity.byteLength,
    url: `/api/agent/jobs/${encodeURIComponent(runId)}/artifact`,
  };
}

export function agentJobStatus(jobId: string): AgentJobStatus {
  const id = assertSafeJobId(jobId);
  const job = getJob(id);
  if (!job) throw new AgentError("NOT_FOUND", "Job not found.");
  const phase = phaseOf(job.status);
  const artifact = phase === "succeeded" ? receiptOutput(job.id) : null;
  return {
    jobId: job.id,
    runId: job.id,
    phase,
    error: job.lastError,
    artifact,
  };
}

export function cancelAgentJob(jobId: string): { jobId: string; stopRequested: boolean } {
  const id = assertSafeJobId(jobId);
  const job = getJob(id);
  if (!job) throw new AgentError("NOT_FOUND", "Job not found.");
  if (!ACTIVE.has(job.status)) {
    return { jobId: job.id, stopRequested: false };
  }
  requestStopJob(job.id);
  if (job.promptId) {
    void cancelPrompt(job.promptId).catch(() => undefined);
  }
  return { jobId: job.id, stopRequested: true };
}

export async function agentJobArtifact(
  jobId: string,
  request: Request,
): Promise<Response> {
  const status = agentJobStatus(jobId);
  if (status.phase === "queued" || status.phase === "running") {
    throw new AgentError("BUSY", "The artifact is not ready yet.", {
      retryable: true,
      retryAfterMs: 8_000,
    });
  }
  if (status.phase !== "succeeded") {
    throw new AgentError("NOT_FOUND", "No generated artifact is available for this job.");
  }
  const receipt = readGenerationReceipt(status.runId);
  if (receipt.status === "unavailable") {
    throw new AgentError("NOT_FOUND", "No generated artifact is available for this job.");
  }
  const output = receipt.artifacts.outputs.find((binding) => binding.state === "present" && binding.identity);
  const ref = locatorRef(output?.identity?.locator ?? null);
  if (!ref) {
    throw new AgentError("NOT_FOUND", "No generated artifact is available for this job.");
  }
  const range = request.headers.get("range");
  const upstream = await fetchView(ref, { range });
  if (!upstream.ok || !upstream.body) {
    throw new AgentError("UNAVAILABLE", "The generated artifact could not be retrieved.");
  }
  const headers = new Headers();
  headers.set("Content-Type", upstream.headers.get("Content-Type") ?? "application/octet-stream");
  for (const name of ["Content-Length", "Content-Range", "ETag", "Last-Modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Accept-Ranges", upstream.headers.get("Accept-Ranges") ?? "bytes");
  headers.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers });
}
