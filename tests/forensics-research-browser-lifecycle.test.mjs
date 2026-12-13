import test from "node:test";
import assert from "node:assert/strict";
import { guardResearchRendererLifetime } from "../lib/forensics/research-browser-lifecycle.ts";

test("closing during pending readback prevents a late sort worker and consumes its cancelled continuation", async () => {
  let finishReadback, workers = 0, disposed = 0;
  const readback = new Promise(resolve => { finishReadback = resolve; });
  const engine = {
    autoUpdate: true,
    readbackDepth: async () => readback,
    async driveSort() { await this.readbackDepth(); workers++; },
    dispose() { disposed++; workers = 0; },
  };
  const errors = [], close = guardResearchRendererLifetime(engine, error => errors.push(error));
  const pending = engine.driveSort(); close(); close(); finishReadback(); await pending;
  assert.equal(workers, 0, "no worker may be allocated after the viewer closes");
  assert.equal(disposed, 1); assert.equal(engine.autoUpdate, false); assert.deepEqual(errors, []);
});

test("active sort failures reach the honest fallback instead of an unhandled promise", async () => {
  const failure = new Error("Sort failed"), errors = [];
  const engine = { autoUpdate: true, async readbackDepth() {}, async driveSort() { throw failure; }, dispose() {} };
  const close = guardResearchRendererLifetime(engine, error => errors.push(error));
  await engine.driveSort(); assert.deepEqual(errors, [failure]); close();
});
