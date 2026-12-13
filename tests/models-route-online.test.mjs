import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

/**
 * AN EMPTY COMFYUI IS NOT AN OFFLINE ONE (completion matrix P0 #12).
 *
 * `GET /api/models` set `online` to "any model came back", so a ComfyUI that was up with nothing installed was
 * reported offline, and the Models page told the artist to check a connection that was fine. `online` is now whether
 * ComfyUI answered its folder list. The response keeps its shape, `{ online, models }`, with empty folders left out.
 * ComfyUI's HTTP answers are stood in for; the route and the client are real.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { GET } = await import("@/app/api/models/route");

/** ComfyUI answering `/models` with `folders` and each `/models/<folder>` with `files[folder]`. */
function comfy(t, answer) {
  t.mock.method(globalThis, "fetch", async (url) => {
    const { pathname } = new URL(String(url));
    return answer(pathname);
  });
}
async function read() {
  const response = await GET();
  assert.equal(response.status, 200);
  return response.json();
}

test("ComfyUI up with no model folders is online with an empty inventory", async (t) => {
  comfy(t, (pathname) => (pathname === "/models" ? Response.json([]) : assert.fail(pathname)));
  assert.deepEqual(await read(), { online: true, models: {} });
});

test("ComfyUI up with only empty folders is online, and the empty folders are left out", async (t) => {
  comfy(t, (pathname) => (pathname === "/models" ? Response.json(["checkpoints", "loras"]) : Response.json([])));
  assert.deepEqual(await read(), { online: true, models: {} });
});

test("installed files are listed by folder", async (t) => {
  comfy(t, (pathname) => {
    if (pathname === "/models") return Response.json(["checkpoints", "loras"]);
    return Response.json(pathname === "/models/loras" ? ["a.safetensors"] : []);
  });
  assert.deepEqual(await read(), { online: true, models: { loras: ["a.safetensors"] } });
});

test("an unreachable or failing ComfyUI is offline", async (t) => {
  comfy(t, () => { throw new TypeError("fetch failed"); });
  assert.deepEqual(await read(), { online: false, models: {} });
  t.mock.restoreAll();
  comfy(t, () => new Response("upstream error", { status: 500 }));
  assert.deepEqual(await read(), { online: false, models: {} });
});
