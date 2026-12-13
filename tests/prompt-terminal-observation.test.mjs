import { test } from "node:test";
import assert from "node:assert/strict";

const { observePromptForTerminalSettlement } = await import(
  "@/lib/projects/prompt-terminal-observation"
);

test("one absence is re-observed before terminal settlement", async () => {
  const observations = [{ state: "absent" }, { state: "active", phase: "rendering" }];
  let waits = 0;
  const result = await observePromptForTerminalSettlement("prompt", {
    observe: async () => observations.shift(),
    wait: async () => { waits += 1; },
  });
  assert.deepEqual(result, { state: "active", phase: "rendering" });
  assert.equal(waits, 1);
});

test("stable double absence is positive terminal authority", async () => {
  let reads = 0;
  const result = await observePromptForTerminalSettlement("prompt", {
    observe: async () => { reads += 1; return { state: "absent" }; },
    wait: async () => undefined,
  });
  assert.equal(result.state, "absent");
  assert.equal(reads, 2);
});

test("active, terminal, and indeterminate observations return without delay", async () => {
  for (const observation of [
    { state: "active", phase: "queued" },
    { state: "terminal", status: { phase: "failed", output: null, error: "x", queuePosition: -1 } },
    { state: "indeterminate", error: "offline" },
  ]) {
    let waits = 0;
    const result = await observePromptForTerminalSettlement("prompt", {
      observe: async () => observation,
      wait: async () => { waits += 1; },
    });
    assert.deepEqual(result, observation);
    assert.equal(waits, 0);
  }
});
