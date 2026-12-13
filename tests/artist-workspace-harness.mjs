import assert from "node:assert/strict";
import { componentRuntime } from "./component-runtime.mjs";

export async function mountedArtistWorkspace(context, { search = "", handle, clientModules = [] } = {}) {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const oldWindow = globalThis.window;
  const listeners = new Map();
  const writes = [];
  const location = { search };
  globalThis.window = { location, history: { state: { preserved: true }, replaceState(state, _title, url) { writes.push({ state, url }); location.search = url.includes("?") ? `?${url.split("?")[1]}` : ""; } }, addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name) { listeners.delete(name); } };
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, options });
    if (handle) return handle(url, options);
    assert.equal(options.method ?? "GET", "GET", "navigation is not project mutation");
    assert.ok(url.endsWith("/active-work"));
    return Response.json({ shots: [] });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules });
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  context.after(() => { runtime.dispose(); if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  return { runtime, requests, writes, location, listeners, draw: (project, extra = {}) => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: {}, ...extra }) };
}
