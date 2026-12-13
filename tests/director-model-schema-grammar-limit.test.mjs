/**
 * THE 35B'S GRAMMAR CONVERTER HAS A REPETITION LIMIT (r15 journey, 2026-11-30): llama.cpp turned a JSON-schema
 * `maxLength: 4000` into a grammar it could not parse ("Failed to initialize samplers: failed to parse grammar"), so the
 * still proposal never reached the model live while every stubbed test passed. Measured on the live 35B: a string bound of
 * 1500 compiles, 2000 does not. No schema the Director sends a model may carry a length or item bound above 1500.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const LIMIT = 1500;
function bounds(schema, at = "$", out = []) {
  if (!schema || typeof schema !== "object") return out;
  for (const key of ["maxLength", "maxItems", "minLength", "minItems"]) if (typeof schema[key] === "number" && schema[key] > LIMIT) out.push(`${at}.${key}=${schema[key]}`);
  for (const [key, value] of Object.entries(schema)) if (value && typeof value === "object") bounds(value, `${at}.${key}`, out);
  return out;
}

test("every Director model schema keeps its length and item bounds within the grammar converter's measured limit", async () => {
  const still = await import("@/lib/director/still-proposal");
  const intent = await import("@/lib/director/semantic-shot-intent");
  const motionCheck = await import("@/lib/director/motion-draft-check");
  const motionReply = await import("@/lib/director/motion-proposal");
  const schemas = {
    stillDraft: still.DIRECTOR_STILL_PROPOSAL_SCHEMA, stillVerify: still.DIRECTOR_STILL_PROPOSAL_VERIFY_SCHEMA,
    semantic: intent.DIRECTOR_SEMANTIC_SCHEMA, semanticNoShots: intent.directorSemanticSchema(false),
    motionVerify: motionCheck.DIRECTOR_MOTION_VERIFY_SCHEMA, motionDraft: motionCheck.directorMotionDraftSchemaFor(null, null),
    motionReply: motionReply.DIRECTOR_MOTION_REPLY_SCHEMA, motionDraftReply: motionReply.DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA,
  };
  const over = Object.entries(schemas).flatMap(([name, schema]) => bounds(schema, name));
  assert.deepEqual(over, [], `bounds above ${LIMIT} make the 35B refuse the grammar: ${over.join(", ")}`);
});
