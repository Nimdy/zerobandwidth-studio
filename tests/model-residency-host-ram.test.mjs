/**
 * THE HOST-RAM GATE (#82).
 *
 * Every other floor in `model-residency.ts` is VRAM. Host RAM had none, and the
 * failure it produces is silent rather than loud: on 2026-08-31 sixteen
 * consecutive z-image sketch renders through the app's own route took swap from
 * 1.0 GiB to 7.0 GiB with nothing refused, nothing warned and nothing freed.
 * They were all the same engine, so the warm path held the model resident by
 * design, and the one re-check that might have caught it -- the VRAM leak floor
 * -- is explicitly skipped for batching (`if (warmSkip && !skipFree)`).
 *
 * A human reading `free -g` was the only backstop. These tests are the backstop
 * now.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  HOST_MEMORY_POLICY,
  hostPressureForcesFree,
  hostRamIsShort,
  readHostMemoryPressure,
} = await import("@/lib/projects/model-residency");

test("the measured floors are what the incident and AGENTS.md say", () => {
  /*
   * Pinned rather than re-derived. AGENTS.md tells a human to stop under ~12 GiB
   * available; that is the WAIT floor. The free trigger sits above it so the
   * unload happens while there is still room to recover.
   */
  assert.equal(HOST_MEMORY_POLICY.minAvailableGb, 12);
  assert.equal(HOST_MEMORY_POLICY.freeTriggerGb, 16);
  assert.ok(HOST_MEMORY_POLICY.freeTriggerGb > HOST_MEMORY_POLICY.minAvailableGb,
    "freeing must begin before waiting would");
});

test("low AVAILABLE RAM forces a real free", () => {
  assert.equal(hostPressureForcesFree({ availableGb: 10, swapUsedGb: 0 }), true);
  assert.equal(hostPressureForcesFree({ availableGb: 15.9, swapUsedGb: 0 }), true,
    "just under the trigger");
  assert.equal(hostPressureForcesFree({ availableGb: 16, swapUsedGb: 0 }), false,
    "at the trigger, not under it");
});

test("SWAP IN USE DOES NOT TRIGGER ANYTHING, and this is the expensive lesson", () => {
  /*
   * The first version of this gate fired on swap-in-use >= 2 GiB. Swap is
   * STICKY RESIDUE, not pressure: Linux never pages back in proactively, so the
   * number stays high long after the cause is gone and the gate then fires on
   * every render forever. Measured on the 11-arm run of 2026-08-31 --
   *
   *   no gate     158s cold then  7.7s x15   swap  1 -> 7 GiB
   *   swap gate 197.7s cold then 20.6s x10   swap  5 -> 15 GiB
   *
   * 2.7x slower AND swap grew more, because the forced unload/reload cycle is
   * itself churn. Available RAM never dropped below the floor once during that
   * run. A box with 30 GiB free and 20 GiB of old swap is HEALTHY and must take
   * the warm path.
   */
  assert.equal(hostPressureForcesFree({ availableGb: 30, swapUsedGb: 20 }), false,
    "high swap with plenty of available RAM is residue, not pressure");
  assert.equal(hostPressureForcesFree({ availableGb: 27, swapUsedGb: 15 }), false,
    "the exact reading from the run this gate slowed down 2.7x");
  /* And low available still fires regardless of what swap says. */
  assert.equal(hostPressureForcesFree({ availableGb: 8, swapUsedGb: 0 }), true);
});

test("a healthy box keeps the warm path, because the optimisation is real", () => {
  /*
   * ComfyUI keeps the last model warm for free. Unloading between consecutive
   * z-image renders pays a full reload for nothing, and the measured warm rate
   * on this rig is ~7.7s against ~158s cold. If this test ever fails, the gate
   * has eaten the optimisation it was supposed to leave alone.
   */
  assert.equal(hostPressureForcesFree({ availableGb: 30, swapUsedGb: 0 }), false);
  assert.equal(hostPressureForcesFree({ availableGb: 27, swapUsedGb: 5 }), false);
  assert.equal(hostRamIsShort({ availableGb: 30, swapUsedGb: 0 }), false);
});

test("an unreadable /proc/meminfo is NO OPINION, never a refusal", () => {
  /*
   * `sceneBuilderVlmHostMemory` fails open for the same reason and it is the
   * precedent this copies: a gauge that cannot read must not become a gate that
   * stops every render on a host whose procfs is shaped differently. Both
   * predicates must agree on this or half the path fails open and half fails
   * closed, which is worse than either.
   */
  const blind = { availableGb: null, swapUsedGb: null };
  assert.equal(hostPressureForcesFree(blind), false);
  assert.equal(hostRamIsShort(blind), false);
  /* A null available is no opinion even when swap is enormous. */
  assert.equal(hostPressureForcesFree({ availableGb: null, swapUsedGb: 30 }), false);
  assert.equal(hostRamIsShort({ availableGb: null, swapUsedGb: 30 }), false);
});

test("below the floor is short, at the floor is not", () => {
  assert.equal(hostRamIsShort({ availableGb: 11.9, swapUsedGb: 0 }), true);
  assert.equal(hostRamIsShort({ availableGb: 12, swapUsedGb: 0 }), false);
});

test("the reader parses a real /proc/meminfo, and agrees with the kernel", async () => {
  /*
   * Against the REAL file, not a fixture. `os.freemem()` is MemFree and sees
   * neither MemAvailable nor swap, which is the exact reason a hand-rolled
   * reader existed in `system/services.ts` before this one -- so a fixture that
   * only proved the regex would prove nothing about the field being read.
   */
  const { readFileSync } = await import("node:fs");
  const raw = readFileSync("/proc/meminfo", "utf8");
  const kb = (k) => Number(raw.match(new RegExp(`^${k}:\\s+(\\d+)\\s+kB$`, "m"))[1]);
  const host = readHostMemoryPressure();
  assert.ok(host.availableGb != null && host.swapUsedGb != null,
    "this host has a readable /proc/meminfo, so both must parse");
  /* The two reads are moments apart, and a busy suite moves MemAvailable by more
     than 0.01 GB between them (2026-09-25, one red run in 4831). MemFree and
     MemAvailable differ by gigabytes, so a quarter of one still tells them apart. */
  assert.ok(Math.abs(host.availableGb - kb("MemAvailable") / 1024 / 1024) < 0.25,
    "availableGb must be MemAvailable, not MemFree");
  const swapUsed = (kb("SwapTotal") - kb("SwapFree")) / 1024 / 1024;
  assert.ok(Math.abs(host.swapUsedGb - swapUsed) < 0.01,
    "swapUsedGb must be SwapTotal minus SwapFree");
  assert.ok(host.availableGb > 0 && host.availableGb < 1024);
});

test("prepareEngine routes BOTH decisions through the predicates, not a second copy", async () => {
  /*
   * AGENTS.md 8a: a rule that exists twice is invisible to every scanner -- the
   * tests pass because they test the good copy. These predicates are only worth
   * having if `prepareEngine` actually asks them, so this asserts the wiring.
   *
   * Comments stripped first, because this codebase's guards have repeatedly
   * flagged their own explanatory prose.
   */
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("lib/projects/model-residency.ts", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.match(src, /if \(warmSkip && hostPressureForcesFree\(host\)\)/,
    "the warm-skip override must ask the predicate");
  assert.match(src, /while \(hostRamIsShort\(hostNow\) && Date\.now\(\) < hostDeadline\)/,
    "the wait must ask the predicate");
  /*
   * And the host check must sit OUTSIDE the `!skipFree` guard. Inside it, the
   * incident reproduces exactly: batching opts out, nothing watches, swap
   * climbs. This walks the braces of that block rather than matching text
   * near it -- an earlier version of this assertion looked for the identifier
   * between the two and failed on correct code, because `readHost` is
   * legitimately declared in the gap.
   */
  const guardStart = src.indexOf("if (warmSkip && !skipFree)");
  assert.ok(guardStart > 0, "the VRAM leak guard must still exist");
  let depth = 0;
  let guardEnd = -1;
  for (let i = src.indexOf("{", guardStart); i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) { guardEnd = i; break; }
    }
  }
  assert.ok(guardEnd > guardStart, "could not find the end of the skipFree-exempt block");
  const insideGuard = src.slice(guardStart, guardEnd);
  assert.ok(!/hostPressureForcesFree|hostRamIsShort/.test(insideGuard),
    "the host gate must not be nested inside the skipFree-exempt VRAM check");
  assert.ok(src.indexOf("hostPressureForcesFree(host)") > guardEnd,
    "the host gate must come after that block closes, so batching cannot opt out");
});
