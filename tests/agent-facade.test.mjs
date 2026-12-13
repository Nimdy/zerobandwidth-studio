import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AgentError } from "@/lib/agent/errors";
import { assertAgentAuthorized, agentCallerFromRequest } from "@/lib/agent/auth";
import { agentCapabilities } from "@/lib/agent/capabilities";
import { parseAgentGenerateImageBody, generateAgentImage } from "@/lib/agent/generate-image";
import { assertSafeJobId } from "@/lib/agent/jobs";
import { ProjectKeyframeWorkflowPackageAdmissionError } from "@/lib/projects/project-keyframe-workflow-package-server";

const PROMPT = "A red cube on a black background.";

function request(headers = {}) {
  return new Request("http://127.0.0.1/api/agent/generate-image", { method: "POST", headers });
}

test("parseAgentGenerateImageBody accepts prompt, seed, and offered aspect only", () => {
  assert.deepEqual(parseAgentGenerateImageBody({ prompt: PROMPT, seed: 7, aspect: "16:9" }), {
    prompt: PROMPT,
    seed: 7,
    aspect: "16:9",
  });
});

test("parseAgentGenerateImageBody refuses graphs, output paths, and unknown fields before any GPU work", () => {
  for (const body of [
    { prompt: PROMPT, graph: { nodes: [] } },
    { prompt: PROMPT, workflow: "x" },
    { prompt: PROMPT, output_path: "/tmp/out.png" },
    { prompt: PROMPT, outputPath: "/etc/passwd" },
    { prompt: PROMPT, packageId: "ltx25-i2v-two-stage" },
    { prompt: PROMPT, unet: "x.safetensors" },
    { prompt: PROMPT, checkpoint: "x.safetensors" },
    { prompt: PROMPT, comfy: {} },
  ]) {
    assert.throws(
      () => parseAgentGenerateImageBody(body),
      (error) => error instanceof AgentError && error.code === "INVALID_REQUEST" && /intent only/i.test(error.message),
    );
  }
  assert.throws(
    () => parseAgentGenerateImageBody({ prompt: PROMPT, mode: "studio" }),
    (error) => error instanceof AgentError && error.code === "INVALID_REQUEST" && /Unexpected field: mode/.test(error.message),
  );
  assert.throws(() => parseAgentGenerateImageBody(null), AgentError);
  assert.throws(() => parseAgentGenerateImageBody([]), AgentError);
});

test("agent caller provenance is a closed set and is not authorization", () => {
  assert.equal(agentCallerFromRequest(request()), "dsh");
  assert.equal(agentCallerFromRequest(request({ "x-zb-caller": "ui" })), "ui");
  assert.equal(agentCallerFromRequest(request({ "x-zb-caller": "root" })), "dsh");
  assert.equal(agentCallerFromRequest(request({ "x-zb-caller": "systemd" })), "dsh");
  assert.doesNotThrow(() => assertAgentAuthorized(request()));
});

test("capabilities are side-effect free and do not leak secrets or service handles", () => {
  const snapshot = agentCapabilities({
    gpuBusy: () => null,
    facts: () => ({
      arch: "x86_64",
      topology: "wsl2",
      memoryModel: "discrete",
      gpus: [{ name: "NVIDIA GeForce RTX 5090" }],
    }),
    policy: () => ({
      id: "rtx5090",
      generationQualified: true,
    }),
    computeMode: () => "interactive",
  });
  assert.equal(snapshot.generation.image, true);
  assert.equal(snapshot.generation.video, false);
  assert.equal(snapshot.generation.imageToVideo, false);
  assert.equal(snapshot.generation.available, true);
  assert.equal(snapshot.generation.unavailableCode, null);
  const text = JSON.stringify(snapshot);
  assert.doesNotMatch(text, /AI_STUDIO_AGENT_TOKEN|password|secret|BEGIN |\/home\/|systemctl|mode\.sh|COMFY_URL/i);
  assert.equal("token" in snapshot, false);
  assert.equal("env" in snapshot.system, false);
});

test("capabilities report STUDIO_MODE_REQUIRED on Spark CODING without advertising video", () => {
  const snapshot = agentCapabilities({
    gpuBusy: () => null,
    facts: () => ({
      arch: "aarch64",
      topology: "native-linux",
      memoryModel: "unified",
      gpus: [{ name: "NVIDIA GB10" }],
    }),
    policy: () => ({
      id: "dgx-spark",
      generationQualified: false,
    }),
    computeMode: () => "coding",
  });
  assert.equal(snapshot.generation.available, false);
  assert.equal(snapshot.generation.unavailableCode, "STUDIO_MODE_REQUIRED");
  assert.equal(snapshot.system.computeMode, "coding");
});

test("capabilities report UNAVAILABLE when the profile is not generation-qualified", () => {
  const snapshot = agentCapabilities({
    gpuBusy: () => null,
    facts: () => ({
      arch: "aarch64",
      topology: "native-linux",
      memoryModel: "unified",
      gpus: [{ name: "NVIDIA GB10" }],
    }),
    policy: () => ({
      id: "dgx-spark",
      generationQualified: false,
    }),
    computeMode: () => "studio",
  });
  assert.equal(snapshot.generation.available, false);
  assert.equal(snapshot.generation.unavailableCode, "UNAVAILABLE");
});

test("generateAgentImage refuses Spark CODING and busy GPU before creating a project", async () => {
  let created = false;
  const createProject = async () => {
    created = true;
    throw new Error("must not create");
  };
  await assert.rejects(
    () => generateAgentImage({ prompt: PROMPT }, "dsh", {
      gpuBusy: () => null,
      computeMode: () => "coding",
      profileId: () => "dgx-spark",
      generationQualified: () => true,
      createProject,
    }),
    (error) => error instanceof AgentError && error.code === "STUDIO_MODE_REQUIRED" && error.retryable === false,
  );
  await assert.rejects(
    () => generateAgentImage({ prompt: PROMPT }, "dsh", {
      gpuBusy: () => "A Workflow Package Run is queued or rendering.",
      computeMode: () => "interactive",
      profileId: () => "rtx5090",
      generationQualified: () => true,
      createProject,
    }),
    (error) => error instanceof AgentError && error.code === "BUSY" && error.retryable === true,
  );
  await assert.rejects(
    () => generateAgentImage({ prompt: PROMPT }, "dsh", {
      gpuBusy: () => null,
      computeMode: () => "studio",
      profileId: () => "dgx-spark",
      generationQualified: () => false,
      createProject,
    }),
    (error) => error instanceof AgentError && error.code === "UNAVAILABLE",
  );
  assert.equal(created, false);
});

test("generateAgentImage admits through the existing artist still package and records caller", async () => {
  const runId = "11111111-1111-4111-8111-111111111111";
  let admitted = null;
  const result = await generateAgentImage({ prompt: PROMPT, seed: 42 }, "dsh", {
    gpuBusy: () => null,
    computeMode: () => "interactive",
    profileId: () => "rtx5090",
    generationQualified: () => true,
    admit: async (input) => {
      admitted = input;
      return { runId };
    },
  });
  assert.equal(result.status, "admitted");
  assert.equal(result.caller, "dsh");
  assert.equal(result.jobId, runId);
  assert.equal(result.runId, runId);
  assert.match(result.projectId, /./);
  assert.equal(admitted.projectId, result.projectId);
  assert.equal(admitted.shotId, result.shotId);
  assert.equal("graph" in admitted, false);
  assert.equal("outputPath" in admitted, false);
});

test("generateAgentImage maps Guardian admission holds to structured refusals", async () => {
  await assert.rejects(
    () => generateAgentImage({ prompt: PROMPT }, "dsh", {
      gpuBusy: () => null,
      computeMode: () => "interactive",
      profileId: () => "rtx5090",
      generationQualified: () => true,
      admit: async () => {
        throw new ProjectKeyframeWorkflowPackageAdmissionError({
          code: "active-run",
          status: 409,
          message: "A still Run is already active for this Shot.",
        });
      },
    }),
    (error) => error instanceof AgentError && error.code === "ACTIVE_RUN" && error.retryable === true,
  );
});

test("job ids reject path traversal and non-UUID identifiers", () => {
  for (const id of ["", "..", "../etc/passwd", "/etc/passwd", "foo", "jobs/../../secret"]) {
    assert.throws(
      () => assertSafeJobId(id),
      (error) => error instanceof AgentError && error.code === "INVALID_REQUEST",
    );
  }
  assert.equal(assertSafeJobId("11111111-1111-4111-8111-111111111111"), "11111111-1111-4111-8111-111111111111");
});

test("agent modules do not switch DGX mode or expose Comfy graphs", () => {
  const files = [
    "lib/agent/generate-image.ts",
    "lib/agent/jobs.ts",
    "lib/agent/capabilities.ts",
    "lib/agent/http.ts",
    "app/api/agent/generate-image/route.ts",
    "app/api/agent/capabilities/route.ts",
    "app/api/agent/jobs/[id]/route.ts",
    "app/api/agent/jobs/[id]/cancel/route.ts",
    "app/api/agent/jobs/[id]/artifact/route.ts",
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /mode\.sh|controlService|systemctl|queuePrompt/);
    assert.doesNotMatch(source, /\/api\/comfy\/render|\/api\/system\/service/);
  }
  const generate = readFileSync("lib/agent/generate-image.ts", "utf8");
  assert.match(generate, /admitProjectKeyframeArtistWorkflowPackage/);
});
