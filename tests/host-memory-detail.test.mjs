import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The hardware gauge must be able to see SWAP.
 *
 * Measured 2026-08-27: a clip render peaks at 40 GiB of HOST RAM on this 46 GiB
 * box, because `--lowvram` puts the text encoder on the CPU. When the machine
 * went into swap, one clip's CPU text encode took 235s against 96s for the clip
 * before it -- 2.4x with nothing else changed -- and it PRESENTS as a stall,
 * with the GPU near idle while the encoder grinds.
 *
 * `os.freemem()` cannot catch that: it is MemFree, which counts a cache full of
 * model weights as free, so the page can read a comfortable ~50% while 12 GiB
 * sits in swap. This asserts the gauge reads the numbers that actually move.
 */
const source = readFileSync("lib/system/services.ts", "utf8");

test("the hardware gauge reads MemAvailable and swap, not just MemFree", () => {
  /*
   * Asserting what MUST BE PRESENT rather than what must be absent, per
   * AGENTS.md rule 8: banning `os.freemem()` would be satisfied by any
   * rewording, including one that read nothing better.
   */
  assert.match(source, /MemAvailable/, "MemFree alone reports comfort during the bad case");
  assert.match(source, /SwapTotal/);
  assert.match(source, /SwapFree/);
  assert.match(source, /availableGB/);
  assert.match(source, /swapUsedGB/);
});

test("an unreadable /proc leaves the gauge absent rather than failing", () => {
  /*
   * This is a gauge, not a gate. On a host without /proc it must report null
   * and let the page render, never throw into the system route.
   */
  assert.match(
    source,
    /catch \{[\s\S]{0,400}?availableGB: null, swapUsedGB: null/,
    "a gauge that cannot read must be absent, not an error",
  );
});

test("the swap reading is live and plausible on this host", async () => {
  /*
   * Runs the real function, because a source-text test alone would pass against
   * a regex that never matches anything on a real /proc/meminfo.
   */
  const { readHardware } = await import("@/lib/system/services");
  const hardware = await readHardware();
  assert.equal(typeof hardware.ram.totalGB, "number");
  if (process.platform === "linux") {
    assert.notEqual(hardware.ram.availableGB, null, "Linux must produce MemAvailable");
    assert.notEqual(hardware.ram.swapUsedGB, null, "Linux must produce swap in use");
    assert.ok(hardware.ram.availableGB >= 0);
    assert.ok(hardware.ram.swapUsedGB >= 0);
    assert.ok(
      hardware.ram.availableGB <= hardware.ram.totalGB + 1,
      "available cannot exceed total",
    );
  }
});
