import { test } from "node:test";
import assert from "node:assert/strict";
import { shotReadiness } from "@/lib/projects/shot-readiness";
import { mkProject, mkShot } from "./helpers.mjs";
test("unreviewed still readiness points to the actual creative review gate", () => {
  const shot = mkShot({ prompt: "A painted hill." });
  const result = shotReadiness(mkProject([shot]), shot);
  assert.equal(result.state, "blocked");
  assert.equal(result.code, "still-direction-required");
  assert.match(result.message, /Still.*review/i);
});
