/**
 * WHAT BOTH LANES SHARE FOR "COMFYUI LOST AN ACCEPTED PROMPT" (2026-09-26).
 *
 * `lib/projects/accepted-prompt-absence.ts` holds what both GPU lanes share
 * (the constants, the durable count, the lost sentence): the Workflow Package
 * lane (per claim, since 2026-09-05) and the shot clip lane (per poll, since
 * this change). `acceptedPromptAbsenceAfter` is the shot clip lane's verdict
 * only; the Workflow Package lane clears on active alone, and a terminal read
 * there leaves the count. These drive the pure parts directly; the lanes
 * themselves are driven in tests/workflow-package-job-server.test.mjs and
 * tests/ltx-reference-settlement-replay.test.mjs.
 *
 * The one case no lane test covered before: an INDETERMINATE observation
 * neither counts nor clears. The Workflow Package lane's own comment used to
 * say "any observation that is not absent clears the count", which the code
 * never did, and a test named after that sentence only exercised `active`
 * (renamed for what it tests, 2026-09-26).
 *
 * Break-tested 2026-09-26: dropping the span from the verdict fails "the span
 * is the binding rule"; treating indeterminate as absent fails "indeterminate
 * neither counts nor clears"; dropping the Workflow Package kind from
 * `executionLostReason` fails "a Run lost on either lane".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const absence = await import("@/lib/projects/accepted-prompt-absence");

const T0 = "2026-09-26T18:15:42.000Z";
const at = (ms) => new Date(Date.parse(T0) + ms).toISOString();

test("the first absent read starts a count of one, stamped when it was read", () => {
  const step = absence.stepAcceptedPromptAbsence(null, T0);
  assert.deepEqual(step.absence, { contractVersion: 1, streak: 1, firstObservedAt: T0, lastObservedAt: T0 });
  assert.equal(step.spanMs, 0);
  assert.equal(step.lost, false);
});

test("the span is the binding rule: three reads are not enough inside 45 s, and 45 s is not enough under three reads", () => {
  let previous = null;
  for (const ms of [0, 20_000]) previous = absence.stepAcceptedPromptAbsence(previous, at(ms)).absence;
  const early = absence.stepAcceptedPromptAbsence(previous, at(44_999));
  assert.equal(early.absence.streak, 3);
  assert.equal(early.lost, false, "three reads over 44.999 s");
  const onTime = absence.stepAcceptedPromptAbsence(previous, at(45_000));
  assert.equal(onTime.lost, true, "three reads over 45 s");

  const twoReads = absence.stepAcceptedPromptAbsence(absence.stepAcceptedPromptAbsence(null, T0).absence, at(90_000));
  assert.equal(twoReads.absence.streak, 2);
  assert.equal(twoReads.lost, false, "two reads a minute and a half apart are still two reads");
  assert.equal(absence.ACCEPTED_PROMPT_ABSENCE_TOLERANCE, 3);
  assert.equal(absence.ACCEPTED_PROMPT_ABSENCE_MIN_SPAN_MS, 45_000);
});

test("active and terminal clear the count; indeterminate neither counts nor clears; absent counts", () => {
  const previous = { contractVersion: 1, streak: 4, firstObservedAt: T0, lastObservedAt: at(12_000) };
  assert.deepEqual(absence.acceptedPromptAbsenceAfter(previous, "active", at(15_000)), { kind: "clear" });
  assert.deepEqual(absence.acceptedPromptAbsenceAfter(previous, "terminal", at(15_000)), { kind: "clear" });
  assert.deepEqual(
    absence.acceptedPromptAbsenceAfter(previous, "indeterminate", at(15_000)),
    { kind: "unchanged" },
    "not knowing is evidence of nothing, either way",
  );
  const counted = absence.acceptedPromptAbsenceAfter(previous, "absent", at(45_000));
  assert.equal(counted.kind, "counted");
  assert.deepEqual(counted.absence, { contractVersion: 1, streak: 5, firstObservedAt: T0, lastObservedAt: at(45_000) });
  assert.equal(counted.lost, true);
});

test("a stored count parses whichever lane wrote it, and anything else reads as none", () => {
  const stored = { contractVersion: 1, streak: 2, firstObservedAt: T0, lastObservedAt: at(30_000) };
  assert.deepEqual(absence.parseAcceptedPromptAbsence(stored), stored);
  assert.deepEqual(absence.parseAcceptedPromptAbsence({ ...stored, extra: true }), stored, "extra keys are ignored");
  for (const bad of [null, undefined, "x", [], { ...stored, contractVersion: 2 }, { ...stored, streak: 0 }, { ...stored, streak: 1.5 }, { ...stored, firstObservedAt: " " }, { ...stored, lastObservedAt: 7 }]) {
    assert.equal(absence.parseAcceptedPromptAbsence(bad), null, JSON.stringify(bad));
  }
});

test("the lost sentence is the one both lanes write, and the shot advice names the memory readings", () => {
  const step = absence.stepAcceptedPromptAbsence({ contractVersion: 1, streak: 2, firstObservedAt: T0, lastObservedAt: at(20_000) }, at(52_000));
  assert.equal(
    absence.acceptedPromptLostReason(step, "Render the item again."),
    "ComfyUI holds neither the accepted prompt nor a history for it across 3 checks over 52s; the render is lost "
      + "(a ComfyUI restart loses every prompt it had accepted). Render the item again.",
  );
  assert.match(absence.lostRenderMemoryAdvice(null), /^Before rendering the shot again, read this Run's memory telemetry \(context_json\.gpu: preSubmitMemAvailableMb - minMemAvailableMb on the DGX Spark\)/);
  assert.match(absence.lostRenderMemoryAdvice({ preSubmitMemAvailableMb: 61_000, minMemAvailableMb: null }), /read this Run's memory telemetry/, "half a reading is not quoted");
  assert.equal(
    absence.lostRenderMemoryAdvice({ preSubmitMemAvailableMb: 61_000, minMemAvailableMb: 1_000 }),
    "Read this before rendering the shot again: MemAvailable fell from 61000 MB before submission to 1000 MB while it was in flight (60000 MB), "
      + "and a ComfyUI that was OOM-killed will be killed again by the same shot under the same memory mode.",
  );
});

test("a Run lost on either lane carries its lost reason; any other Run carries none", () => {
  const lostReason = "ComfyUI holds neither the accepted prompt nor a history for it ...";
  assert.equal(absence.executionLostReason({ status: "failed", lastError: lostReason, result: { executionLost: { status: "execution-lost" } } }), lostReason, "the shot clip lane");
  assert.equal(
    absence.executionLostReason({ status: "failed", lastError: lostReason, result: { workflowPackageTerminalIntent: { contractVersion: 1, status: "failed", kind: "execution-lost", reason: lostReason } } }),
    lostReason,
    "the Workflow Package lane",
  );
  assert.equal(absence.executionLostReason({ status: "failed", lastError: "", result: { executionLost: {} } }), "ComfyUI lost the accepted prompt.");
  assert.equal(absence.executionLostReason({ status: "failed", lastError: "LTX reference output quarantined: x", result: { templateParity: { status: "failed" } } }), null, "an ordinary failure");
  assert.equal(absence.executionLostReason({ status: "failed", lastError: "x", result: { workflowPackageTerminalIntent: { kind: "guardian-refused" } } }), null, "a guardian refusal is not a loss");
  assert.equal(absence.executionLostReason({ status: "stopped", lastError: "x", result: { executionLost: {} } }), null, "only a failed Run");
  assert.equal(absence.executionLostReason({ status: "failed", lastError: "x", result: null }), null);
});
