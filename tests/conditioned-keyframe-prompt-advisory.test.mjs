/**
 * The conditioned lane supplies WHO. The prompt has to supply THAT THEY ARE THERE.
 *
 * MEASURED 2026-08-24, and it cost a full render. `qwen-image-edit-2511-project-keyframe`
 * binds the producer's `rawPrompt` VERBATIM, replacing the template's own default --
 * and that default is exactly the shape the graph expects:
 *
 *   "Preserve the exact person's identity and appearance from image 1.
 *    Show the same person in a side profile view."
 *
 * A Shot prompted "a neon-lit shoreline at night, an analog synth altar on the wet
 * sand, cinematic" rendered precisely that: a correct, empty beach, from the only
 * lane that declares a character. Image 1 was bound and conditioning; nothing in the
 * text asked for a person, so none appeared.
 *
 * The app already knew the answer -- it is a string in the template -- and did not
 * say it. That is the same shape as six of the eleven defects in the 2026-08-23
 * validation run.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

const { projectKeyframeConditionedEligibility, conditionedPromptOmitsPerson } =
  await import("@/lib/projects/project-keyframe-conditioned-policy");

test("a scene-only prompt is advised, and the exact prompt that failed is caught", () => {
  const failed =
    "a neon-lit shoreline at night, glowing green and magenta surf, an analog synth"
    + " altar standing on the wet sand, calm steady expression, cinematic";
  assert.equal(
    conditionedPromptOmitsPerson(failed),
    true,
    "the prompt that rendered an empty beach must be caught",
  );
});

test("any human reference at all clears it — this advises, it does not dictate phrasing", () => {
  for (const ok of [
    "Show the same person from image 1 standing on a neon shoreline",
    "she walks along the waterline past the synth altar",
    "the woman stands on wet sand, neon surf behind her",
    "a close portrait against glowing green water",
    "he sits at the analog synth altar",
  ]) {
    assert.equal(
      conditionedPromptOmitsPerson(ok),
      false,
      `must not advise on: ${ok}`,
    );
  }
});

test("an empty prompt is not advised — it has its own blocker", () => {
  /*
   * Advising "your prompt omits a person" about a prompt that omits everything
   * would stack a wording note on top of a real emptiness problem.
   */
  assert.equal(conditionedPromptOmitsPerson(""), false);
  assert.equal(conditionedPromptOmitsPerson("   "), false);
});

test("an advisory NEVER blocks, and is silent while a real blocker stands", () => {
  /*
   * The whole distinction. A blocker means the Recipe cannot represent the Shot;
   * an advisory means it can, but the result will surprise. If an advisory ever
   * refuses, it is a blocker wearing a softer name and the producer has lost the
   * ability to overrule it.
   */
  // Shaped to satisfy isValidCharacterSourceArtifact exactly: the id must be
  // `sha256:<hash>`, the ref must resolve, and it must name the managed view it
  // was selected from. A looser fixture fails on "source-artifact" and this test
  // would then be asserting nothing about advisories at all.
  const sha = "a".repeat(64);
  const source = {
    artifactId: `sha256:${sha}`,
    artifactSha256: sha,
    ref: { filename: "a.png", subfolder: "", type: "output" },
    byteLength: 10,
    selectedFrom: { kind: "managed-view", view: "headshot" },
    selectedAt: "2026-08-24T00:00:00.000Z",
  };
  const character = {
    name: "Bandwidth",
    description: "late 20s woman",
    image: { filename: "a.png", subfolder: "", type: "output" },
    sourceArtifact: source,
  };
  const project = {
    id: "p1",
    shots: [],
    castDescriptors: { c1: character },
    sceneLooks: {},
  };
  const scenePrompt = "a neon shoreline at night, an analog synth altar on wet sand";

  const clean = projectKeyframeConditionedEligibility(project, {
    id: "s1", castMemberIds: ["c1"], prompt: scenePrompt, includeCharacter: true,
  });
  assert.equal(clean.eligible, true, "the advisory must not make the Shot ineligible");
  assert.deepEqual(clean.advisories.map((a) => a.code), ["prompt-omits-person"]);

  // Now add a real blocker. The advisory must fall silent rather than pile on.
  const blocked = projectKeyframeConditionedEligibility(project, {
    id: "s1", castMemberIds: ["c1"], prompt: scenePrompt, includeCharacter: true,
    cameraMove: "push-in",
  });
  assert.equal(blocked.eligible, false);
  assert.ok(blocked.blockers.some((b) => b.code === "camera-move"));
  assert.deepEqual(
    blocked.advisories,
    [],
    "wording advice on top of a refusal is noise stacked on a real problem",
  );
});

test("the omits-person advisory renders ABOVE the buttons it is warning about", async () => {
  /*
   * The block's own comment has always said "Shown BEFORE the button, never as
   * a disabled state" -- and it was not. It sat after BOTH keyframe buttons in
   * the JSX, so the warning that exists to prevent one specific wasted render
   * appeared underneath the button that starts it.
   *
   * It cost a render the day it was found: a cast Shot carrying a hash-bound
   * character, prompted "A bare concrete room lit by one window, nobody in it",
   * rendered exactly that. Image 1 was bound the whole time; the text never
   * asked for a person.
   *
   * Asserted by ORDER in the source rather than by the sentence, because the
   * sentence is what was wrong.
   */
  const fs = await import("node:fs/promises");
  const source = await fs.readFile(
    new URL("../components/shot-card.tsx", import.meta.url),
    "utf8",
  );
  const advisory = source.indexOf("conditionedKeyframeEligibility.advisories.map");
  const conditionedButton = source.indexOf('"Run conditioned Qwen candidate"');
  const plainButton = source.indexOf('"Composition plate (no character)"');

  assert.ok(advisory > 0 && conditionedButton > 0 && plainButton > 0, "anchors must exist");
  assert.ok(
    advisory < conditionedButton,
    "the advisory must render before the conditioned keyframe button",
  );
  assert.ok(
    advisory < plainButton,
    "and before the plain keyframe button",
  );
});
