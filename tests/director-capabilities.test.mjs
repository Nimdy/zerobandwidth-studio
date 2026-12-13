import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectInventions,
  mapComplaint,
  renderActions,
  capabilityVocabularyText,
  REAL_KNOB_KEYS,
} from "@/lib/director/capabilities";

// ── detectInventions: catch fabricated config, pass real prose ────────────────

test("detectInventions flags the exact hallucinations the brain produced", () => {
  const bad = "Re-render shot 03 with face-anchors: true and eye-orientation: strict enabled.";
  const hits = detectInventions(bad);
  assert.ok(hits.some((h) => h.includes("face-anchor")), "should flag face-anchors");
  assert.ok(hits.some((h) => h.includes("eye-orientation")), "should flag eye-orientation");
});

test("detectInventions flags invented compound knobs with config-literal values", () => {
  assert.ok(detectInventions("set motion-lock: true").length > 0);
  assert.ok(detectInventions("apply color-clamp: high").length > 0);
  assert.ok(detectInventions("`identity-strength: 0.9`").length > 0);
});

test("detectInventions catches camelCase evasion (the prompt steers the model there)", () => {
  assert.ok(detectInventions("set faceAnchor: true").length > 0);
  assert.ok(detectInventions("eyeOrientation: strict").some((h) => h.toLowerCase().includes("eyeorientation")));
});

test("the observed artistAccepted false record survives only with its supplied value", () => {
  const supplied = { artistAccepted: [false] };
  const observed = "The pitch is still in draft status with `artistAccepted: false`.";
  assert.notDeepEqual(detectInventions(observed), [], "an absent context retains the existing setting guard");
  assert.deepEqual(detectInventions(observed, supplied), [], "the exact truthful field from the saved reply is permitted");
  for (const text of ["artistAccepted: true", '"artistAccepted": true', "ARTISTACCEPTED = TRUE;", "artistAccepted: 'false'", 'artistAccepted: "false"']) {
    assert.ok(detectInventions(text, supplied).length > 0, `the supplied boolean false does not permit ${text}`);
  }
  for (const text of ['"artistAccepted": false,', "ARTISTACCEPTED = FALSE;", "`artistAccepted: false`."]) {
    assert.deepEqual(detectInventions(text, supplied), [], "case and punctuation do not change the actual boolean value");
  }
  assert.ok(detectInventions("artistAccepted: false; artistAccepted: true", supplied).length > 0,
    "one matching mention cannot excuse a contradictory second mention");
  assert.notDeepEqual(detectInventions(observed, {}), []);
});

test("supplied record strings, numbers and null retain their types and override ordinary knob permission", () => {
  const supplied = { status: ["draft"], remainingNewRuns: [0], chosen: [null], steps: [20] };
  for (const text of ['status: "draft"', "status: draft.", "remainingNewRuns: 0", "chosen: null", "steps: 20"]) {
    assert.deepEqual(detectInventions(text, supplied), [], text);
  }
  for (const text of ['status: "accepted"', 'remainingNewRuns: "0"', "remainingNewRuns: 1", "chosen: false", 'chosen: "null"', "steps: 21"]) {
    assert.ok(detectInventions(text, supplied).length > 0, text);
  }
  assert.deepEqual(detectInventions("steps: 21"), [], "the empty-context behavior of existing real knobs is preserved");
});

test("supplying real project values does not permit an unrelated invented application setting", () => {
  const supplied = { artistAccepted: [false], status: ["draft"] };
  for (const text of ["artistAccepted: false; faceAnchor: true", "artistAccepted: false; eyeOrientation: strict", "artistAccepted: false; face-anchors: true"]) {
    const hits = detectInventions(text, supplied);
    assert.ok(hits.some(hit => /face.?anchor|eye.?orientation/i.test(hit)), text);
    assert.ok(!hits.some(hit => hit.includes("artistAccepted")), "only the actual invented field is refused");
  }
});

test("detectInventions does NOT flag real hyphenated engine/template terms as invented", () => {
  // These are REAL_TERMS — a legit reply naming them must survive.
  assert.deepEqual(detectInventions("switch keyframeEngine to qwen-edit: on the identity path"), []);
  assert.deepEqual(detectInventions("z-image: none of the fixes apply here"), []);
  /*
   * WAS `wan-ti2v: none`, and that assertion was encoding the rot it should
   * have caught. WAN TI2V is DELETED, not paused (AGENTS.md section 10), so a
   * reply asserting it as a setting is exactly the fabrication this guard
   * exists to stop. Replaced with a lane that actually ships.
   */
  assert.deepEqual(detectInventions("motion engine ltx25-i2v-two-stage: none active"), []);
  assert.notDeepEqual(
    detectInventions("motion engine wan-ti2v: none active"), [],
    "a deleted lane asserted as a setting must be caught, not whitelisted",
  );
});

test("detectInventions does NOT flag real knobs or normal prose", () => {
  // Real knobs are whitelisted even though they look like key:value.
  assert.deepEqual(detectInventions("raise steps to 20 and set cfg: 4"), []);
  assert.deepEqual(detectInventions("strength_model: 0.5 is the distill default"), []);
  // Finding-style prose must never trip the guard.
  assert.deepEqual(
    detectInventions("Fix: re-render the keyframe. why: the seed drew bad eyes. Run `npm run doctor`."),
    [],
  );
  assert.deepEqual(detectInventions("Everything is clean — next step is the motion pass."), []);
});

test("every REAL_KNOB_KEYS entry survives the detector as a key:value", () => {
  for (const k of REAL_KNOB_KEYS) {
    assert.deepEqual(detectInventions(`${k}: 4`), [], `${k} should be allowed`);
  }
});

// ── mapComplaint: deterministic complaint → fail-closed inspection ───────────

test("'shot 03 eyes look horrible' classifies the issue but prescribes no quality fix", () => {
  const m = mapComplaint("shot 03 eyes look horrible");
  assert.equal(m.region, "eyes");
  assert.deepEqual(m.actions.map((a) => a.key), [
    "inspect-generation-evidence",
    "inspect-declared-inputs",
  ]);
  assert.deepEqual(detectInventions(renderActions(m.actions)), []);
});

test("complaint mapping covers the common failure regions", () => {
  assert.equal(mapComplaint("the face looks like a different person").issue, "identity / face");
  assert.equal(mapComplaint("it's all blurry and soft").issue, "sharpness / detail");
  assert.equal(mapComplaint("looks like a cartoon").issue, "cartoon / not photoreal");
  assert.equal(mapComplaint("the color keeps flickering between takes").issue, "color / grade");
  assert.equal(mapComplaint("her hands have extra fingers").issue, "hands / anatomy");
  assert.equal(mapComplaint("the lips don't match the vocals").issue, "lips / mouth sync");
  assert.equal(mapComplaint("there's text baked into the frame").issue, "on-screen text");
});

test("color complaint recommends evidence inspection, not ColorTransfer or a hidden mutation", () => {
  const m = mapComplaint("bad color drift");
  assert.deepEqual(m.actions.map((a) => a.key), [
    "inspect-generation-evidence",
    "inspect-declared-inputs",
  ]);
  assert.doesNotMatch(renderActions(m.actions), /ColorTransfer|continuity\s*=\s*journey/i);
});

test("unmatched complaint yields no actions (never invents)", () => {
  const m = mapComplaint("make it more epic please");
  assert.equal(m.actions.length, 0);
  assert.equal(m.issue, null);
});

test("mapComplaint dedups actions across overlapping rules", () => {
  // 'blurry face' matches both identity and sharpness rules.
  const m = mapComplaint("the face is blurry");
  const keys = m.actions.map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length, "no duplicate actions");
});

test("the advisor menu contains no unvalidated quality-changing promise", () => {
  const text = capabilityVocabularyText();
  assert.match(text, /advisor-only inspections/i);
  assert.doesNotMatch(text, /lock(s|ed)? identity|more steps|crisper|photoreal|ColorTransfer|eval-gate/i);
});

// ── capability vocabulary is self-consistent (no invented tokens) ─────────────

test("the capability menu itself contains no invented config", () => {
  assert.deepEqual(detectInventions(capabilityVocabularyText()), []);
});

test("a reply naming an invented setting is withheld, not shown", async () => {
  // The guardrail is only worth anything if the route acts on it. This asserts
  // the two branches exist and that the WITHHELD branch does not fall through to
  // showing the text anyway — the failure mode of a check whose result is
  // computed and then ignored.
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(
    new URL("../app/api/director/chat/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /const hits = brainText \? detectInventions\(brainText\) : \[\]/);
  assert.match(route, /if \(invented\.length\) \{/, "there must be a withheld branch");
  /* A wrong count is withheld too, as a wrong count, not as a setting (coordinator, 2026-11-24). */
  assert.match(route, /\} else if \(wrongCounts\.length\) \{/, "there must be a withheld branch for a wrong count");
  assert.match(
    route,
    /\} else if \(brainText\) \{/,
    "showing the prose must be the ELSE of withholding it, not an independent branch",
  );
  // The ledger records what the producer was shown; a withheld reply logged as
  // delivered would make the transcript a record of something that never happened.
  assert.match(route, /brainText && !invented\.length && !wrongCounts\.length \? /);
  assert.match(route, /WITHHELD/);
});

/**
 * THE GUARD HAD STARTED REFUSING THE TRUTH.
 *
 * `detectInventions` exists because the 4B brain invents knobs -- "face-anchors:
 * true", "eyeOrientation: strict" -- and a producer who acts on one is chasing
 * a ghost. A single hit WITHHOLDS THE WHOLE REPLY, which is the right severity
 * and also why the allowlist rotting is expensive.
 *
 * It had rotted. Measured on 2026-08-30, every one of these real terms was
 * flagged as fabricated: identity_anchor, identity_self, motion_mean,
 * dead_seconds, face_motion_mean, hostPeakMb, ltxKeyframeStrength,
 * durationSeconds, ltx25-i2v-two-stage (the DEFAULT lane), and
 * qwen-image-edit-2511-project-keyframe. So the Director could not answer "did
 * that face hold?" at all -- the moment it quoted a real number it went silent.
 *
 * Meanwhile it still whitelisted wan22-ti2v-5b, wan22-s2v, wan-ti2v, wan-s2v,
 * lipsync, ltx-water, ltx-deblur, z-image-pose, z-image-inpaint and journey --
 * every one DELETED per AGENTS.md section 10. It was blind to the most likely
 * hallucination of all: a lane that used to exist.
 */
const CAP = await import("@/lib/director/capabilities");

test("the vocabulary the Director is GIVEN survives its own guard", async () => {
  /*
   * The property that matters: anything the grounding pack can hand the model
   * must be sayable back. Otherwise widening the pack silences the Director.
   */
  for (const line of [
    "identity_anchor: 0.55", "identity_self: 0.5479", "motion_mean: 8.53",
    "face_motion_mean: 12.73", "dead_seconds: 0", "color_spread: 3.07",
    "hostPeakMb: 40960", "vramPeakMb: 25388",
    "ltxKeyframeStrength: 0.95", "ltxRenderBudgetId: upscaled-2x",
    "durationSeconds: 16", "shotSize: wide", "castExcluded: true",
    "sketchMedium: graphite", "renderQuality: draft",
  ]) {
    assert.deepEqual(
      CAP.detectInventions(line), [],
      `"${line}" is real vocabulary and must not be withheld as a fabrication`,
    );
  }
});

test("every offered lane id is sayable, derived rather than typed", async () => {
  /*
   * `ltx25-i2v-two-stage` -- the default -- was missing from the hand-written
   * list and was being refused. The ids come from LTX_PACKAGE_IDS now, so a new
   * package cannot be flagged as a fabrication the day it ships.
   */
  const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");
  for (const id of LTX_PACKAGE_IDS) {
    assert.deepEqual(CAP.detectInventions(`${id}: 2`), [], `${id} is a real lane`);
  }
  assert.deepEqual(CAP.detectInventions("qwen-image-edit-2511-project-keyframe: 2"), []);
});

test("it still catches the fabrications it was written for", async () => {
  for (const line of [
    "face-anchors: true",
    "eyeOrientation: strict",
    "identity-lock: on",
    "face-framing: enabled",
  ]) {
    assert.notDeepEqual(
      CAP.detectInventions(line), [],
      `"${line}" is a fabricated knob and must still be caught`,
    );
  }
});

test("a DELETED lane asserted as a setting is now caught, where it used to be whitelisted", async () => {
  /*
   * The improvement from dropping the WAN and lipsync terms. A bare word like
   * `lipsync` is still not catchable -- the key patterns only match compound or
   * camelCase keys, which was true before this change too -- but the knob-shaped
   * assertion, which is the realistic hallucination, now fails closed.
   */
  for (const line of ["wan22-ti2v-5b: enabled", "wan-s2v: on", "ltx-water: true", "z-image-pose: enabled"]) {
    assert.notDeepEqual(
      CAP.detectInventions(line), [],
      `"${line}" names a DELETED lane and must not be whitelisted`,
    );
  }
});

test("the measurement columns match the live telemetry schema, so this cannot rot quietly", async () => {
  /*
   * The allowlist is hand-written and the schema is not. This reads the real
   * `telemetry_clip_metrics` DDL and asserts every measurement column is
   * sayable -- so a new column arrives allowlisted or the test says which one
   * is missing. That is what turns "it rotted for months" into "it failed on
   * the commit that changed it".
   */
  const { readFileSync } = await import("node:fs");
  const schema = readFileSync(new URL("../lib/server/sqlite.ts", import.meta.url), "utf8");
  /*
   * Anchored to the NEXT `CREATE TABLE`, because a lazy `[\s\S]*?` to a closing
   * paren ran past this table's end and picked up `file_size`,
   * `exists_on_disk` and `scene_number` from a neighbour -- then reported them
   * as missing from an allowlist they never belonged in.
   */
  const start = schema.indexOf("CREATE TABLE IF NOT EXISTS telemetry_clip_metrics");
  assert.notEqual(start, -1, "the telemetry_clip_metrics DDL must be findable");
  const next = schema.indexOf("CREATE TABLE", start + 20);
  const ddl = schema.slice(start, next === -1 ? schema.length : next);

  const measurements = [...ddl.matchAll(/^\s*([a-z_]+)\s+(?:REAL|INTEGER)\b/gm)]
    .map((hit) => hit[1])
    .filter((column) => !["id", "frames", "fps", "seconds", "width", "height"].includes(column));
  assert.ok(measurements.length >= 6, `expected several measurement columns, saw ${measurements.length}`);

  const missing = measurements.filter((column) => CAP.detectInventions(`${column}: 0.5`).length > 0);
  assert.deepEqual(
    missing, [],
    `these telemetry columns would be withheld as fabrications: ${missing.join(", ")}. `
    + "Add them to REAL_KNOB_KEYS in lib/director/capabilities.ts.",
  );
});
