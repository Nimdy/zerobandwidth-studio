import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateImageBody, resolveStudioConfig } from "../integrations/dsh-ai-studio/client.js";

test("AI_STUDIO_URL must be loopback HTTP and is required", () => {
  assert.throws(() => resolveStudioConfig({}), /AI_STUDIO_URL is not set/);
  assert.throws(() => resolveStudioConfig({ AI_STUDIO_URL: "http://192.168.1.10:3000" }), /loopback/);
  assert.throws(() => resolveStudioConfig({ AI_STUDIO_URL: "file:///etc/passwd" }), /loopback|valid URL|HTTP/);
  const cfg = resolveStudioConfig({
    AI_STUDIO_URL: "http://127.0.0.1:33000/",
    AI_STUDIO_AGENT_TOKEN: " secret ",
  });
  assert.equal(cfg.baseUrl, "http://127.0.0.1:33000");
  assert.equal(cfg.token, "secret");
});

test("generate-image body is intent-only", () => {
  assert.deepEqual(generateImageBody({ prompt: "A red cube on a black background.", seed: 1, aspect: "16:9" }), {
    prompt: "A red cube on a black background.",
    seed: 1,
    aspect: "16:9",
  });
  assert.equal("graph" in generateImageBody({ prompt: "x", graph: {} }), false);
});

test("the DSH plugin never calls Comfy, mode.sh, or host services", () => {
  const plugin = readFileSync("integrations/dsh-ai-studio/index.js", "utf8");
  const client = readFileSync("integrations/dsh-ai-studio/client.js", "utf8");
  for (const source of [plugin, client]) {
    assert.doesNotMatch(source, /\/api\/comfy|queuePrompt|mode\.sh|systemctl|controlService/);
  }
  assert.match(plugin, /\/api\/agent\//);
});
