import { test } from "node:test";
import assert from "node:assert/strict";
import { BRAIN_URL } from "@/lib/brain/client";
import { buildTraceSnapshot } from "@/lib/trace/snapshot";

/**
 * THE GLASS BOX BRAIN NODE READS THE SAME PROBE AS THE HEADER (2026-11-07).
 *
 * The header's brain pill asks /api/brain/status, which answers `brainHealth()`: a boolean. The trace
 * snapshot called the same function and then read `.online` off the result, so a healthy brain
 * (`true.online` is undefined) was drawn "offline" in the Glass Box while the header beside it said
 * online. A cast hid the mismatch from the type checker. This drives both answers through the one probe
 * both surfaces share, the chat brain's /health, and nothing else.
 */
test("the Glass Box BRAIN node follows the brain's own health probe, online and offline", async (context) => {
  const health = `${BRAIN_URL}/health`;
  let healthy = true;
  const probes = [];
  context.mock.method(globalThis, "fetch", async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === health) {
      probes.push(url);
      return healthy ? new Response("ok", { status: 200 }) : new Response("unavailable", { status: 503 });
    }
    return Response.json({}, { status: 503 });
  });

  const online = (await buildTraceSnapshot()).nodes.find((node) => node.id === "brain");
  assert.ok(online, "the trace graph always draws the brain");
  assert.equal(online.status, "online", "a brain whose /health answers 200 is online in the Glass Box");
  assert.equal(online.sub, "online");

  healthy = false;
  const offline = (await buildTraceSnapshot()).nodes.find((node) => node.id === "brain");
  assert.equal(offline.status, "offline", "a brain whose /health refuses is offline");
  assert.equal(offline.sub, "offline");
  assert.equal(probes.length, 2, "one probe of the chat brain's /health per snapshot");
});
