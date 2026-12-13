/**
 * A CURRENT DRAFT ANSWERS AN OUT-OF-DATE ACCEPT (owner's film, 2026-11-18). After the chamber was accepted the props'
 * accepted version 1 was out of date and the Director had already written version 2 from the new chamber; the card
 * said "The props is out of date · Update the props", which would have thrown version 2 away. The draft in hand is
 * the step; only a key whose every draft is also out of date asks to be written again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmNextStep } from "@/lib/director/film-next-step";

const SHA = "c".repeat(64);
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const stages = () => [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("c")]),
  row("film-design-place", [accepted("pa", { key: "ltx-2-5-chamber" })], true),
  row("film-design-props", [key({ status: "stale", acceptedId: "props-1", acceptedVersion: 1, stale: true, draftIds: ["props-2"] })]),
  row("film-design-angles", [key({ status: "waiting-upstream" })]), row("film-scenes", [key({ status: "stale", acceptedId: "sc", acceptedVersion: 3, stale: true })])];
const question = { binding: { messageId: "q", projectId: "film-p", stage: "film-design-props", key: "", artifactId: "props-2", artifactVersion: 2, contentSha: SHA, inputsSha: SHA },
  options: [], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"] };
const CONTENT = { props: [{ id: "rusted-sconce", kind: "object", phrase: "heavy iron wall mount with steady practical illumination", sizeAnchor: "wall-mounted", allowedPlaceIds: ["ltx-2-5-chamber"], maxShare: 0.4, nearHead: "never" }] };

test("an out-of-date accept with a current draft shows the draft to read and accept, never Update", () => {
  const view = filmNextStep({ stages: stages(), question, questionContent: CONTENT, tab: "references", placeNames: { "ltx-2-5-chamber": "LTX 2.5 Chamber" }, staleDrafts: [] });
  assert.equal(view.phase, "review");
  assert.equal(view.title, "The props in your film");
  assert.deepEqual(view.primary.action, { kind: "director-accept" });
  assert.match(view.lines.join("\n"), /heavy iron wall mount/);
});

test("when the draft is out of date too, the step is still to write it again", () => {
  const view = filmNextStep({ stages: stages(), question: null, tab: "references", staleDrafts: [{ id: "props-2", changed: ["film.design.place:ltx-2-5-chamber"] }] });
  assert.equal(view.phase, "out-of-date");
  assert.match(view.primary.label, /^Update the props/);
});
