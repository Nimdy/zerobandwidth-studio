import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { comfyMonitorLabels, comfySwitchWord } from "@/lib/system/monitor-status";

test("idle Comfy is idle, not unknown, once the queue snapshot is reachable", () => {
  assert.deepEqual(
    comfyMonitorLabels({ queue: 0, rendering: false, comfyReachable: true }),
    { queue: "0", status: "idle" },
  );
  assert.deepEqual(
    comfyMonitorLabels({ queue: null, rendering: false, comfyReachable: true }),
    { queue: "0", status: "idle" },
  );
});

test("unreachable Comfy is not reported as unknown idle", () => {
  assert.deepEqual(
    comfyMonitorLabels({ queue: null, rendering: false, comfyReachable: false }),
    { queue: "unreachable", status: "unreachable" },
  );
});

/* Break-tested 2026-11-23 on the Spark: ignoring `switching` in comfyMonitorLabels fails this test. */
test("a ComfyUI the guardian is restarting, starting or stopping is said as that, not as unreachable, and claims no queue it did not read (2026-11-23)", () => {
  assert.deepEqual(
    comfyMonitorLabels({ queue: null, rendering: false, comfyReachable: false, switching: "restarting" }),
    { queue: "…", status: "restarting" },
  );
  assert.deepEqual(
    comfyMonitorLabels({ queue: 1, rendering: false, comfyReachable: true, switching: "stopping" }),
    { queue: "1", status: "stopping" },
  );
  assert.deepEqual(
    comfyMonitorLabels({ queue: null, rendering: false, comfyReachable: false, switching: null }),
    { queue: "unreachable", status: "unreachable" },
    "with no switch in flight an unreachable ComfyUI is still unreachable",
  );
  assert.equal(comfyMonitorLabels({ queue: 2, rendering: true, comfyReachable: true, switching: "restarting" }).status, "rendering");
  /* The word comes from /api/queue's own row for the switch. */
  assert.equal(comfySwitchWord({ resourceType: "comfy-policy-switch", kind: "ComfyUI memory-mode switch" }), "restarting");
  assert.equal(comfySwitchWord({ resourceType: "comfy-policy-switch", kind: "ComfyUI start" }), "starting");
  assert.equal(comfySwitchWord({ resourceType: "comfy-policy-switch", kind: "ComfyUI stop" }), "stopping");
  assert.equal(comfySwitchWord({ kind: "planning pass" }), null);
  assert.equal(comfySwitchWord(null), null);
});

test("the header links a Spark ComfyUI that does not answer, or is being restarted, to its row on the System page", () => {
  const src = readFileSync("components/monitor.tsx", "utf8");
  assert.match(src, /href="\/system#service-comfyui"/);
  assert.match(src, /host\?\.profileId === "dgx-spark"/, "the link is the Spark's: the 5090's monitor is unchanged");
});

test("the header monitor reads queue from /api/queue and host from /api/health", () => {
  const src = readFileSync("components/monitor.tsx", "utf8");
  assert.match(src, /\/api\/queue/);
  assert.match(src, /\/api\/health/);
  assert.match(src, /comfyMonitorLabels/);
  assert.doesNotMatch(src, /live\.queue \?\? "unknown"/);
});
