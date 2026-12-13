/**
 * Nothing reaches the GPU except through the orchestrator.
 *
 * WHY THE LEASE IS NOT ENOUGH
 *
 * A caller can hold a valid heavy lease, call `prepareEngine`, and still be
 * wrong. This was proven expensively: a validation script did both, and when it
 * was killed mid-render the prompt kept executing, 24 GB stayed pinned, and the
 * Cockpit's "release stuck" control truthfully reported "nothing stuck — all
 * clean". It was right. It can only reach jobs the job ledger owns, and that
 * prompt was never a Cockpit job.
 *
 * So the lease protects the CARD, and the orchestrator protects the SYSTEM —
 * unload, free-on-terminal, settlement, and a job the UI can cancel. A submitter
 * needs both, and "I took the lease" is not a defence.
 *
 * This is the third closed set in this codebase, after UI controls and library
 * module reachability. Same shape: enumerate, classify, fail on the unclassified.
 * It is the one that matters most, because this is the action that can take the
 * machine down.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { scanComfySubmitters } from "../scripts/scan-comfy-submitters.mjs";

/**
 * @type {Record<string, { role: "ORCHESTRATED" | "SUB_ORCHESTRATOR" | "FENCED_BYPASS", why: string }>}
 *
 * ORCHESTRATED      — submits inside the app's durable job lifecycle: the job is
 *                     recorded, cancellable, and freed on terminal.
 * SUB_ORCHESTRATOR  — runs INSIDE a lease its caller already holds, and refuses
 *                     to proceed when that lease lapses.
 * FENCED_BYPASS     — knowingly skips the guardian and is unreachable. Must name
 *                     the gate AND the compensation it makes for skipping.
 *
 * There is no bucket for "a script that takes the lease". That is the mistake
 * this file exists to prevent, so it is not expressible.
 */
export const SUBMITTERS = {
  "app/api/comfy/render/variations/route.ts": {
    role: "ORCHESTRATED",
    why: "Keyframe variations fan-out, admitted through the render-stage server and recorded as jobs.",
  },
  "lib/projects/render-stage-server.ts": {
    role: "ORCHESTRATED",
    why: "The keyframe/clip render stage itself — the durable worker's own submission path, with prepareEngine, receipts and settlement.",
  },
  /*
   * `lib/continuity/handoff-server.ts` was classified SUB_ORCHESTRATOR here until
   * 2026-08-21, and its stated reason was WRONG in the dangerous direction.
   *
   * "The render-stage lease is already held by its caller" was false. The caller
   * is `prepareJourneyReference`, invoked at `render-job-server.ts:3160` inside
   * `enqueueRenderStageJob`, entered from `app/api/comfy/render/route.ts` - the
   * HTTP admission handler. `createRenderStageJob` runs 158 lines LATER, so at
   * that point there was no job row, no lease and no lock.
   *
   * This scanner could not have caught it: it sets `prepares` from the
   * `prepareEngine(` call, and that call sat BELOW an unreachable throw guarding
   * a flag that was false from the day it shipped. The closed set was being
   * satisfied by dead code, on the one file that would have entered the GPU
   * outside the ledger.
   *
   * Deleting `regroundFrame` removed `queuePrompt` from the file, so it no
   * longer matches the submitter scan and this entry had to go with it. Nothing
   * replaces it: the handoff is one ffmpeg extract now and submits nothing.
   *
   * The lesson generalises. A classification's REASON is prose that nothing
   * checks. When an entry claims a lease is held, name the line that takes it.
   */
};

/*
 * Three entries were removed on 2026-08-23 with the legacy render routes they
 * classified: the character-shot POST, the location-views POST, and the
 * character-look render POST. All three were pre-Workflow-Package lanes with no
 * client anywhere; the packaged lanes submit through render-stage-server and are
 * classified above.
 */
const ROLES = ["ORCHESTRATED", "SUB_ORCHESTRATOR", "FENCED_BYPASS"];

test("every ComfyUI submitter is classified", () => {
  const found = scanComfySubmitters();
  const known = new Set(Object.keys(SUBMITTERS));
  const unclassified = found.filter((s) => !known.has(s.file));

  assert.deepEqual(
    unclassified.map((s) => s.file),
    [],
    [
      `${unclassified.length} file(s) can submit a prompt to ComfyUI without being classified.`,
      "",
      "This is the action that can take the machine down, so it is a closed set.",
      "Holding the heavy lease is NOT sufficient and is not a bucket here: a script",
      "that took the lease still pinned 24GB and could not be cancelled, because the",
      "job was never in the ledger the UI can reach.",
      "",
      "Add each to SUBMITTERS with a role:",
      "  ORCHESTRATED     — submits inside the durable job lifecycle (recorded, cancellable, freed)",
      "  SUB_ORCHESTRATOR — runs inside a caller's lease and aborts when it lapses",
      "  FENCED_BYPASS    — knowingly skips the guardian AND is unreachable; name the gate",
      "",
      "If it is a script or a one-off, the answer is not to classify it.",
      "Teach the orchestrator to run it instead.",
    ].join("\n"),
  );
});

test("no submitter classification describes a file that no longer submits", () => {
  const found = new Set(scanComfySubmitters().map((s) => s.file));
  const stale = Object.keys(SUBMITTERS).filter((f) => !found.has(f));
  assert.deepEqual(
    stale,
    [],
    `These no longer submit to ComfyUI — delete the entry:\n${stale.join("\n")}`,
  );
});

test("orchestrated submitters actually call the guardian", () => {
  // The classification claims something checkable, so check it. A row that says
  // ORCHESTRATED while the file calls neither prepareEngine nor a lease is a
  // comment, not a guarantee.
  const byFile = new Map(scanComfySubmitters().map((s) => [s.file, s]));
  const bad = [];
  for (const [file, entry] of Object.entries(SUBMITTERS)) {
    if (!ROLES.includes(entry.role)) bad.push(`${file}: unknown role ${entry.role}`);
    if ((entry.why ?? "").trim().length < 40) bad.push(`${file}: reason too thin to act on`);
    const scan = byFile.get(file);
    if (!scan) continue;
    if (entry.role === "ORCHESTRATED" && !scan.prepares && !scan.leases) {
      bad.push(`${file}: claims ORCHESTRATED but calls neither prepareEngine nor a heavy lease`);
    }
    if (entry.role === "SUB_ORCHESTRATOR" && !scan.renewsLease && !scan.prepares) {
      bad.push(`${file}: claims SUB_ORCHESTRATOR but never renews or prepares`);
    }
  }
  assert.deepEqual(bad, [], `\n${bad.join("\n")}`);
});

test("a FENCED_BYPASS names its gate, because it is only safe while unreachable", () => {
  const problems = [];
  for (const [file, entry] of Object.entries(SUBMITTERS)) {
    if (entry.role !== "FENCED_BYPASS") continue;
    if (!/ENABLED = false|409|gate|paused|unreachable/i.test(entry.why)) {
      problems.push(`${file}: FENCED_BYPASS must name the gate that makes it unreachable`);
    }
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}`);
});

test("no script or scratch file submits to ComfyUI", () => {
  // The incident in one line. A validation script called queuePrompt directly,
  // holding a real lease — and produced a job the orchestrator did not know about
  // and no control could stop. Scripts drive the app through its ROUTES; they do
  // not reach past it to the GPU.
  const offenders = scanComfySubmitters()
    .map((s) => s.file)
    .filter((f) => f.startsWith("scripts/"));
  assert.deepEqual(
    offenders,
    [],
    [
      "A script submits directly to ComfyUI.",
      "",
      "Holding the lease does not make this safe. The orchestrator is what records",
      "the job, frees the model on terminal, and gives the UI something to cancel.",
      "A prompt outside it cannot be released by any control in the product.",
      "",
      "Drive the app through its API routes instead.",
      "",
      ...offenders,
    ].join("\n"),
  );
});
