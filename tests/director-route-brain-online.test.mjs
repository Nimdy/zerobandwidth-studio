/**
 * THE GLASS BOX SAYS WHETHER THE BRAIN ANSWERS (2026-09-14). The Director's
 * GET returned `brainOnline: false` as a constant, so the badge read "offline"
 * on a machine whose brain was answering the Director chat on the same page.
 * It now reports the same health check the chat runs.
 */
import { register } from "node:module";
import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const brain = createServer((request, response) => {
  response.writeHead(request.url === "/health" ? 200 : 404, { "content-type": "application/json" });
  response.end("{}");
});
await new Promise((resolve) => brain.listen(0, "127.0.0.1", resolve));
process.env.BRAIN_URL = `http://127.0.0.1:${brain.address().port}`;
const { NextRequest } = await import("next/server.js");
const route = await import("@/app/api/director/route");

const read = async () => (await (await route.GET(new NextRequest("http://sandbox/api/director"))).json()).brainOnline;

test("the Director reports the brain online while it answers its health check, and offline once it stops", async () => {
  try {
    assert.equal(await read(), true);
  } finally {
    await new Promise((resolve) => brain.close(resolve));
  }
  assert.equal(await read(), false);
});
