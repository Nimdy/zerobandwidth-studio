/**
 * THE GLASS BOX'S "MARK AS HISTORY" PRESS.
 *
 * Offered only on the recovered (info) form of the telemetry dead-letter finding, behind a confirmation that names
 * the site, its count and its last failure, says the counter's record is kept and that a new failure brings the
 * finding back, and posts exactly the count and last failure the finding showed, so the route can refuse a stale
 * press. The route's own guards are in tests/telemetry-dead-letter-history.test.mjs.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

mock.module("react-dom", { namedExports: { createPortal: (children) => children } });

const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").trim();
const SITE = "ltx-semantic-worker.project-clip-metrics";
const LAST = "2026-11-11T14:37:51.820Z";

function finding(overrides = {}) {
  return {
    id: "dead-letters-recovered",
    kind: "finding",
    severity: "info",
    projectId: null,
    shotId: null,
    sceneNumber: null,
    title: "1 historical telemetry write failure(s), none since 2026-11-11",
    thought: "Telemetry has written successfully since the most recent recorded failure.",
    evidence: [`${SITE} ×1 · last=${LAST}: UNIQUE constraint failed: telemetry_artifacts.render_attempt_id`],
    recommendation: "Read the site name and confirm that path has run since.",
    where: "system",
    action: { type: "acknowledge-dead-letters", sites: [{ site: SITE, count: 1, lastAt: LAST }] },
    status: "open",
    reward: null,
    rewardNote: null,
    createdAt: LAST,
    updatedAt: LAST,
    ...overrides,
  };
}

function globals(context) {
  const saved = new Map();
  for (const [name, value] of Object.entries({ EventSource: class { close() {} }, document: { body: {} }, localStorage: { getItem: () => null, setItem() {} } })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  context.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
}

async function card(context) {
  globals(context);
  const runtime = await componentRuntime({ clientModules: ["@/components/director/director-badge"] });
  context.after(() => runtime.dispose());
  const { FindingCard } = await runtime.load("@/components/director/director-badge");
  const calls = { acknowledged: 0 };
  const draw = (f) => runtime.render(FindingCard, { f, onFeedback() {}, onAcknowledged: () => { calls.acknowledged += 1; } });
  return { draw, calls };
}

const pressFor = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === `Mark ${SITE} as history`);
const confirmationFor = (tree) => renderedNodes(tree, (node) => node.props["aria-label"] === `Confirm marking ${SITE} as history`);

test("Mark as history is offered on the recovered finding, confirms the site, count and last failure, and posts exactly what the finding showed", async (context) => {
  const { draw, calls } = await card(context);
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", headers: init.headers, body: JSON.parse(init.body) });
    return Response.json({ ok: true, site: SITE, acknowledgement: { count: 1, lastAt: LAST, acknowledgedAt: "2026-11-23T12:00:00.000Z" }, alreadyAcknowledged: false });
  });

  let tree = draw(finding());
  assert.equal(pressFor(tree).length, 1, "one press for the one recovered site");
  assert.doesNotMatch(flat(tree), /recommendation · acknowledge-dead-letters/, "the press replaces the advisor's action label");
  await clickRendered(pressFor(tree)[0]);
  assert.deepEqual(requests, [], "the first press only asks");

  tree = draw(finding());
  const [confirmation] = confirmationFor(tree);
  assert.ok(confirmation, "a confirmation opens");
  const words = flat(confirmation);
  assert.ok(words.includes(SITE), "it names the site");
  assert.match(words, /failed 1 time\(s\)/, "it names the count");
  assert.ok(words.includes(LAST), "it names the last failure");
  assert.match(words, /The counter is not changed: its record of these failures is kept/);
  assert.match(words, /added to a kept history/);
  assert.match(words, /A new failure at this site brings the finding back/);

  await clickRendered(renderedButton(tree, "Cancel"));
  tree = draw(finding());
  assert.equal(confirmationFor(tree).length, 0, "Cancel closes it");
  assert.deepEqual(requests, [], "and sends nothing");

  await clickRendered(pressFor(tree)[0]);
  await clickRendered(renderedButton(draw(finding()), "Mark as history"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/system/telemetry-dead-letters");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers["content-type"], "application/json");
  assert.deepEqual(requests[0].body, { action: "acknowledge", site: SITE, count: 1, lastAt: LAST });
  assert.equal(calls.acknowledged, 1, "after it records, the badge re-runs the flight check");
  assert.equal(confirmationFor(draw(finding())).length, 0);
});

test("no Mark as history press on a dead-letter finding that is not recovered, even when its row carries the action", async (context) => {
  const { draw } = await card(context);
  context.mock.method(globalThis, "fetch", async () => assert.fail("nothing is sent"));
  for (const severity of ["warn", "block"]) {
    const tree = draw(finding({ severity }));
    assert.equal(pressFor(tree).length, 0, `a ${severity} dead letter may be current and is never offered as history`);
    assert.doesNotMatch(flat(tree), /Mark as history/);
  }
  assert.equal(pressFor(draw(finding({ action: null }))).length, 0, "a recovered row with no sites offers nothing");
  const other = draw(finding({ action: { type: "clear-stale-inflight", shots: [] } }));
  assert.equal(pressFor(other).length, 0);
  assert.match(flat(other), /recommendation · clear-stale-inflight/, "other actions keep their advisor label");
});

test("a refused Mark as history shows the route's words and does not re-check", async (context) => {
  const { draw, calls } = await card(context);
  const refusal = `The counter for ${SITE} now reads ×2, last 2026-11-23T09:00:00.000Z, not the ×1, last ${LAST} you read: it changed after the finding was shown. Nothing was acknowledged; run the flight check and read it again.`;
  context.mock.method(globalThis, "fetch", async () => Response.json({ error: refusal }, { status: 409 }));
  await clickRendered(pressFor(draw(finding()))[0]);
  await clickRendered(renderedButton(draw(finding()), "Mark as history"));
  const tree = draw(finding());
  assert.ok(flat(confirmationFor(tree)[0]).includes(refusal), "the refusal is shown in its own words");
  assert.equal(calls.acknowledged, 0, "nothing was recorded, so nothing re-checks");
});
