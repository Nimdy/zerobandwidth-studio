import { test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://comfy.interruption.test";
const client = await import("@/lib/comfy/client");
const { observePromptForTerminalSettlement } = await import("@/lib/projects/prompt-terminal-observation");

function historyFixture(t, entry, { running = false } = {}) {
  const paths = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const pathname = new URL(String(input)).pathname;
    paths.push(pathname);
    if (pathname === "/system_stats") return Response.json({ devices: [] });
    if (pathname === "/queue") return Response.json({ queue_running: running ? [[1, "prompt", {}]] : [], queue_pending: [] });
    if (pathname === "/history/prompt") return Response.json({ prompt: entry });
    throw new Error(`Unexpected Comfy request ${pathname}`);
  };
  t.after(async () => {
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.fetch = previous;
  });
  return paths;
}

test("Comfy interruption is terminal even with completed=false; the transport does not invent artist Stop", async (t) => {
  // Exact installed Comfy history shape: main.py stores completed=e.success.
  const paths = historyFixture(t, {
    status: { status_str: "error", completed: false, messages: [["execution_interrupted", { prompt_id: "prompt", node_id: "8", node_type: "SamplerCustomAdvanced" }]] },
    outputs: {},
  });
  const observation = await observePromptForTerminalSettlement("prompt", {
    wait: async () => assert.fail("terminal interrupted history must not wait for completion"),
  });
  assert.deepEqual(observation, {
    state: "terminal",
    status: { phase: "failed", output: null, error: "ComfyUI execution was interrupted.", queuePosition: -1 },
  });
  assert.deepEqual(await client.getRenderStatus("prompt"), observation.status);
  assert.equal(paths.filter((pathname) => pathname === "/history/prompt").length, 2);
  assert.ok(!paths.includes("/interrupt"), "observation cannot request cancellation");
});

test("an active queue entry keeps ownership despite interrupted-looking history", async (t) => {
  const paths = historyFixture(t, {
    status: { status_str: "error", completed: false, messages: [["execution_interrupted", {}]] }, outputs: {},
  }, { running: true });
  assert.deepEqual(await client.observePromptForSafeStop("prompt"), { state: "active", phase: "rendering" });
  assert.equal(paths.includes("/history/prompt"), false);
});

test("successful completed output remains completed and a genuine execution error keeps its cause", async (t) => {
  const output = { filename: "done.mp4", subfolder: "lab", type: "output" };
  const entry = { status: { status_str: "success", completed: true, messages: [["execution_success", {}]] }, outputs: { "9": { videos: [output] } } };
  historyFixture(t, entry);
  const observation = await client.observePromptForSafeStop("prompt");
  assert.equal(observation.state, "terminal");
  assert.equal(observation.status.phase, "completed");
  assert.deepEqual(observation.status.output, output);

  entry.status = { status_str: "error", completed: false, messages: [
    ["execution_interrupted", {}],
    ["execution_error", { node_id: "8", node_type: "Sampler", exception_message: "model input invalid" }],
  ] };
  const failed = await client.observePromptForSafeStop("prompt");
  assert.equal(failed.status.phase, "failed");
  assert.equal(failed.status.output, null, "partial output cannot override execution failure");
  assert.equal(failed.status.error, "Sampler (#8): model input invalid");
  assert.equal(client.isComfyExecutionInterrupted(entry.status.messages), false);
});

test("safe Stop hands its existing exact terminal history to advisory capture without another read", async (t) => {
  const entry = { status: { status_str: "error", completed: false, messages: [
    ["execution_start", { prompt_id: "prompt", timestamp: 1000 }],
    ["execution_interrupted", { prompt_id: "prompt", timestamp: 4000 }],
  ] }, outputs: {} };
  const paths = historyFixture(t, entry);
  const seen = [];
  const result = await client.observePromptForSafeStop("prompt", (history) => seen.push(history));
  assert.equal(result.state, "terminal");
  assert.deepEqual(seen, [{ prompt: entry }]);
  assert.equal(paths.filter((pathname) => pathname === "/history/prompt").length, 1);
});

test("advisory history checkpoint failure cannot turn a known completed Stop race into an unknown observation", async (t) => {
  const output = { filename: "race.mp4", subfolder: "lab", type: "output" };
  historyFixture(t, { status: { status_str: "success", completed: true, messages: [
    ["execution_success", { prompt_id: "prompt", timestamp: 4000 }],
  ] }, outputs: { "9": { videos: [output] } } });
  const result = await client.observePromptForSafeStop("prompt", () => { throw new Error("checkpoint unavailable"); });
  assert.equal(result.state, "terminal");
  assert.equal(result.status.phase, "completed");
  assert.deepEqual(result.status.output, output);
});
