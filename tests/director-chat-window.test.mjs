/**
 * A BOUNDED CHAT (owner, 2026-11-20: "only so much... dont want the browser crashing"). The Director's conversation on
 * a long film runs to hundreds of messages with full cards; the chat shows the newest DIRECTOR_CHAT_WINDOW and adds that
 * many per press, in the actual DirectorChat. HTTP is intercepted; every request is a read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

const transcript = Array.from({ length: 100 }, (_, at) => ({ id: `m${at}`, ts: new Date(Date.UTC(2026, 10, 20, 0, 0, at)).toISOString(),
  role: at % 2 ? "assistant" : "user", shotId: null, shotLabel: null, text: `Message number ${at}.`, ...(at % 2 ? { action: "reply", roomPassId: null } : {}) }));

test("the chat shows the newest messages and adds earlier ones a window at a time", async (context) => {
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    assert.equal(init.method ?? "GET", "GET");
    const href = String(url);
    if (href === "/api/projects/p/director/proposals") return Response.json({ proposals: [] });
    if (href.startsWith("/api/projects/p/director")) return Response.json({ messages: transcript });
    throw new Error(`unexpected request ${href}`);
  });
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(async () => { await runtime.dispose(); });
  const { DirectorChat, DIRECTOR_CHAT_WINDOW } = await runtime.load("@/components/director-chat");
  const props = { project: mkProject([]), selectedShot: null, onClearSelection() {}, onProjectUpdated() {} };
  const draw = () => runtime.render(DirectorChat, props);
  draw(); await runtime.flushEffects();
  const shown = (tree) => transcript.filter((message) => renderedText(tree).includes(message.text)).map((message) => Number(message.id.slice(1)));
  const earlier = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props?.["data-chat-earlier"] === "conversation")[0];
  let tree = draw();
  assert.equal(DIRECTOR_CHAT_WINDOW, 40);
  assert.deepEqual(shown(tree), Array.from({ length: 40 }, (_, at) => 60 + at), "the newest forty");
  assert.match(renderedText(earlier(tree)), /Show\s+40\s+earlier of\s+60/);
  await clickRendered(earlier(tree)); tree = draw();
  assert.equal(shown(tree).length, 80);
  assert.match(renderedText(earlier(tree)), /Show\s+20\s+earlier of\s+20/);
  await clickRendered(earlier(tree)); tree = draw();
  assert.equal(shown(tree).length, 100);
  assert.equal(earlier(tree), undefined, "nothing left to show");
});
