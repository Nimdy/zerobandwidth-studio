import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import {
  developerFixtureUnavailableResponse,
  developerQualificationFixturesEnabled,
  guardDeveloperFixtureHandler,
} from "@/lib/qualification/developer-fixture-capability";

test("machine-bound qualification fixtures fail closed outside explicit dev/test capability", async () => {
  assert.equal(developerQualificationFixturesEnabled({}), false);
  assert.equal(developerQualificationFixturesEnabled({ COCKPIT_DEV_FIXTURES: "0", NODE_TEST_CONTEXT: "child-v8" }), false);
  assert.equal(developerQualificationFixturesEnabled({ COCKPIT_DEV_FIXTURES: "1" }), true);
  assert.equal(developerQualificationFixturesEnabled({ NODE_TEST_CONTEXT: "child-v8" }), true);

  const response = developerFixtureUnavailableResponse({});
  assert.equal(response?.status, 404);
  assert.deepEqual(await response.json(), {
    error: "Developer qualification fixtures are not installed or enabled.",
    code: "developer_fixtures_disabled",
  });
});

test("the route guard returns 404 without invoking fixture code", async () => {
  const previous = process.env.COCKPIT_DEV_FIXTURES;
  process.env.COCKPIT_DEV_FIXTURES = "0";
  let invoked = false;
  try {
    const guarded = guardDeveloperFixtureHandler(async () => {
      invoked = true;
      return Response.json({ ok: true });
    });
    const response = await guarded();
    assert.equal(response.status, 404);
    assert.equal(invoked, false);
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_DEV_FIXTURES;
    else process.env.COCKPIT_DEV_FIXTURES = previous;
  }
});

test("the templates page publishes no qualification link at all", () => {
  /*
   * REPLACED 2026-08-23. This asserted the link was fenced behind the fixture
   * flag. The link is gone: /qualifications/camera does not exist -- those pages
   * went with the camera_qualification_* tables on 2026-08-21 -- so fencing a
   * dead href only hid it until someone set COCKPIT_DEV_FIXTURES.
   *
   * Asserted as an absence deliberately, and it is the right shape here: the
   * property IS that nothing points at a route with no page behind it.
   *
   * RULE 8, walked into while writing this: the deletion left a comment in the
   * page explaining WHY the link went, and that comment names the route. A
   * doesNotMatch over raw source flags the note recording the fix. Strip
   * comments first -- this is the sixth time this trap has fired on this repo.
   */
  const source = fs.readFileSync(new URL("../app/templates/page.tsx", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(
    source,
    /qualifications\/camera/,
    "the templates page must not link a route that has no page",
  );
  assert.doesNotMatch(
    source,
    /Open developer fixtures/,
    "and must not advertise the section that carried it",
  );
});

test("the fixture capability survives the link that used to be its only visible use", () => {
  /*
   * Deleting the section must not take the capability with it: it still gates
   * CanvasValidationBuilder in ArtistWorkspace, which is mounted and real.
   */
  const workspace = fs.readFileSync(new URL("../components/artist-workspace.tsx", import.meta.url), "utf8");
  assert.match(workspace, /developerFixturesEnabled && <CanvasValidationBuilder/);
  const page = fs.readFileSync(new URL("../app/projects/[projectId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /developerQualificationFixturesEnabled\(\)/);
});

/*
 * "qualification pages terminate with notFound when fixture capability is
 * absent" was retired on 2026-08-23. It read app/qualifications/camera/page.tsx
 * and its [experimentId] child, asserting each called
 * developerQualificationFixturesEnabled() and notFound(). Both pages went with
 * the camera_qualification_* tables on 2026-08-21, and the loop has iterated an
 * empty array and passed ever since.
 *
 * The capability itself keeps its assertions in the test above, which reads a
 * page that still exists.
 */
