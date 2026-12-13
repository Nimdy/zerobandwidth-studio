import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}
const read = async (p) => fs.readFile(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * A QUEUED SHOT MUST LOOK QUEUED, INCLUDING WORK THIS TAB DID NOT START.
 *
 * The board polled only shots the CLIENT already believed were rendering, which
 * it learned from the response to its own click. Anything queued elsewhere -- a
 * second tab, a batch, a direct API call -- was invisible until a full reload.
 * A producer who queued several keyframes saw idle-looking cards and reasonably
 * concluded the queue was broken; the ledger had them queued the whole time.
 */
test("the board reconciles against the job ledger, not just its own clicks", async () => {
  const workspace = stripComments(await read("components/artist-workspace.tsx"));
  assert.match(workspace, /getProjectActiveWork\(project\.id\)/);
  // It must refetch when the ledger knows something the client does not...
  assert.match(workspace, /const unseen = active\.some/);
  // ...and when the client is still spinning on something the ledger finished.
  assert.match(workspace, /const stale = \[\.\.\.known\]\.some/);
  assert.match(workspace, /fetchProject\(project\.id\)/);
});

test("the active-work projection promises no queue position", async () => {
  /*
   * Nothing computes an ordinal: `statusForRenderJob` answers -1 for every
   * pre-run state and `statusForWorkflowPackageJob` answers -1/0. A number the
   * app cannot compute is worse than an honest "waiting".
   */
  const route = stripComments(
    await read("app/api/projects/[projectId]/active-work/route.ts"),
  );
  assert.match(route, /listActiveGpuJobs\(\)/);
  assert.match(route, /job\.projectId === projectId/, "scoped to the project");
  assert.doesNotMatch(route, /queuePosition|position|ordinal/i);
});

test("a queued shot renders a waiting panel, never another shot's progress", async () => {
  const card = stripComments(await read("components/shot-card.tsx"));
  assert.match(card, /const isQueuedNotStarted = shot\.status === "queued"/);
  assert.match(card, /isQueuedNotStarted && shot\.stage === "keyframe"/);
  assert.match(card, /isQueuedNotStarted && shot\.stage === "clip"/);
  // RenderProgress streams the unfiltered global relay, so it must be gated on
  // this shot actually running.
  assert.match(card, /isActivelyRendering && shot\.stage === "keyframe"/);
  assert.match(card, /isActivelyRendering && shot\.stage === "clip"/);
});

/*
 * "GPU IS FREE" IS AN ASSERTION, AND IT MUST NOT COME FROM A FAILED QUESTION.
 *
 * `renderQueueSnapshot` merges the ledger with the raw ComfyUI queue, and the
 * raw probe was `.catch(() => [])`. A ComfyUI that was unreachable, slow or
 * restarting therefore produced an empty list indistinguishable from a genuinely
 * idle one -- and the panel a producer reads before starting a heavy render said
 * "empty; no guarded work, GPU is free". Observed 2026-08-26 with ComfyUI mid-
 * render: the GPU widget showed "queue 1 / rendering / node #13" while the work
 * queue beside it claimed the card was free.
 *
 * "I could not ask" is not "nothing is running", and on a 32GB card that
 * difference is how two heavy models end up resident at once.
 */
test("an unreachable ComfyUI is reported as unknown, never as an idle GPU", async () => {
  const admin = stripComments(await read("lib/projects/queue-admin.ts"));

  // The probe's failure is CAPTURED rather than swallowed into an empty list.
  assert.doesNotMatch(
    admin,
    /queueEntries\(\)\.catch\(\(\) => \[\]\)/,
    "the raw-queue probe must not collapse a failure into an empty queue",
  );
  assert.match(admin, /comfyReachable = false/, "a failed probe must record that it failed");
  assert.match(admin, /return \{ items, comfyReachable \};/, "and the snapshot must carry it");

  const monitor = stripComments(await read("components/monitor.tsx"));
  // Actual loading, failed GET and successful-empty rendering is exercised by
  // inspection-pages-behavior. A queue read is not a VRAM-residency measurement.
  assert.match(monitor, /comfyReachable === false/);
  assert.match(monitor, /GPU state is unknown/);
  assert.doesNotMatch(monitor, /GPU is free/);
});

/*
 * THE STOP SWITCH SAYS WHAT IT DID (2026-09-05).
 *
 * The popover's ✕ awaited its POST, dropped the row from its own list and said
 * nothing. A refused stop, a cockpit that did not answer, and a stop the worker
 * had not settled yet all looked identical, and the next 4 s poll put the row
 * back as "running". The owner: "clicking doesn't do [anything]". The same call from
 * a shell stopped the job in six seconds, so the switch was honest about
 * nothing. Now the ledger carries the request, the row reads "stopping", and
 * every outcome is written under the list.
 */
test("a stop asked for from the popover is visible, and the switch reports every outcome", async () => {
  const admin = stripComments(await read("lib/projects/queue-admin.ts"));
  assert.match(admin, /stopRequested\?: boolean;/, "the queue row carries the request");
  assert.match(admin, /stopRequested: job\.stopRequested/, "read from the ledger, not from the click");

  const monitor = stripComments(await read("components/monitor.tsx"));
  assert.doesNotMatch(
    monitor,
    /prev\.filter\(\(i\) => \(i\.jobId \?\? i\.promptId\) !== key\)/,
    "a killed row is never dropped from the list on the strength of a request; the ledger owns its status",
  );
  assert.match(monitor, /"stopping" : row\.status/, "a stop-requested row reads stopping");
  assert.match(monitor, /stop requested · \$\{row\.kind\}/, "a request that landed says so");
  assert.match(monitor, /stop refused: /, "a refusal says so, with the reason");
  assert.match(monitor, /stop failed: the Studio did not answer/, "a Studio that did not answer says so");
  assert.match(monitor, /nothing to stop: /, "an item already gone says so");
  assert.match(monitor, /disabled=\{busy === \(row\.jobId \?\? row\.promptId\) \|\| row\.stopRequested === true\}/, "the switch is off once a stop is pending");
});
