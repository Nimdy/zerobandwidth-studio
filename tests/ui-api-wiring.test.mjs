/**
 * The UI's API calls must reach a route that answers them.
 *
 * Nothing type-checks across the api-client seam. A route can be renamed,
 * deleted, or lose a verb and every call site still compiles — `tsc` passes,
 * the build passes, and the button 404s at the producer.
 *
 * This is the fifth closed set, after UI controls, module reachability, GPU
 * submitters and skipped tests. The others catch work that runs in no path;
 * this catches a path that runs into nothing.
 *
 * It is deliberately NOT a registry of blessed calls. There is no judgement to
 * record here — either a route answers the URL with that verb or it does not —
 * so the assertion is simply that the set of broken calls is empty.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  scanApiClientCalls,
  scanComponentDirectFetches,
  scanUiApiCalls,
  UI_SOURCE_PATTERNS,
} from "../scripts/scan-ui-api-calls.mjs";

/** The Canvas surface: characters, items, locations, cast workbenches. */
const CANVAS = [
  "components/canvas-studio.tsx",
  "components/character-library.tsx",
  "components/item-library.tsx",
  "components/location-library.tsx",
  "components/cast/*.tsx",
  "components/canvas-validation-builder.tsx",
];

/** The producer surface that renders and reviews shots. */
const PRODUCTION = [
  "components/project-workspace.tsx",
  "components/storyboard/**/*.tsx",
  "components/guided/**/*.tsx",
  "components/studio/**/*.tsx",
  "components/project-render-queue.tsx",
  "components/shot-card.tsx",
  "components/storyboard-import.tsx",
  "components/scene-builder.tsx",
  "components/export-panel.tsx",
  "components/timeline-view.tsx",
];

function report(problems) {
  return [
    "UI calls that no route answers:",
    "",
    ...problems.map((p) => `  ${p.fn}  ${p.verb} ${p.url}\n    ${p.problem}`),
    "",
    "Nothing type-checks across the api-client seam, so this fails at the",
    "producer rather than in the build. Fix the route or the call.",
  ].join("\n");
}

test("every Canvas UI call reaches a route that answers it", () => {
  const { reached, problems } = scanUiApiCalls(CANVAS);
  assert.ok(reached.length > 20, `expected a real Canvas surface, saw ${reached.length} calls`);
  assert.deepEqual(problems, [], report(problems));
});

test("every production UI call reaches a route that answers it", () => {
  const { reached, problems } = scanUiApiCalls(PRODUCTION);
  assert.ok(reached.length > 10, `expected a real production surface, saw ${reached.length} calls`);
  assert.deepEqual(problems, [], report(problems));
});

test("every discovered UI source and browser dependency is wiring-checked without an allowlist", () => {
  const { files, calls, problems } = scanUiApiCalls(UI_SOURCE_PATTERNS);
  assert.ok(files.includes("components/use-render-verbs.ts"), "TypeScript hooks belong to the same check");
  assert.ok(files.includes("app/system/page.tsx"), "inline page controls belong to the same check");
  assert.ok(calls.length > 200, "the complete request inventory must be read");
  assert.deepEqual(problems, [], report(problems));
});

test("a component's OWN fetch is checked, not just the api-client's", () => {
  /*
   * The scanner's contract said "the api-client is the only seam between the
   * browser and the route tree" and it was false: 21 component files call
   * `fetch("/api/...")` directly. It read only lib/api-client.ts, so those calls
   * resolved against nothing and a whole route stayed invisible to the closed set.
   */
  const direct = scanComponentDirectFetches(["components/studio/*.tsx"]);
  const setup = direct.find((call) => call.url === "/api/studio/setup-proposal");
  assert.ok(setup, `the setup route's direct fetch must be seen: ${JSON.stringify(direct)}`);
  assert.equal(setup.verb, "POST", "and with its real verb, not a defaulted GET");

  /* And it must RESOLVE, which is the half that catches a rename. */
  const { problems } = scanUiApiCalls(["components/studio/*.tsx"]);
  assert.deepEqual(problems, [], report(problems));
});

test("the scanner recognises every export form Next.js accepts", () => {
  // Its first version reported 14 broken calls, all false: the reference routes
  // use `export const POST = handlers.ISSUE`, a form it did not know. A guard
  // that cries wolf gets ignored, and an ignored guard is worse than none — so
  // this pins that all three forms are understood.
  const calls = scanApiClientCalls();
  assert.ok(calls.length > 100, "the api-client should issue many calls");

  const { problems } = scanUiApiCalls(["components/cast/*.tsx"]);
  assert.deepEqual(
    problems,
    [],
    "the cast workbenches call routes that export their verb as a const — "
      + "if these report broken, the scanner has regressed, not the routes",
  );
});
