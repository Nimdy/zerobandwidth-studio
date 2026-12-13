/**
 * "WHAT THE DIRECTOR READ" (#154), in the actual DirectorChat: an answered
 * turn offers the disclosure, opening it reads the turn's room pass once, and
 * the exact prompt sections and the answer are shown. A scripted turn that
 * made no call offers nothing to open. HTTP is intercepted; every request is
 * a read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

const PACK = "## CAPABILITIES (always included)\nWhat the Director can do here:\n\n## TREATMENT (treatment: read 2400 of 5940 characters; the rest was left out to fit the Director's reading budget)\nZero waits at the Ocean of Rings.";
const ANSWER = "The treatment keeps Zero still at the rail, so the push-in on Shot 2 pulls against it.";

const transcript = [
  { id: "u1", ts: "2026-09-14T10:00:00.000Z", role: "user", shotId: null, shotLabel: null, text: "Does Shot 2 fit the treatment?" },
  { id: "a1", ts: "2026-09-14T10:00:05.000Z", role: "assistant", shotId: null, shotLabel: null, text: ANSWER, action: "reply", roomPassId: "pass-1" },
  { id: "a2", ts: "2026-09-14T10:01:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Director recommends; you commit. The Director cannot read the project right now, so this is the scripted guidance.", action: "reply", roomPassId: null },
];
const recorded = {
  passId: "pass-1", ts: "2026-09-14T10:00:05.000Z", status: "ok", ms: 4200,
  messages: [{ role: "system", content: PACK }, { role: "user", content: "Does Shot 2 fit the treatment?" }],
  answer: ANSWER, error: null, summary: "answered from a 3100-token pack", dropped: [],
  result: { promptTokens: 3100, budgetTokens: 7528, sections: [
    { id: "capabilities", label: "CAPABILITIES (always included)", status: "whole", tokens: 600, note: null },
    { id: "treatment", label: "TREATMENT", status: "shortened", tokens: 640, note: "treatment: read 2400 of 5940 characters; the rest was left out to fit the Director's reading budget" },
  ] },
};

async function mounted(context) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    requests.push({ href, method: init.method ?? "GET" });
    assert.equal(init.method ?? "GET", "GET", "reading what the Director read never writes");
    if (href === "/api/projects/p/director/proposals") return Response.json({ proposals: [] });
    if (href === "/api/projects/p/director") return Response.json({ messages: transcript });
    if (href === "/api/projects/p/room-passes?passId=pass-1") return Response.json({ passes: [recorded] });
    throw new Error(`unexpected request ${href}`);
  });
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(async () => { await runtime.dispose(); });
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const props = { project: mkProject([]), selectedShot: null, onClearSelection() {}, onProjectUpdated() {} };
  const draw = () => runtime.render(DirectorChat, props);
  draw();
  await runtime.flushEffects();
  return { draw, requests };
}

test("an answered turn opens what the Director read: the exact prompt sections and the answer, read from its room pass", async (context) => {
  const { draw, requests } = await mounted(context);
  let tree = draw();
  const toggles = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "What the Director read");
  assert.equal(toggles.length, 1, "only the turn that made a call offers the disclosure");
  assert.equal(requests.filter((request) => request.href.includes("room-passes")).length, 0, "nothing is read until it is opened");

  await clickRendered(renderedButton(tree, "What the Director read"));
  tree = draw();
  const panel = renderedNodes(tree, (node) => node.props["aria-label"] === "What the Director read")[0];
  assert.ok(panel, "the reading is shown");
  const pres = renderedNodes(panel, (node) => node.type === "pre").map((node) => renderedText(node));
  assert.ok(pres.includes(PACK), "the project pack exactly as the Director was given it");
  assert.ok(pres.includes("Does Shot 2 fit the treatment?"), "the artist's message as sent");
  assert.ok(pres.includes(ANSWER), "the answer as it came back");
  const text = renderedText(panel).replace(/\s+/g, " ");
  assert.match(text, /Read 3100 of a 7528 ?-token budget\./, "the rendered text nodes are joined by the harness");
  assert.match(text, /TREATMENT · shortened · treatment: read 2400 of 5940 characters/);
  assert.match(text, /Project pack.*Your message.*Answer/);
  assert.deepEqual(requests.filter((request) => request.href.includes("room-passes")).map((request) => request.href), ["/api/projects/p/room-passes?passId=pass-1"]);

  await clickRendered(renderedButton(draw(), "What the Director read"));
  await clickRendered(renderedButton(draw(), "What the Director read"));
  assert.equal(requests.filter((request) => request.href.includes("room-passes")).length, 1, "a record read once is not read again");
});

/* A model answer the reply withheld because the records changed while it was written (PT1): its Room Pass was recorded
   "ok" before the change was seen, so the disclosure labels its words from the reply (review decision, 2026-11-24). */
test("an answer withheld because the records changed is labelled withheld in what the Director read", async (context) => {
  const { DIRECTOR_SOURCE_CHANGED_NOTE } = await import("@/lib/director/conversation-types");
  const withheldWords = "Keep the jetty shot wide so the water reads.";
  const rows = [
    { id: "u9", ts: "2026-11-24T10:00:00.000Z", role: "user", shotId: null, shotLabel: null, text: "Suggest how to frame the jetty." },
    { id: "a9", ts: "2026-11-24T10:00:05.000Z", role: "assistant", shotId: null, shotLabel: null, action: "reply", roomPassId: "pass-9",
      text: "The project records changed while I was answering, so I withheld that answer: it was written from the earlier records, and it stays in its recorded Room Pass. Retry this message for an answer from the current records. No production action was repeated.",
      conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, status: "completed", validation: [DIRECTOR_SOURCE_CHANGED_NOTE] } } },
  ];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    assert.equal(init.method ?? "GET", "GET");
    if (href === "/api/projects/p/director/proposals") return Response.json({ proposals: [] });
    if (href === "/api/projects/p/director") return Response.json({ messages: rows });
    if (href === "/api/projects/p/room-passes?passId=pass-9") return Response.json({ passes: [{ ...recorded, passId: "pass-9", answer: withheldWords, status: "ok" }] });
    throw new Error(`unexpected request ${href}`);
  });
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(async () => { await runtime.dispose(); });
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project: mkProject([]), selectedShot: null, onClearSelection() {}, onProjectUpdated() {} });
  draw();
  await runtime.flushEffects();
  await clickRendered(renderedButton(draw(), "What the Director read"));
  const panel = renderedNodes(draw(), (node) => node.props["aria-label"] === "What the Director read")[0];
  const text = renderedText(panel).replace(/\s+/g, " ");
  assert.match(text, /Answer, withheld/, "the withheld words are labelled withheld");
  assert.ok(renderedNodes(panel, (node) => node.type === "pre").map((node) => renderedText(node)).includes(withheldWords), "and still shown, as a check-withheld answer is");
});

test("every example the empty chat offers is answered by the Director, none is a command that does not run", async (context) => {
  context.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (String(url).endsWith("/director")) return Response.json({ messages: [] });
    throw new Error(`unexpected request ${url}`);
  });
  const { isExplicitMutationCommand, isQuestion, isRundown } = await import("@/lib/projects/director-intent");
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(async () => { await runtime.dispose(); });
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const props = { project: mkProject([]), selectedShot: null, onClearSelection() {}, onProjectUpdated() {} };
  runtime.render(DirectorChat, props);
  await runtime.flushEffects();
  const text = renderedText(runtime.render(DirectorChat, props)).replace(/\s+/g, " ");
  const examples = [...text.matchAll(/“([^”]+)”/g)].map((match) => match[1].replace(/,$/, ""));
  assert.ok(examples.length >= 3, `the empty state offers examples: ${examples}`);
  for (const example of examples) {
    assert.equal(isExplicitMutationCommand(example), false, `“${example}” would only become an unapplied recommendation`);
    assert.ok(isQuestion(example) || isRundown(example), `“${example}” is a question or a rundown the Director answers`);
  }
});
