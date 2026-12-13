import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-poll-indeterminate-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const { pollPromptToTerminal } = await import("@/lib/projects/render-poll-server");
const { getProject } = await import("@/lib/projects/store");

async function resetProject() {
  const shot = {
    ...mkShot({ id: "shot-1", status: "rendering", stage: "clip" }),
    promptId: "reference-run",
  };
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({
      projects: [mkProject([shot], { id: "poll-project", slug: "poll-project" })],
      __itemsMigrated: true,
    }),
  );
}

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("persist:false returns an indeterminate observation without failing the shot after unknowns", async () => {
  await resetProject();
  const result = await pollPromptToTerminal(
    "poll-project",
    "shot-1",
    "reference-run",
    {
      trackingPromptId: "reference-run",
      persist: false,
      intervalMs: 0,
      maxMs: 10_000,
      confirmStop: async () => {
        throw new Error("stop confirmation should not run");
      },
      readStatus: async () => ({
        phase: "unknown",
        output: null,
        error: null,
        queuePosition: -1,
      }),
    },
  );

  assert.deepEqual(result, {
    phase: "indeterminate",
    output: null,
    error: "Lost track of render.",
  });
  const shot = (await getProject("poll-project")).shots[0];
  assert.equal(shot.status, "rendering");
  assert.equal(shot.stage, "clip");
  assert.equal(shot.promptId, "reference-run");
});

test("persist:false timeout neither cancels ComfyUI nor mutates the shot", async () => {
  await resetProject();
  const result = await pollPromptToTerminal(
    "poll-project",
    "shot-1",
    "reference-run",
    {
      trackingPromptId: "reference-run",
      persist: false,
      intervalMs: 0,
      maxMs: 0,
      confirmStop: async () => {
        throw new Error("stop confirmation should not run");
      },
      readStatus: async () => ({
        phase: "queued",
        output: null,
        error: null,
        queuePosition: 1,
      }),
    },
  );

  assert.deepEqual(result, {
    phase: "indeterminate",
    output: null,
    error: "Render timed out.",
  });
  const shot = (await getProject("poll-project")).shots[0];
  assert.equal(shot.status, "rendering");
  assert.equal(shot.stage, "clip");
  assert.equal(shot.promptId, "reference-run");
});

/*
 * THE LOST-PROMPT HOOK'S BOUNDARY (2026-09-26). The shot clip lane counts a
 * prompt ComfyUI lost through `acceptedAbsence`; the poller decides WHICH reads
 * reach it. Break-tested: calling the hook from the transport catch fails the
 * first test (a ComfyUI that is down would count); letting a hook throw escape
 * fails the second (the poll would reject instead of polling on).
 */
test("a read that throws never reaches the lost-prompt hook; every read that answers does, with its phase", async () => {
  await resetProject();
  const reads = [
    () => Promise.reject(new Error("Cannot reach ComfyUI at http://127.0.0.1:8188. Is it running?")),
    () => Promise.reject(new Error("Cannot reach ComfyUI at http://127.0.0.1:8188. Is it running?")),
    () => Promise.resolve({ phase: "rendering", output: null, error: null, queuePosition: 0 }),
    () => Promise.resolve({ phase: "unknown", output: null, error: null, queuePosition: -1 }),
  ];
  const seen = [];
  const result = await pollPromptToTerminal("poll-project", "shot-1", "reference-run", {
    trackingPromptId: "reference-run",
    persist: false,
    intervalMs: 0,
    maxMs: 10_000,
    confirmStop: async () => {
      throw new Error("stop confirmation should not run");
    },
    readStatus: () => reads.shift()(),
    acceptedAbsence: async (promptId, phase) => {
      seen.push(`${promptId}:${phase}`);
      return phase === "unknown" ? { state: "lost", error: "lost, by the hook" } : { state: "continue" };
    },
  });
  assert.deepEqual(seen, ["reference-run:rendering", "reference-run:unknown"], "the two unreachable reads were never offered");
  assert.deepEqual(result, { phase: "failed", output: null, error: "lost, by the hook" });
  const shot = (await getProject("poll-project")).shots[0];
  assert.equal(shot.status, "rendering", "persist:false: the caller settles the shot, not the poller");
});

test("a lost-prompt hook that throws is read as continue: the poll goes on to its own limit", async () => {
  await resetProject();
  let asked = 0;
  const result = await pollPromptToTerminal("poll-project", "shot-1", "reference-run", {
    trackingPromptId: "reference-run",
    persist: false,
    intervalMs: 0,
    maxMs: 10_000,
    confirmStop: async () => {
      throw new Error("stop confirmation should not run");
    },
    readStatus: async () => ({ phase: "unknown", output: null, error: null, queuePosition: -1 }),
    acceptedAbsence: async () => {
      asked += 1;
      throw new Error("the hook broke");
    },
  });
  assert.equal(asked, 41, "asked on every read, the 41st included");
  assert.deepEqual(result, { phase: "indeterminate", output: null, error: "Lost track of render." });
});
