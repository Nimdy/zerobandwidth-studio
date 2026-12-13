/**
 * The render-attempt instrument must record the prompt for the stage it ran.
 *
 * A sheet-pinned Shot carries TWO prompts and one field cannot serve both:
 * `Shot.prompt` is the KEYFRAME text, `Shot.motionPrompt` is the CLIP text.
 * `recordRenderAttemptSnapshot` wrote `prompt_raw: shot.prompt` unconditionally,
 * so every CLIP attempt recorded the keyframe's text as its raw prompt.
 *
 * WHY THAT MATTERS RATHER THAN BEING UNTIDY
 *
 * This is the instrument the project reaches for when asking why two renders
 * differ, and the sibling-diff analysis in the same module reads
 * `prompt_compiled ?? prompt_raw`. Two clips whose motion prompts differ would
 * be recorded with identical raw prompts, so the honest answer to "what changed"
 * became invisible in the one place built to answer it.
 *
 * Confirmed in the live ledger before the fix: on clip attempts the stored
 * `prompt_raw` was the room description while `prompt_compiled` carried the
 * composed motion text -- two different prompts, one of them the wrong stage's.
 *
 * Asserted on the SOURCE because the writer is a fire-and-forget side effect
 * with no return value, and a hermetic run has no clip job to observe. The
 * assertion is therefore about the branch existing and using the lane's own
 * resolver, not about a row.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

test("a clip attempt records the clip's prompt, not the keyframe's", async () => {
  const source = stripComments(
    await fs.readFile(path.join(process.cwd(), "lib/qa/intelligence.ts"), "utf8"),
  );

  assert.match(
    source,
    /prompt_raw:\s*job\.stage === "clip"\s*\?\s*resolvedLtxMotionPrompt\(shot\)\s*:\s*shot\.prompt/,
    "prompt_raw must branch on the stage that actually ran",
  );
  assert.doesNotMatch(
    source,
    /prompt_raw:\s*shot\.prompt,/,
    "the unconditional keyframe-text write must not return",
  );
});

test("it uses the lane's own resolver rather than a second opinion", async () => {
  /*
   * `resolvedLtxMotionPrompt` falls back to `shot.prompt` for legacy Shots that
   * never had a motion prompt -- which is most stored Shots, because the panel
   * could not set the second field until 2026-08-18. Re-implementing that
   * fallback here would be a second definition of the same rule, free to drift
   * from the one the render lane uses.
   */
  const source = await fs.readFile(
    path.join(process.cwd(), "lib/qa/intelligence.ts"),
    "utf8",
  );
  assert.match(
    stripComments(source),
    /import \{ resolvedLtxMotionPrompt \} from "@\/lib\/projects\/ltx-reference-snapshot"/,
    "the resolver must be imported from the lane, not redefined",
  );

  const { resolvedLtxMotionPrompt } = await import(
    "@/lib/projects/ltx-reference-snapshot"
  );
  assert.equal(
    resolvedLtxMotionPrompt({ prompt: "keyframe text", motionPrompt: "clip text" }),
    "clip text",
    "a shot with both prompts must resolve to the clip text",
  );
  assert.equal(
    resolvedLtxMotionPrompt({ prompt: "keyframe text", motionPrompt: null }),
    "keyframe text",
    "a legacy shot with no motion prompt must still resolve to something submittable",
  );
  assert.equal(
    resolvedLtxMotionPrompt({ prompt: "keyframe text", motionPrompt: "   " }),
    "keyframe text",
    "whitespace is not a motion prompt",
  );
});
