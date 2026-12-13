/**
 * BASIC SETUP, AGAINST THE RUNNING SERVER.
 *
 * Two things are being proven, and the second is the one that matters.
 *
 * It has to WORK: a producer's sentence comes back as a filled-in creation
 * draft, and a brain that is offline or slow returns their draft untouched with
 * a sentence rather than a broken screen.
 *
 * And it has to be UNABLE TO CREATE ANYTHING. The owner asked for a Director
 * that helps set a project up "asking for validation from the user before
 * creating or doing other things", and that is the whole reason this needs no
 * change to the advisory fence: the route proposes, the producer confirms
 * through the same POST /api/projects the Advanced form uses. So the test
 * counts projects either side of a proposal.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { api, post, cleanupLiveProjects, requireStack } from "./harness.mjs";
import { STYLE_CATALOG } from "@/lib/projects/style-catalog";
import { MAX_VIDEO_SECONDS } from "@/lib/projects/presets";

after(async () => {
  await cleanupLiveProjects();
});

async function projectIds() {
  const res = await api("/api/projects");
  assert.equal(res.status, 200, `GET /api/projects -> ${res.status}`);
  return (res.body?.projects ?? []).map((project) => project.id).sort();
}

test("a proposal fills a draft and CREATES NOTHING", async () => {
  await requireStack();
  const before = await projectIds();

  const res = await post("/api/studio/setup-proposal", {
    message:
      "A three minute night piece. One figure moving through a wet city, cold light "
      + "against one warm lamp. Nobody speaks and nobody else appears.",
  }, { timeoutMs: 90_000 });

  assert.equal(res.status, 200, `-> ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
  const proposal = res.body?.proposal;
  assert.ok(proposal, "a proposal must come back even when the brain is down");

  /* The frame is never the brain's to choose. */
  assert.equal(proposal.draft.aspect, "16:9");

  /* Whatever it proposed must be a value the product actually offers. */
  assert.ok(
    !proposal.draft.styleCatalogId
      || STYLE_CATALOG.some((entry) => entry.id === proposal.draft.styleCatalogId),
    `proposed a look the catalog does not have: ${proposal.draft.styleCatalogId}`,
  );
  assert.ok(
    proposal.draft.targetSeconds >= 15 && proposal.draft.targetSeconds <= MAX_VIDEO_SECONDS,
    `runtime out of range: ${proposal.draft.targetSeconds}`,
  );
  assert.ok(["none", "single", "ensemble"].includes(proposal.draft.castPolicy));

  assert.deepEqual(await projectIds(), before, "THE PROPOSAL MUST NOT HAVE CREATED A PROJECT");
});

test("an empty message is refused, and a bad draft does not break the route", async () => {
  await requireStack();
  const empty = await post("/api/studio/setup-proposal", { message: "   " });
  assert.equal(empty.status, 400);
  assert.match(String(empty.body?.error ?? ""), /say what you want to make/i);

  /*
   * The client's current form state arrives from a browser and is parsed
   * through the same clamp as the model's reply -- it is not trusted for being
   * ours. A draft carrying a look that does not exist must not come back.
   */
  const hostile = await post("/api/studio/setup-proposal", {
    message: "Keep it short.",
    draft: { name: "x", aspect: "9:16", styleCatalogId: "neon-dreamscape", targetSeconds: 99999 },
  }, { timeoutMs: 90_000 });
  assert.equal(hostile.status, 200);
  assert.equal(hostile.body?.proposal?.draft?.aspect, "16:9");
  assert.ok(
    !hostile.body?.proposal?.draft?.styleCatalogId
      || STYLE_CATALOG.some((e) => e.id === hostile.body.proposal.draft.styleCatalogId),
    "an invented look from the CLIENT must not survive either",
  );
  assert.ok(hostile.body?.proposal?.draft?.targetSeconds <= MAX_VIDEO_SECONDS);
});
