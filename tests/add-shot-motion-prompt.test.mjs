/**
 * A shot created with a clip prompt keeps it.
 *
 * `motionPrompt` was a real Shot field, in the PATCH allowlist, and absent from
 * `AddShotInput`. So a caller could send it at creation, receive 201, and find
 * the field null -- the success status reading as confirmation of something that
 * did not happen.
 *
 * MEASURED COST, 2026-08-25: nine scripted shots all lost it. Every clip then
 * rendered with the KEYFRAME prompt, which on the conditioned lane begins
 * "Preserve the exact person's identity and appearance from image 1" -- so the
 * model was handed a keyframe instruction as its video direction, the joint-audio
 * graph narrated it aloud, and no motion direction reached any take. The producer
 * found it by LISTENING to a clip; no test, scanner or review had.
 *
 * This is the same defect `durationSeconds` / `fps` / `width` / `height` were
 * added to fix, recorded in AddShotInput's own comment: "A creation route that
 * quietly rewrites its input is worse than one that rejects it."
 */

import { test } from "node:test";
import assert from "node:assert/strict";

const { validateAddShotInput, validateShotPatch } = await import("@/lib/projects/validate");
const { PROMPT_TEXT_MAX_LENGTH } = await import("@/lib/projects/prompt-text");

test("the creation input accepts a clip prompt", () => {
  assert.equal(
    validateAddShotInput({ label: "s", motionPrompt: "she walks toward camera" }),
    null,
  );
});

test("it is validated by the same rules the other text fields use", () => {
  /*
   * Asserting the LIMIT, so a future edit that widens the field has to widen it
   * deliberately -- and asserting it is the SAME limit the Shot PATCH applies
   * (#151). Creation refused a clip prompt over 2,000 characters while the
   * next edit accepted 8,000, so text the edit form takes was refused at
   * creation.
   */
  const longest = "x".repeat(PROMPT_TEXT_MAX_LENGTH);
  assert.equal(validateShotPatch({ motionPrompt: longest }), null, "the PATCH accepts the prompt limit");
  assert.equal(validateAddShotInput({ motionPrompt: longest }), null, "so creation accepts the same text");
  assert.match(
    validateAddShotInput({ motionPrompt: `${longest}x` }) ?? "",
    new RegExp(`at most ${PROMPT_TEXT_MAX_LENGTH} characters`),
  );
});

test("absent stays absent, and blank is not a value", async () => {
  /*
   * null and "" are DIFFERENT intents: `resolvedLtxMotionPrompt` reads null as
   * "fall back to the keyframe prompt" and an empty string as a choice. A
   * whitespace-only submission is the former, not the latter.
   */
  const { readFile } = await import("node:fs/promises");
  const store = (await readFile("lib/projects/store.ts", "utf8"))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.match(
    store,
    /const motionPrompt = input\.motionPrompt\?\.trim\(\) \? input\.motionPrompt : null;/,
    "blank or whitespace must become null, not an empty-string choice",
  );
  assert.match(
    store,
    /\n\s*prompt,\n\s*motionPrompt,\n/,
    "and the created Shot must actually carry it -- accepting a field without writing it is the original bug",
  );
});
