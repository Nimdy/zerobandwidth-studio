import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agentJson, generateImageBody, resolveStudioConfig } from "./client.js";

export const name = "ai-studio";
export const inject = ["tools", "systemPrompt"];

async function loadDefineTool() {
  const npx = join(homedir(), ".npm/_npx");
  if (!existsSync(npx)) throw new Error("npx cache missing");
  for (const hash of readdirSync(npx)) {
    const cand = join(npx, hash, "node_modules/@deepseek-ai/dsh-tools/lib/index.js");
    if (existsSync(cand)) {
      const mod = await import(pathToFileURL(cand).href);
      if (mod.defineTool) return mod.defineTool;
    }
  }
  throw new Error("could not resolve @deepseek-ai/dsh-tools from npx cache");
}

function asText(value) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

function fail(error) {
  return {
    error: error instanceof Error ? error.message : "AI Studio request failed.",
    code: error?.code || "UNAVAILABLE",
    retryable: error?.retryable === true,
    retryAfterMs: error?.retryAfterMs ?? null,
  };
}

export async function apply(ctx) {
  const defineTool = await loadDefineTool();
  ctx.systemPrompt.section({
    name: "ai-studio",
    order: 81,
    text: [
      "Use AI Studio tools for governed image generation.",
      "Express intent only: prompt, optional seed, optional aspect.",
      "Do not send Comfy graphs, checkpoints, model filenames, output paths, or shell commands.",
      "Do not start or stop DGX services or switch CODING/STUDIO mode.",
      "If the tool returns STUDIO_MODE_REQUIRED or BUSY, tell the human. Do not retry faster than retryAfterMs.",
    ].join(" "),
  });

  const config = () => resolveStudioConfig(process.env);

  ctx.tools.register(
    defineTool({
      name: "ai_studio_capabilities",
      description:
        "Read AI Studio generation capabilities, hardware profile, busy state, and Studio/Coding availability. Side-effect free.",
      parameters: {},
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_args, value) => asText(value),
      },
      isConcurrencySafe: () => true,
      async execute() {
        try {
          return await agentJson(config(), "GET", "/api/agent/capabilities");
        } catch (error) {
          return fail(error);
        }
      },
    }),
  );

  ctx.tools.register(
    defineTool({
      name: "ai_studio_generate_image",
      description:
        "Generate a still image through AI Studio. Required: prompt. Optional: seed, aspect (16:9). Returns a job id. Does not accept graphs, models, or output paths.",
      parameters: {
        prompt: { type: "string", required: true, description: "Image prompt. Intent only." },
        seed: { type: "integer", description: "Optional integer seed 0..2147483647." },
        aspect: { type: "string", description: "Offered canvas. Default 16:9." },
      },
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_args, value) => asText(value),
      },
      timeoutMs: 120_000,
      async execute(args) {
        try {
          return await agentJson(config(), "POST", "/api/agent/generate-image", generateImageBody(args));
        } catch (error) {
          return fail(error);
        }
      },
    }),
  );

  ctx.tools.register(
    defineTool({
      name: "ai_studio_job_status",
      description: "Read an AI Studio job by id. Poll no faster than retryAfterMs when the job is still running.",
      parameters: {
        jobId: { type: "string", required: true, description: "Job / run UUID returned by generate." },
      },
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_args, value) => asText(value),
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        try {
          return await agentJson(config(), "GET", `/api/agent/jobs/${encodeURIComponent(args.jobId)}`);
        } catch (error) {
          return fail(error);
        }
      },
    }),
  );

  ctx.tools.register(
    defineTool({
      name: "ai_studio_get_artifact",
      description:
        "Return the stable AI Studio artifact reference for a succeeded job. Does not accept filesystem paths.",
      parameters: {
        jobId: { type: "string", required: true, description: "Job / run UUID." },
      },
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_args, value) => asText(value),
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        try {
          const status = await agentJson(config(), "GET", `/api/agent/jobs/${encodeURIComponent(args.jobId)}`);
          if (!status?.artifact) {
            return {
              error: "No generated artifact is available for this job yet.",
              code: status?.phase === "running" || status?.phase === "queued" ? "BUSY" : "NOT_FOUND",
              retryable: status?.phase === "running" || status?.phase === "queued",
              retryAfterMs: 8_000,
              job: status,
            };
          }
          return {
            runId: status.artifact.runId,
            sha256: status.artifact.sha256,
            mediaKind: status.artifact.mediaKind,
            byteLength: status.artifact.byteLength,
            url: `${config().baseUrl}${status.artifact.url}`,
          };
        } catch (error) {
          return fail(error);
        }
      },
    }),
  );

  ctx.tools.register(
    defineTool({
      name: "ai_studio_cancel_job",
      description: "Request stop on an AI Studio job. Does not start or stop host services.",
      parameters: {
        jobId: { type: "string", required: true, description: "Job / run UUID." },
      },
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_args, value) => asText(value),
      },
      async execute(args) {
        try {
          return await agentJson(config(), "POST", `/api/agent/jobs/${encodeURIComponent(args.jobId)}/cancel`, {});
        } catch (error) {
          return fail(error);
        }
      },
    }),
  );
}
