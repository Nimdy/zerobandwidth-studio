import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadScrubConfig, scanBytes } from "../scripts/release-scrub.mjs";
import * as capabilities from "@/app/api/agent/capabilities/route";
import * as generateImage from "@/app/api/agent/generate-image/route";
import * as jobStatus from "@/app/api/agent/jobs/[id]/route";
import * as jobCancel from "@/app/api/agent/jobs/[id]/cancel/route";
import * as jobArtifact from "@/app/api/agent/jobs/[id]/artifact/route";

// The owner's machine logins, read as the release scrub records them (SHA-256 digests), so this file names none.
const SCRUB = loadScrubConfig(JSON.parse(readFileSync("docs/public-release-scrub.json", "utf8")));
const namesPrivateLogin = (text) => scanBytes("response.json", Buffer.from(text), SCRUB, { ruleIds: new Set(["private-word"]) }).length > 0;

const PROMPT = "A red cube on a black background.";

function post(url, body, headers = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("GET /api/agent/capabilities is read-only and does not expose secrets", async () => {
  const response = await capabilities.GET(new Request("http://127.0.0.1/api/agent/capabilities"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.generation.image, true);
  assert.equal(body.generation.video, false);
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /AI_STUDIO_AGENT_TOKEN|password|BEGIN |systemctl/i);
  assert.equal(namesPrivateLogin(text), false, "the response names no login of the owner's machines");
  assert.equal(typeof capabilities.POST, "undefined");
});

test("POST /api/agent/generate-image refuses malformed JSON, extra keys, and graphs", async () => {
  const malformed = await generateImage.POST(post("http://127.0.0.1/api/agent/generate-image", "{"));
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, "INVALID_REQUEST");

  const graph = await generateImage.POST(
    post("http://127.0.0.1/api/agent/generate-image", { prompt: PROMPT, graph: { nodes: [] } }),
  );
  assert.equal(graph.status, 400);
  const graphBody = await graph.json();
  assert.equal(graphBody.code, "INVALID_REQUEST");
  assert.match(graphBody.error, /intent only/i);
  assert.equal(graphBody.retryable, false);

  const pathBody = await generateImage.POST(
    post("http://127.0.0.1/api/agent/generate-image", { prompt: PROMPT, output_path: "/tmp/out.png" }),
  );
  assert.equal(pathBody.status, 400);

  const empty = await generateImage.POST(post("http://127.0.0.1/api/agent/generate-image", {}));
  assert.equal(empty.status, 400);
});

test("agent job routes reject path traversal and unknown ids before GPU work", async () => {
  const ctx = (id) => ({ params: Promise.resolve({ id }) });
  for (const id of ["..", "../etc/passwd", "not-a-uuid", "jobs/../../secret"]) {
    const status = await jobStatus.GET(new Request(`http://127.0.0.1/api/agent/jobs/${id}`), ctx(id));
    assert.equal(status.status, 400, id);
    const cancel = await jobCancel.POST(post(`http://127.0.0.1/api/agent/jobs/${id}/cancel`, {}), ctx(id));
    assert.equal(cancel.status, 400, id);
    const artifact = await jobArtifact.GET(new Request(`http://127.0.0.1/api/agent/jobs/${id}/artifact`), ctx(id));
    assert.equal(artifact.status, 400, id);
  }
  const missing = "11111111-1111-4111-8111-111111111111";
  const notFound = await jobStatus.GET(
    new Request(`http://127.0.0.1/api/agent/jobs/${missing}`),
    ctx(missing),
  );
  assert.equal(notFound.status, 404);
  assert.equal((await notFound.json()).code, "NOT_FOUND");
});

test("agent routes do not export service control or Comfy graph submission", () => {
  assert.equal(typeof generateImage.GET, "undefined");
  assert.equal(typeof jobStatus.POST, "undefined");
  assert.equal(typeof jobArtifact.POST, "undefined");
  const generate = readFileSync("app/api/agent/generate-image/route.ts", "utf8");
  assert.match(generate, /generateAgentImage/);
  assert.doesNotMatch(generate, /queuePrompt|controlService|mode\.sh/);
  const cancel = readFileSync("app/api/agent/jobs/[id]/cancel/route.ts", "utf8");
  assert.match(cancel, /cancelAgentJob/);
  assert.doesNotMatch(cancel, /controlService|systemctl|mode\.sh/);
});
