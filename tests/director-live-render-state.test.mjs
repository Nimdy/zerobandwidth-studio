import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

/*
 * A RUNNING STILL MUST NOT READ BACK AS QUEUED (owner, 2026-11-19, shot 7 "Central Dais Reveal": the card flickered
 * between "Rendering keyframe" and "Keyframe queued" for its whole run). The Director's panel handed the page the
 * project from its conversation read, a raw read that says "queued" for a Run the ledger has running, and applied it
 * whenever its timestamp was not older, so every change event rolled the page back between the page's own ledger polls.
 */
test("only a strictly newer project replaces the page's copy", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { directorProjectObservationIsNewer } = await runtime.load("@/components/director/use-director-conversation");
  const page = { ...mkProject([]), id: "p", updatedAt: "2026-11-19T02:36:47.000Z" };
  assert.equal(directorProjectObservationIsNewer({ ...page }, page), false, "the same write brings nothing new");
  assert.equal(directorProjectObservationIsNewer({ ...page, updatedAt: "2026-11-19T02:36:48.000Z" }, page), true);
  assert.equal(directorProjectObservationIsNewer({ ...page, updatedAt: "2026-11-19T02:36:46.000Z" }, page), false);
  assert.equal(directorProjectObservationIsNewer({ ...page, editor: { revision: 3 } }, { ...page, editor: { revision: 2 } }), true);
  assert.equal(directorProjectObservationIsNewer({ ...page, id: "other" }, page), false);
});

test("mounted, the Director's panel never rolls a running still back to queued with a copy of the same write", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const SHA = "a".repeat(64), when = "2026-11-19T02:36:47.000Z";
  const shot = status => ({ ...mkShot({ id: "s7", index: 7, label: "Central Dais Reveal" }), stage: "keyframe", status, promptId: "run-7" });
  const film = status => ({ ...mkProject([shot(status)]), id: "film-p", updatedAt: when, kind: "visual", song: null, targetDurationSeconds: 120, treatment: "T", brief: "",
    directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } });
  const page = film("rendering"), raw = film("queued");
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if (path === "/api/projects/film-p/director") return Response.json({ messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null }, project: raw });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    return Response.json({ project: page });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const applied = [];
  const draw = () => runtime.render(() => ({ type: DirectorChat, props: { project: page, selectedShot: null, onClearSelection() {}, onProjectUpdated: next => applied.push(next), showHeader: false } }), {});
  for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); }
  assert.deepEqual(applied.map(next => next.shots[0].status), [], "the panel's same-write copy is not applied over the page's live status");
});
