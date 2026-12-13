/**
 * THE OWNER'S BOARD SAID "NEEDS ATTENTION" OVER A DRAFT IN HAND (2026-11-18). The timing's accepted version 3 went
 * out of date when the chamber and props changed; the Director had already written version 4 from them, and the
 * shot list only waited on it. The key status a stale accept answered by a current draft is "draft", a job that failed
 * on inputs since gone out of date is "waiting-upstream", and the reel lights only for what nothing is answering.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { planningKeyStatus } from "@/lib/projects/planning/planning-route-server";
import { planningStageNeedsAttention } from "@/lib/projects/planning/planning-card-model";

const accepted = { id: "a" };

test("a stale accept with a current newer draft reads draft; without one it reads stale", () => {
  assert.equal(planningKeyStatus({ jobs: [], current: accepted, stale: true, drafts: 1, freshDraft: true, missingInputs: [] }), "draft");
  assert.equal(planningKeyStatus({ jobs: [], current: accepted, stale: true, drafts: 1, freshDraft: false, missingInputs: [] }), "stale",
    "a draft written before the change answers nothing");
  assert.equal(planningKeyStatus({ jobs: [], current: accepted, stale: true, drafts: 0, missingInputs: [] }), "stale");
  assert.equal(planningKeyStatus({ jobs: [{ status: "queued" }], current: accepted, stale: true, drafts: 1, freshDraft: true, missingInputs: [] }), "queued");
});

test("a job that failed on inputs since gone out of date waits for them; one that failed on current inputs is failed", () => {
  assert.equal(planningKeyStatus({ jobs: [{ status: "failed" }], current: null, stale: false, drafts: 0, missingInputs: [], inputsError: true }), "waiting-upstream");
  assert.equal(planningKeyStatus({ jobs: [{ status: "failed" }], current: null, stale: false, drafts: 0, missingInputs: ["film.scenes:"] }), "waiting-upstream");
  assert.equal(planningKeyStatus({ jobs: [{ status: "failed" }], current: null, stale: false, drafts: 0, missingInputs: [], inputsError: false }), "failed");
});

const key = (status, extra = {}) => ({ status, orphaned: false, inputsError: null, ...extra });
const row = (stage, keys) => ({ stage, applicable: true, keys });

test("the reel lights on the board only for what nothing answers", () => {
  const owners = [row("film-design-angles", [key("accepted")]), row("film-scenes", [key("draft", { stale: true })]),
    row("film-shots", [key("waiting-upstream", { inputsError: "The accepted Film input film.scenes: is missing or stale." })])];
  assert.equal(planningStageNeedsAttention(owners, "board"), false, "the owner's board: version 4 in hand, the shot list waiting on it");
  const unanswered = [row("film-scenes", [key("stale", { stale: true })]), row("film-shots", [key("waiting-upstream", { inputsError: "missing" })])];
  assert.equal(planningStageNeedsAttention(unanswered, "board"), true, "out of date with nothing newer written");
  const broken = [row("film-scenes", [key("accepted")]), row("film-shots", [key("waiting-upstream", { inputsError: "The library location is gone." })])];
  assert.equal(planningStageNeedsAttention(broken, "board"), true, "broken inputs with nothing on its way");
  assert.equal(planningStageNeedsAttention([row("film-scenes", [key("stale", { orphaned: true })])], "board"), false, "an orphaned key is history");
  assert.equal(planningStageNeedsAttention(unanswered, "references"), false, "another stage's keys");
});
