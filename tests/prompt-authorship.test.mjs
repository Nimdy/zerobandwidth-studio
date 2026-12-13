import { test } from "node:test";
import assert from "node:assert/strict";

import {
  LTX_I2V_GUIDE_COMPILER_ID,
  LTX_I2V_GUIDE_PROFILE_ID,
  compileLtxI2vGuideV1,
  parseIssueLtxI2vPromptCandidateInput,
} from "@/lib/projects/prompt-authorship";
import * as PRESETS from "@/lib/projects/presets";

test("the LTX I2V guide compiles producer fields in one deterministic visible order", () => {
  const fields = {
    initialFraming: { mode: "text", text: "A tight medium shot uses the source pose." },
    action: { mode: "text", text: "She crosses from frame left to frame right." },
    interaction: { mode: "text", text: "Her sleeve brushes the hanging curtain." },
    performance: { mode: "not-applicable" },
    camera: { mode: "text", text: "The camera tracks beside her and ends at eye level." },
    audio: { mode: "silence" },
    atmosphere: { mode: "source-owned" },
  };

  const first = compileLtxI2vGuideV1(fields);
  const second = compileLtxI2vGuideV1(structuredClone(fields));

  assert.deepEqual(second, first);
  assert.equal(first.ok, true);
  assert.equal(first.profileId, LTX_I2V_GUIDE_PROFILE_ID);
  assert.equal(first.compilerId, LTX_I2V_GUIDE_COMPILER_ID);
  assert.equal(
    first.exactPrompt,
    [
      "A tight medium shot uses the source pose.",
      "She crosses from frame left to frame right.",
      "Her sleeve brushes the hanging curtain.",
      "The camera tracks beside her and ends at eye level.",
      "The shot is silent.",
    ].join(" "),
  );
  assert.doesNotMatch(first.exactPrompt, /source-owned|not-applicable/);
});

test("the profile fails closed when required choices are missing, unknown, or malformed", () => {
  const valid = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "She looks over her shoulder." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "source-owned" },
  };
  const malformed = [
    null,
    [],
    { ...valid, action: { mode: "not-applicable" } },
    { ...valid, camera: { mode: "automatic" } },
    { ...valid, audio: { mode: "text", text: "   " } },
    { ...valid, audio: { mode: "not-applicable", text: "hidden text" } },
    { ...valid, audio: { mode: "automatic" } },
    { ...valid, extra: "unversioned field" },
    { ...valid, interaction: { mode: "not-applicable", text: "hidden text" } },
  ];

  for (const value of malformed) {
    const result = compileLtxI2vGuideV1(value);
    assert.equal(result.ok, false, `accepted ${JSON.stringify(value)}`);
    assert.ok(result.issues.length > 0);
  }
});

test("explicit not-applicable audio preserves the exact reviewed action and camera bytes", () => {
  const action = "The man on the left turns toward the floor-embedded crystal, bends his knees and lowers into a balanced crouch on its left side. As he settles, he lifts one relaxed hand toward the crystal and pauses just short of its facets. The pale-blue and silver light-being ripples on the right at its established height above the floor, keeping its complete flowing outline and a visible dark-air gap beneath it. The crystal stays seated in the same fractured floor.";
  const camera = "The view makes a gentle pull-back from the crystal, keeping the man, crystal and complete hovering form visible.";
  const reviewedInstruction = `${action} ${camera}`;
  const fields = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: action },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "text", text: camera },
    audio: { mode: "not-applicable" },
    atmosphere: { mode: "source-owned" },
  };

  const parsed = parseIssueLtxI2vPromptCandidateInput({ fields });
  assert.deepEqual(parsed, { fields });
  const compiled = compileLtxI2vGuideV1(parsed.fields);
  assert.equal(compiled.ok, true);
  assert.equal(compiled.exactPrompt, reviewedInstruction);
  assert.equal(compiled.motionPrompt, reviewedInstruction);
  assert.equal(compiled.keyframePrompt, "");
  assert.deepEqual(compiled.fields, fields);
  assert.deepEqual(compileLtxI2vGuideV1(structuredClone(fields)), compiled);
});

test("audio text and explicit silence retain their existing compiled bytes", () => {
  const fields = {
    initialFraming: { mode: "text", text: "The source pose fills the frame." },
    action: { mode: "text", text: "He lowers his hand." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "text", text: "The view pulls back gently." },
    audio: { mode: "silence" },
    atmosphere: { mode: "text", text: "Amber light brightens gradually." },
  };
  for (const [audio, expectedAudio] of [
    [{ mode: "silence" }, "The shot is silent."],
    [{ mode: "text", text: "  Stone dust scrapes.\r\nA low hum follows.  " }, "  Stone dust scrapes.\r\nA low hum follows.  "],
  ]) {
    const sourceFields = { ...fields, audio };
    const parsed = parseIssueLtxI2vPromptCandidateInput({ fields: sourceFields });
    assert.deepEqual(parsed, { fields: sourceFields });
    const compiled = compileLtxI2vGuideV1(parsed.fields);
    assert.equal(compiled.ok, true);
    assert.equal(compiled.exactPrompt, [
      fields.initialFraming.text,
      fields.action.text,
      fields.camera.text,
      expectedAudio,
      fields.atmosphere.text,
    ].join(" "));
    assert.equal(compiled.motionPrompt, [
      fields.action.text,
      fields.camera.text,
      expectedAudio,
    ].join(" "));
    assert.equal(compiled.keyframePrompt, `${fields.initialFraming.text} ${fields.atmosphere.text}`);
    assert.deepEqual(compiled.fields, sourceFields);
  }
});

test("the guide identifies the exact invalid field and gives an actionable correction", () => {
  const valid = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "She looks over her shoulder." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "source-owned" },
  };

  const missingAction = compileLtxI2vGuideV1({
    ...valid,
    action: { mode: "text", text: "" },
  });
  assert.equal(missingAction.ok, false);
  assert.deepEqual(missingAction.issues, [{
    field: "action",
    message:
      "Required: describe what moves, its path through the frame or space, and how the action ends. Example: “She crosses frame left to right and stops at the doorway.”",
  }]);

  const emptyExactChoices = compileLtxI2vGuideV1({
    ...valid,
    camera: { mode: "text", text: "   " },
    audio: { mode: "text", text: "" },
  });
  assert.equal(emptyExactChoices.ok, false);
  assert.deepEqual(
    emptyExactChoices.issues.map((issue) => issue.field),
    ["camera", "audio"],
  );
  assert.match(emptyExactChoices.issues[0].message, /select “Static camera”/);
  assert.match(emptyExactChoices.issues[1].message, /select “Silence”/);
});

test("structurally invalid Guided state remains a candidate-level recovery error", () => {
  const result = compileLtxI2vGuideV1({ action: { mode: "text", text: "She turns." } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues, [{
    field: "candidate",
    message:
      "Guided authoring state is invalid or from an unsupported profile version. Reset the Guided fields and try again.",
  }]);
});

test("the compiler preserves supplied field bytes while making assembly visible", () => {
  const action = "  She turns once.\r\nThen she stops.  ";
  const result = compileLtxI2vGuideV1({
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: action },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "not-applicable" },
  });

  assert.equal(result.ok, true);
  assert.equal(result.fields.action.text, action);
  assert.equal(
    result.exactPrompt,
    `${action} ${PRESETS.HELD_FRAMING_PHRASE} The shot is silent.`,
  );
});

test("\"Static camera\" compiles to the phrase measured to hold a framing, never a request for stillness", () => {
  /*
   * §8r: "the camera holds its framing throughout" held FIVE TIMES IN TWELVE
   * across twenty-two clips and otherwise drifted 0.43x to 1.62x in BOTH
   * directions; a controlled replication held two in five. This field used to
   * compile to "The camera remains static.", so choosing "Static camera" gave
   * the artist a sentence that does not deliver static — and put a camera noun
   * in every guided prompt besides (§8t).
   *
   * HELD_FRAMING_PHRASE measured 0.97x (§8v). Asserted by IDENTITY against the
   * shared constant, and asserted NEGATIVELY against the stillness vocabulary,
   * so neither a reworded copy nor a relapse to asking for stillness passes.
   */
  const compiled = compileLtxI2vGuideV1({
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "She turns once." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "not-applicable" },
  });
  assert.equal(compiled.ok, true);
  assert.ok(compiled.exactPrompt.includes(PRESETS.HELD_FRAMING_PHRASE));
  assert.ok(compiled.motionPrompt.includes(PRESETS.HELD_FRAMING_PHRASE));
  for (const dead of [/remains static/i, /holds its framing/i, /locked[- ]off/i, /stays still/i]) {
    assert.doesNotMatch(compiled.exactPrompt, dead, `asking for stillness does not work: ${dead}`);
    assert.doesNotMatch(compiled.motionPrompt, dead, `asking for stillness does not work: ${dead}`);
  }
});
