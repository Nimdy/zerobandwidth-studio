/**
 * THE BRAIN'S ANSWER IS STREAMED (2026-09-15). A non-streamed completion sends
 * no headers until it is finished, and Node's fetch abandons headers after 300
 * seconds: on the DGX Spark three direction options failed at 300,940,
 * 300,941 and 301,033 ms as "Cannot reach the local brain" while the brain was
 * still writing. `brainChat` asks for a stream, so the headers come at once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { brainChat, BrainError } = await import("@/lib/brain/client");

function sse(chunks) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      /* split mid-line, the way a socket delivers it */
      const whole = chunks.map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}\n\n`).join("");
      for (let i = 0; i < whole.length; i += 7) controller.enqueue(encoder.encode(whole.slice(i, i + 7)));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

test("brainChat asks the brain to stream and joins the streamed answer; a plain answer still reads", async (context) => {
  const bodies = [];
  let mode = "stream";
  context.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    bodies.push(JSON.parse(init.body));
    if (mode === "stream") return sse([{ choices: [{ delta: { content: "{\"title\": " } }] }, { choices: [{ delta: { content: "\"The First Pulse\"}" } }] }, "[DONE]"]);
    if (mode === "keepalive") {
      /* llama-server opens with ":" comments while it reads a long prompt; the answer follows. */
      return new Response(`:\n\n:\n\n:\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: "after the pings" } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }
    if (mode === "error") return sse([{ error: { message: "context overflow" } }]);
    return Response.json({ choices: [{ message: { content: "plain" } }] });
  });
  assert.equal(await brainChat([{ role: "user", content: "x" }], { json: true, maxTokens: 50 }), "{\"title\": \"The First Pulse\"}");
  assert.equal(bodies[0].stream, true, "the brain is asked to stream, so its headers do not wait for the whole answer");
  assert.deepEqual(bodies[0].response_format, { type: "json_object" });
  mode = "keepalive";
  assert.equal(await brainChat([{ role: "user", content: "x" }], { maxTokens: 50 }), "after the pings", "keep-alive comments before the answer are not a broken answer");
  mode = "error";
  await assert.rejects(brainChat([{ role: "user", content: "x" }], { maxTokens: 50 }), (error) => error instanceof BrainError && /context overflow/.test(error.message));
  mode = "plain";
  assert.equal(await brainChat([{ role: "user", content: "x" }], { maxTokens: 50 }), "plain");
});

test("a caller that asks for progress hears the brain reading, then each piece of answer, split however the socket splits it, and gets the same answer", async (context) => {
  const encoder = new TextEncoder();
  context.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    JSON.parse(init.body);
    const whole = `:\n\n:\n\n${["{\"a\": ", "1, ", "\"b\": 2}"].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join("")}data: [DONE]\n\n`;
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < whole.length; i += 5) controller.enqueue(encoder.encode(whole.slice(i, i + 5)));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  });
  const heard = [];
  const answer = await brainChat([{ role: "user", content: "x" }], { json: true, maxTokens: 50, onProgress: (progress) => heard.push(progress) });
  assert.equal(answer, "{\"a\": 1, \"b\": 2}");
  assert.equal(heard[0].reading, true, "keep-alives first: the brain is still reading the prompt");
  assert.equal(heard[0].pieces, 0);
  assert.deepEqual([...new Set(heard.map((progress) => progress.pieces))], [0, 1, 2, 3], "each piece counted once, never a half line");
  assert.equal(heard.at(-1).reading, false);

  const quiet = await brainChat([{ role: "user", content: "x" }], { json: true, maxTokens: 50, onProgress: () => { throw new Error("a broken status window"); } });
  assert.equal(quiet, "{\"a\": 1, \"b\": 2}", "a status window that throws never breaks the answer");
});
