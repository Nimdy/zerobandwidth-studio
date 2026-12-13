/**
 * HONEST FREE-VRAM ON THE 32GB CARD (2026-09-06 WSL freeze).
 *
 * Three Qwen stills then three LTX clips 43s later: Comfy "Unloaded
 * partially… 19889 MB remains loaded", LTXAV 20487 MB on top, WDDM
 * oversubscribe, full reboot. The 24GB LTX floor believed `/system_stats`.
 * These pin the reading that would have refused that load, and the prose
 * in AGENTS.md §0 that tells the next agent to STOP after a VRAM refuse.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const {
  conservativeFreeVramBytes,
  GB,
  HEADROOM_CONFIRM_READINGS,
  heavyVramAllowsLoad,
  nextHeadroomStreak,
  PHYSICAL_VRAM_BYTES,
} = await import("@/lib/comfy/vram-headroom");

const remainsLoaded20260906 = 19889 * 1024 * 1024;

test("the physical card is the 32GB 5090, not a WDDM shared budget", () => {
  assert.equal(PHYSICAL_VRAM_BYTES, 32 * GB);
  assert.equal(HEADROOM_CONFIRM_READINGS, 3);
});

test("an honest 32GB card with 19889 MB still loaded is under every heavy floor", () => {
  const free = conservativeFreeVramBytes({
    vram_total: 32 * GB,
    vram_free: 32 * GB - remainsLoaded20260906,
  });
  assert.ok(free != null);
  assert.ok(
    free < 24 * GB,
    `honest free must be under the old 24GB LTX floor, got ${free}`,
  );
  assert.equal(heavyVramAllowsLoad(free, 24 * GB), "refuse");
  assert.equal(heavyVramAllowsLoad(free, 29 * GB), "refuse");
});

test("WDDM reporting 28GB free with 20GB used cannot wave LTX through", () => {
  /*
   * Inflated total (shared budget), used still ~20GB, reported free 28GB —
   * enough for the old 24GB LTX floor, not enough on the physical card.
   */
  const free = conservativeFreeVramBytes({
    vram_total: 48 * GB,
    vram_free: 28 * GB,
  });
  assert.equal(free, 32 * GB - 20 * GB);
  assert.ok(free < 24 * GB);
  assert.equal(heavyVramAllowsLoad(free, 24 * GB), "refuse");
});

test("an empty card still reads as empty, so a real LTX load is not bricked", () => {
  const honest = conservativeFreeVramBytes({
    vram_total: 32 * GB,
    vram_free: 30 * GB,
  });
  assert.equal(honest, 30 * GB);
  assert.equal(heavyVramAllowsLoad(honest, 29 * GB), "proceed");

  const wddmEmpty = conservativeFreeVramBytes({
    vram_total: 64 * GB,
    vram_free: 62 * GB,
  });
  assert.equal(wddmEmpty, 30 * GB);
  assert.equal(heavyVramAllowsLoad(wddmEmpty, 29 * GB), "proceed");
});

test("unreadable VRAM is a heavy refusal, never a proceed", () => {
  assert.equal(conservativeFreeVramBytes({}), null);
  assert.equal(conservativeFreeVramBytes(undefined), null);
  assert.equal(conservativeFreeVramBytes({ vram_total: 32 * GB }), null);
  assert.equal(heavyVramAllowsLoad(null, 24 * GB), "refuse");
  assert.equal(heavyVramAllowsLoad(null, 29 * GB), "refuse");
});

test("a single reading above the floor is not confirmation", () => {
  assert.equal(nextHeadroomStreak(0, 30 * GB, 29 * GB), 1);
  assert.equal(nextHeadroomStreak(1, 12 * GB, 29 * GB), 0, "a miss wipes the streak");
  assert.equal(nextHeadroomStreak(2, 30 * GB, 29 * GB), 3);
  assert.ok(HEADROOM_CONFIRM_READINGS > 1);
});

test("comfyVramFree and the wait loop actually use the honest reading", async () => {
  const client = await readFile("lib/comfy/client.ts", "utf8");
  const residency = await readFile("lib/projects/model-residency.ts", "utf8");
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const clientCode = strip(client);
  const residencyCode = strip(residency);

  assert.match(clientCode, /conservativeFreeVramBytes/, "the live gauge must not keep reading raw vram_free");
  assert.match(clientCode, /nextHeadroomStreak/, "the wait must demand consecutive honest readings");
  assert.match(clientCode, /HEADROOM_CONFIRM_READINGS/);
  assert.match(
    residencyCode,
    /heavyVramAllowsLoad/,
    "LTX and Qwen must share the refuse-on-unreadable rule, not a second copy",
  );
  assert.match(
    residencyCode,
    /ltx:\s*29 \* GB/,
    "the LTX floor is the empty-card proof, not the 24GB model size that believed WDDM",
  );
  assert.doesNotMatch(
    residencyCode,
    /ltx:\s*24 \* GB/,
    "the 24GB LTX floor is what waved the freeze through",
  );
  assert.doesNotMatch(
    residencyCode,
    /comfyui-server\.sh --restart/,
    "a VRAM refuse must not teach the next agent to restart ComfyUI",
  );
  assert.doesNotMatch(
    residencyCode,
    /Restart ComfyUI/,
    "same: §0 forbids a Comfy restart on memory grounds",
  );
});
