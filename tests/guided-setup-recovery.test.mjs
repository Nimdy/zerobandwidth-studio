import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

/* The actual setup route is imported by the #151 regressions below. */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const project = (overrides = {}) => mkProject([], { id: "recovery-project", name: "Original project", brief: "Original reviewed brief.", castPolicy: "none", targetDurationSeconds: 90, ...overrides });
const proposal = (overrides = {}) => ({ name: "Proposed project", brief: "A deliberate new brief for this project.", castPolicy: "single", targetSeconds: 125, reading: "My reading of the piece.", question: "Does this fit?", ...overrides });

function storageFor(context) {
  const values = new Map();
  const reads = [];
  const storage = { getItem(key) { reads.push(key); return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); }, removeItem(key) { values.delete(key); } };
  const old = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { sessionStorage: storage } });
  context.after(() => old ? Object.defineProperty(globalThis, "window", old) : delete globalThis.window);
  return { values, reads, storage };
}
async function face(context, initial = project()) {
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(() => runtime.dispose());
  const { GuidedFace } = await runtime.load("@/components/guided/guided-face");
  let current = initial;
  const updates = [];
  const render = () => runtime.render(GuidedFace, { project: current, characters: [], locations: [], onProjectUpdated(next) { updates.push(next); current = next; }, onOpenWorkshop() {} });
  const input = () => renderedNodes(render(), node => node.type === "textarea" && node.props["aria-label"] === "Say it to the Director")[0];
  return { runtime, render, input, updates, setProject(next) { current = next; }, async mount() { render(); await runtime.flushEffects(); render(); } };
}
async function ask(view, text = "Please propose the setup for the piece I have described.") {
  await clickRendered(renderedButton(view.render(), "Brief"));
  view.input().props.onChange({ target: { value: text } });
  await clickRendered(renderedButton(view.render(), "Send"));
}

test("Guided restores an unsent reply only after hydration and never submits it on reload", async context => {
  const store = storageFor(context);
  context.mock.method(globalThis, "fetch", () => assert.fail("restoring a draft must not call an API"));
  const first = await face(context);
  await first.mount();
  first.input().props.onChange({ target: { value: "My unfinished reply\nwith a second line" } });
  first.render();
  first.runtime.dispose();
  const beforeReads = store.reads.length;
  const reloaded = await face(context);
  assert.equal(reloaded.input().props.value, "", "server and first client render must agree");
  assert.equal(store.reads.length, beforeReads, "storage cannot be read in a render initializer");
  await reloaded.runtime.flushEffects();
  assert.equal(reloaded.input().props.value, "My unfinished reply\nwith a second line");
  assert.deepEqual(reloaded.updates, []);
});

test("Guided recovers only the latest pending setup as a review card, alongside unsent words and without invented history", async context => {
  storageFor(context);
  let requests = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/studio/setup-proposal");
    assert.equal(options.method, "POST");
    requests += 1;
    const next = proposal({ name: requests === 1 ? "Earlier proposal" : "Latest pending proposal" });
    return Response.json({ proposal: { draft: next, reading: next.reading, question: next.question } });
  });
  const first = await face(context);
  await first.mount();
  await ask(first, "This exchange belongs only to the first mounted conversation.");
  await ask(first, "Make a second deliberate setup proposal from these words.");
  assert.equal(renderedNodes(first.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 1);
  first.input().props.onChange({ target: { value: "Still thinking about the next reply." } });
  first.runtime.dispose();
  const reloaded = await face(context);
  assert.doesNotMatch(renderedText(reloaded.render()), /Latest pending proposal/, "proposal restore belongs to the effect, not hydration render");
  await reloaded.runtime.flushEffects();
  const tree = reloaded.render();
  assert.match(renderedText(tree), /Recovered setup draft from this browser session/);
  assert.match(renderedText(tree), /Latest pending proposal/);
  assert.match(renderedText(tree), /Planning length 2:05/);
  assert.doesNotMatch(renderedText(tree), /Earlier proposal|This exchange belongs only|Make a second deliberate/);
  assert.equal(reloaded.input().props.value, "Still thinking about the next reply.");
  assert.equal(requests, 2, "reload must not ask the Director or apply the recovered card");
  assert.deepEqual(reloaded.updates, []);
});

async function seedProposal(context, store, initial = project()) {
  const view = await face(context, initial);
  await view.mount();
  await ask(view);
  view.input().props.onChange({ target: { value: "Unsent words remain mine." } });
  view.render();
  view.runtime.dispose();
  const entry = [...store.values.entries()][0];
  assert.ok(entry, "the actual proposal response must be stored before a reload");
  return entry;
}
function proposalFetch(context, next = proposal()) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    assert.equal(url, "/api/studio/setup-proposal");
    return Response.json({ proposal: { draft: next, reading: next.reading, question: next.question } });
  });
  return calls;
}

test("a recovered setup keeps failed Use retryable and disappears only after its exact PATCH succeeds", async context => {
  const store = storageFor(context);
  const next = proposal();
  const calls = [];
  let patches = 0;
  const saved = project({ name: next.name, brief: next.brief, castPolicy: next.castPolicy, targetDurationSeconds: next.targetSeconds });
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, method: options.method });
    if (url === "/api/studio/setup-proposal") return Response.json({ proposal: { draft: next, reading: next.reading, question: next.question } });
    assert.equal(url, "/api/projects/recovery-project");
    assert.equal(options.method, "PATCH");
    assert.deepEqual(JSON.parse(options.body), { name: next.name, brief: next.brief, castPolicy: next.castPolicy, targetDurationSeconds: 125 });
    return ++patches === 1 ? Response.json({ error: "The setup save was refused." }, { status: 409 }) : Response.json({ project: saved });
  });
  await seedProposal(context, store);
  const retry = await face(context);await retry.mount();
  await clickRendered(renderedButton(retry.render(), "Use this"));
  assert.match(renderedText(retry.render()), /The setup save was refused/);
  assert.ok(renderedButton(retry.render(), "Use this"));
  retry.runtime.dispose();
  const reopened = await face(context);await reopened.mount();
  assert.match(renderedText(reopened.render()), /Recovered setup draft/);
  await clickRendered(renderedButton(reopened.render(), "Use this"));
  assert.deepEqual(reopened.updates, [JSON.parse(JSON.stringify(saved))]);
  assert.equal(JSON.parse([...store.values.values()][0]).proposal, null, "a successful PATCH invalidates recovery immediately, before parent refresh");
  assert.equal(renderedNodes(reopened.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 0);
  reopened.runtime.dispose();
  const afterSave = await face(context, saved);await afterSave.mount();
  assert.doesNotMatch(renderedText(afterSave.render()), /Recovered setup draft|Proposed project.*Planning length/);
  assert.equal(afterSave.input().props.value, "Unsent words remain mine.");
  assert.deepEqual(calls.map(call => call.method), ["POST", "PATCH", "PATCH"]);
});

test("each reviewed setup field invalidates an old recovered proposal while unsent words survive", async context => {
  const store = storageFor(context);const calls = proposalFetch(context);
  const [key, raw] = await seedProposal(context, store);
  for (const changed of [{ name: "An external name" }, { brief: "An external brief" }, { castPolicy: "ensemble" }, { targetDurationSeconds: 91 }]) {
    store.values.set(key, raw);
    const updated = await face(context, project(changed));await updated.mount();
    assert.equal(renderedNodes(updated.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 0, JSON.stringify(changed));
    assert.equal(updated.input().props.value, "Unsent words remain mine.");
    assert.equal(JSON.parse(store.values.get(key)).proposal, null, "the stale pending proposal is removed from storage");
    updated.runtime.dispose();
  }
  assert.equal(calls.length, 1);
});

test("unrelated project refresh preserves a pending proposal but a committed setup change rejects its old Use callback", async context => {
  const store = storageFor(context);const calls = proposalFetch(context);
  await seedProposal(context, store);
  const view = await face(context);await view.mount();
  view.setProject(project({ updatedAt: "a-new-poll", songTitle: "An attached song" }));
  view.render();await view.runtime.flushEffects();
  assert.ok(renderedButton(view.render(), "Use this"), "only reviewed setup fields bind the proposal");
  const obsolete = renderedButton(view.render(), "Use this");
  view.setProject(project({ brief: "Saved somewhere else" }));
  assert.equal(renderedNodes(view.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 0, "hide stale cards before the invalidation effect runs");
  await clickRendered(obsolete);
  assert.equal(calls.length, 1, "an old committed callback cannot PATCH a changed setup");
  await view.runtime.flushEffects();
});

test("project changes isolate reply drafts and proposals both before effects and after returning", async context => {
  const store = storageFor(context);const calls = proposalFetch(context);
  await seedProposal(context, store);
  const view = await face(context);await view.mount();
  const other = project({ id: "other-project" });
  view.setProject(other);
  assert.equal(view.input().props.value, "");
  assert.doesNotMatch(renderedText(view.render()), /Recovered setup draft/);
  await view.runtime.flushEffects();
  view.input().props.onChange({ target: { value: "Only the other project sees this." } });
  view.setProject(project());view.render();await view.runtime.flushEffects();
  assert.equal(view.input().props.value, "Unsent words remain mine.");
  assert.match(renderedText(view.render()), /Recovered setup draft/);
  view.setProject(other);view.render();await view.runtime.flushEffects();
  assert.equal(view.input().props.value, "Only the other project sees this.");
  assert.doesNotMatch(renderedText(view.render()), /Recovered setup draft/);
  assert.equal(calls.length, 1);
});

test("malformed, foreign and already-applied session proposals cannot become actionable cards", async context => {
  const store = storageFor(context);const calls = proposalFetch(context);
  const [key, raw] = await seedProposal(context, store);const valid = JSON.parse(raw);
  for (const malformed of ["{", "null", JSON.stringify({ ...valid, version: 99 }), JSON.stringify({ ...valid, projectId: "foreign" }),
    JSON.stringify({ ...valid, reply: {} }), JSON.stringify({ ...valid, proposal: { ...valid.proposal, targetSeconds: null } }),
    JSON.stringify({ ...valid, proposal: { ...valid.proposal, castPolicy: "three" } }),
    JSON.stringify({ ...valid, proposal: { ...valid.proposal, reading: [] } }),
    JSON.stringify({ ...valid, proposal: { ...valid.proposal, name: " Original project ", brief: "Original reviewed brief.", castPolicy: "none", targetSeconds: 90.4 } })]) {
    store.values.set(key, malformed);
    const view = await face(context);await view.mount();
    assert.equal(renderedNodes(view.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 0, malformed);
    view.runtime.dispose();
  }
  assert.equal(calls.length, 1);
});

test("unavailable session storage leaves the live reply and proposal usable without automatic writes", async context => {
  const store = storageFor(context);const calls = proposalFetch(context);
  for (const method of ["getItem", "setItem", "removeItem"]) context.mock.method(store.storage, method, () => { throw new Error("Storage is blocked"); });
  const view = await face(context);await view.mount();
  view.input().props.onChange({ target: { value: "I can still write." } });
  assert.equal(view.input().props.value, "I can still write.");
  await ask(view);
  assert.ok(renderedButton(view.render(), "Use this"));
  assert.equal(calls.length, 1);
});

test("a proposal response based on a replaced project setup is not offered or stored against the new fields", async context => {
  const store = storageFor(context);let finish;
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/api/studio/setup-proposal");
    return new Promise(resolve => { finish = resolve; });
  });
  const view = await face(context);await view.mount();
  await ask(view);
  view.setProject(project({ name: "Changed while the Director worked" }));view.render();await view.runtime.flushEffects();
  const next = proposal();finish(Response.json({ proposal: { draft: next, reading: next.reading, question: next.question } }));
  await view.runtime.flushEffects();
  assert.equal(renderedNodes(view.render(), node => node.type === "button" && renderedText(node).trim() === "Use this").length, 0);
  assert.match(renderedText(view.render()), /saved setup changed while I was reading it/);
  assert.equal(store.values.size, 0);
});

test("Guided Enter submits the current reply through the same setup action while Shift Enter preserves its draft", async context => {
  storageFor(context);const calls = proposalFetch(context);
  const view = await face(context);await view.mount();
  await clickRendered(renderedButton(view.render(), "Brief"));
  const reply = "These are my deliberately unfinished words for the current setup.";
  view.input().props.onChange({ target: { value: reply } });
  let prevented = 0;
  view.input().props.onKeyDown({ key: "Enter", shiftKey: true, preventDefault() { prevented++; } });
  await view.runtime.flushEffects();
  assert.equal(calls.length, 0);
  assert.equal(view.input().props.value, reply);
  assert.equal(prevented, 0);
  view.input().props.onKeyDown({ key: "Enter", shiftKey: false, preventDefault() { prevented++; } });
  await view.runtime.flushEffects();
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].options.body).message, reply);
  assert.equal(view.input().props.value, "");
  assert.equal(prevented, 1);
  assert.ok(renderedButton(view.render(), "Use this"));
});

/*
 * THE BRIEF SURVIVES "USE THIS" WHOLE (#151). The setup route echoed the
 * producer's brief cut to 2,000 characters, and "Use this" wrote the echo
 * back over the saved brief -- a 4,000-character brief lost its second half
 * with nothing said. Driven through the actual route (the brain answers
 * offline, as it may) and the actual Use callback, so the PATCH body is the
 * evidence.
 */
test("setup Use this writes a 3,500-character brief back byte for byte through the actual setup route", async context => {
  storageFor(context);
  const { POST } = await import("../app/api/studio/setup-proposal/route.ts");
  const brief = Array.from({ length: 80 }, (_, i) => `Movement ${String(i + 1).padStart(2, "0")}: the one figure keeps still in the light of the glass hall.`)
    .join("\n").slice(0, 3_500).trim();
  assert.ok(brief.length > 3_400 && brief.includes("\n"), "a long, multi-line brief past the old 2,000 cut");
  const saved = project({ brief });
  const patches = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const href = String(url);
    if (href.endsWith("/health")) return new Response("offline", { status: 503 });
    if (href === "/api/studio/setup-proposal") {
      return POST(new Request("http://sandbox/api/studio/setup-proposal", { method: "POST", headers: { "content-type": "application/json" }, body: options.body }));
    }
    assert.equal(href, "/api/projects/recovery-project");
    assert.equal(options.method, "PATCH");
    const body = JSON.parse(options.body);
    patches.push(body);
    return Response.json({ project: { ...saved, ...body } });
  });
  const view = await face(context, saved);
  await view.mount();
  await ask(view, "Keep what I wrote and set the piece up for me to review before anything is saved.");
  await clickRendered(renderedButton(view.render(), "Use this"));
  assert.equal(patches.length, 1, "Use this saves once");
  assert.equal(patches[0].brief, brief, "the brief written back is the saved brief, every character of it");
});

test("the setup route refuses a message past what one turn reads, naming the limit", async context => {
  const { POST } = await import("../app/api/studio/setup-proposal/route.ts");
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.match(String(url), /\/health$/, "only the brain's health may be asked");
    return new Response("offline", { status: 503 });
  });
  const response = await POST(new Request("http://sandbox/api/studio/setup-proposal", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "word ".repeat(1_000).trim() + " and one more sentence", draft: {} }),
  }));
  assert.equal(response.status, 400, "a longer message is refused, not read in part");
  assert.match((await response.json()).error, /the setup conversation reads at most 4,000/);
});
