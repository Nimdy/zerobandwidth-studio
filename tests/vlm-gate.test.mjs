/**
 * ONE REQUEST AT A TIME TO THE VISION MODEL (2026-11-20). An image request that reached :8091 while another held its
 * KV cache failed ("failed to find a memory slot") and the llama-server process died mid-review. The keyframe critic,
 * the quality review's critic and the Lab's prompt tab now pass through one gate: here they run at once against a
 * fetch stub that counts the requests in flight.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const { withVlmGate, vlmFetch } = await import("@/lib/brain/vlm-gate");
const { critiqueKeyframe } = await import("@/lib/qa/vlm-critic");
const { askVision } = await import("@/lib/lab/lab-prompt-server");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the vision model's callers never have two requests on the server at once, and each still gets its own answer", async (t) => {
  let open = 0, most = 0;
  const order = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    open += 1; most = Math.max(most, open);
    const body = JSON.parse(init.body);
    const which = body.stream ? "lab" : "critic";
    order.push(`start ${which}`);
    await pause(30);
    order.push(`end ${which}`);
    open -= 1;
    if (body.stream) {
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ model: "vlm", choices: [{ delta: { content: delta }, finish_reason: finish }] })}\n\n`;
      return new Response(`${chunk("A woman at a door.")}${chunk("", "stop")}data: [DONE]\n\n`, { status: 200 });
    }
    return Response.json({ choices: [{ message: { content: '{"score": 7, "problems": [], "note": "fine"}' } }] });
  });
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-vlm-gate-")), picture = path.join(dir, "frame.png");
  writeFileSync(picture, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const [first, lab, second] = await Promise.all([
    critiqueKeyframe(picture, "A woman stands at a door."),
    askVision({ instruction: "What is in this picture?", images: [Buffer.from([1, 2, 3])], temperature: 0, maxTokens: 50, seed: 1 }),
    critiqueKeyframe(picture, "A woman stands at a door."),
  ]);
  assert.equal(most, 1, "one request on the server at a time");
  assert.equal(order.length, 6);
  for (let at = 0; at < order.length; at += 2) assert.equal(order[at + 1], order[at].replace("start", "end"), "each request ends before the next one starts");
  assert.deepEqual(order.filter((step) => step.startsWith("start")).sort(), ["start critic", "start critic", "start lab"]);
  assert.equal(first.score, 7); assert.equal(second.score, 7);
  assert.equal(lab.text, "A woman at a door.");
});

test("a request that fails or throws lets the next one through", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { if (String(url).includes("fail")) throw new Error("connection refused"); return new Response("ok", { status: 200 }); });
  await assert.rejects(vlmFetch("http://vlm/fail"), /connection refused/);
  await assert.rejects(withVlmGate(async () => { throw new Error("parse"); }), /parse/);
  assert.equal(await (await vlmFetch("http://vlm/next")).text(), "ok");
});
