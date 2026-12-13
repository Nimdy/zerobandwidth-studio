/**
 * THE ARTIST READS WHICH MODEL WROTE A REPLY, IN PLAIN WORDS (wave 2 U6). With the Director's model routing on, a
 * reply's "Sources and timing" adds one line made from its provenance's structure: which model wrote it and why the
 * other did not. Nothing else of the record is shown: no model file, rule, reason string, attempt text or timing from it.
 * A reply written with the routing off shows exactly what it showed before. Rendered through the real conversation.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { componentRuntime, renderedText } = await import("./component-runtime.mjs");
const { mkProject } = await import("./helpers.mjs");

const attempt = (row) => ({ model: "PRIVATE-MODEL-35b.gguf", why: "PRIVATE-WHY", callMs: 4321, ...row });
const provenance = (model) => ({ version: 1, path: "general", why: "PRIVATE-PATH-WHY", model,
  operation: { kind: "creative", maxTokens: 600 }, context: { stateSourceSha: "b".repeat(64), records: [], counted: [], sections: [] },
  latency: { answerMs: 4321, firstWordMs: 1111, inferenceMs: 3333 }, tokens: { prompt: 2468, answerPieces: 97, reasoning: 0 },
  delivery: { delivered: true, withheldBy: [], stoppedBy: null, truncated: false } });
const message = (id, text, model) => ({ id, ts: "2026-11-24T10:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text,
  conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", modelInvoked: true, status: "completed", sources: [], timings: { answerMs: 4321 },
    validation: [], provenance: provenance(model) } } });

test("Sources and timing names the model that wrote each reply in plain words, and shows nothing else of the record", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { close() {} } });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1); context.mock.method(globalThis, "clearInterval", () => {});
  const routed = { rule: "director-model-routing", reason: "PRIVATE-REASON", basis: "planner-idle" };
  const messages = [
    message("by-35b", "Open wide on the farmhouse.", { id: "PRIVATE-MODEL-35b.gguf", role: "planner", selection: routed,
      attempts: [attempt({ role: "planner", outcome: "answered", why: null })] }),
    message("handed-to-4b", "Keep the opening wide.", { id: "PRIVATE-MODEL-4b.gguf", role: "chat", selection: routed,
      attempts: [attempt({ role: "planner", outcome: "stopped", cause: "released" }), attempt({ role: "chat", model: "PRIVATE-MODEL-4b.gguf", outcome: "answered", why: null })] }),
    message("routing-off", "Let her walk into it.", { id: "PRIVATE-MODEL-4b.gguf", role: "chat",
      selection: { rule: "chat-brain-only", reason: "PRIVATE-OFF-REASON" } }),
  ];
  const project = { ...mkProject([]), id: "routing-project", kind: "visual", song: null, treatment: "She walks to the jetty." };
  context.mock.method(globalThis, "fetch", async (url) => {
    const where = new URL(String(url), "http://sandbox").pathname;
    if (where.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (where.endsWith("/director")) return Response.json({ messages, question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null }, project });
    return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} });
  let text = "";
  for (let tick = 0; tick < 100 && !text.includes("Let her walk into it."); tick++) { draw(); await runtime.flushEffects(); text = renderedText(draw()); await new Promise((resolve) => setImmediate(resolve)); }
  assert.ok(text.includes("Open wide on the farmhouse.") && text.includes("Let her walk into it."), "precondition: the replies are shown");
  assert.ok(text.includes("Written by the 35B planner model: it was loaded and idle."));
  assert.ok(text.includes("The 35B planner model was released for a render mid-answer, so the 4B chat model wrote this reply."));
  assert.equal(text.split("Written by").length - 1 + text.split("so the 4B chat model wrote").length - 1, 2, "one line per routed reply; none on the reply written with the routing off");
  for (const secret of ["PRIVATE-MODEL", "PRIVATE-REASON", "PRIVATE-OFF-REASON", "PRIVATE-WHY", "PRIVATE-PATH-WHY", "director-model-routing", "chat-brain-only", "planner-idle", "2468"]) {
    assert.ok(!text.includes(secret), `the provenance's ${secret} is not shown to the artist`);
  }
});
