/**
 * A FILM STYLE ACCEPTED WITH A REASON REACHES THE BOARD (2026-11-16). The board write re-derives the style contract; the
 * refusals the artist already acknowledged at acceptance must not stop it, and anything else must.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmStyleRefusalsStanding } from "@/lib/projects/planning/film-style-acknowledged";

const refusals = [{ code: "S7", message: "The contract's light asks for wet, bloom." }, { code: "S6", message: "The film look names violet, cyan and amber." }];
const findings = [{ severity: "block", code: "S7", path: "style", message: "bloom" }, { severity: "block", code: "S6", path: "style", message: "hues" }, { severity: "report", code: "NEG", path: "x", message: "y" }];

test("the refusals the artist acknowledged at acceptance no longer stop the board write", () => {
  assert.deepEqual(filmStyleRefusalsStanding(refusals, { decisionId: "acknowledged: just moving forward", findings }), []);
});

test("without an acknowledgement, or for a block the version never recorded, the refusal still stands", () => {
  assert.deepEqual(filmStyleRefusalsStanding(refusals, { decisionId: null, findings }).map((row) => row.code), ["S7", "S6"]);
  assert.deepEqual(filmStyleRefusalsStanding(refusals, { decisionId: "choice:B", findings }).map((row) => row.code), ["S7", "S6"]);
  assert.deepEqual(filmStyleRefusalsStanding([...refusals, { code: "S9", message: "new" }], { decisionId: "acknowledged: ok", findings }).map((row) => row.code), ["S9"]);
  assert.deepEqual(filmStyleRefusalsStanding([{ code: "CAST", message: "cast" }], { decisionId: "acknowledged: ok", findings: [{ severity: "block", code: "CAST" }] }).map((row) => row.code), ["CAST"], "a cast refusal is never acknowledged");
});
