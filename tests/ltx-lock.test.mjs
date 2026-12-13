import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A temp DB so the durable LTX slot (cockpit_kv "ltx-slot") is isolated per run.
// Set BEFORE importing anything that opens the db, like gpu-job-store.test.mjs.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-ltxlock-test-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "lock.db");

const { claimLtxSlot, ltxInFlight, reclaimLtxSlot, releaseLtxSlot } = await import(
  "@/lib/comfy/ltx-lock"
);

const T0 = 1_000_000;
const STALE_MS = 20 * 60 * 1000;

test("claim → concurrent claim refused → release frees (the 3-inpaint dev bug)", () => {
  assert.equal(claimLtxSlot("prep-a", "Inpaint (preparing)", T0), true);
  // The exact failure this guards: a second request during the first's prep.
  assert.equal(claimLtxSlot("prep-b", "Inpaint (preparing)", T0 + 1000), false);
  const held = ltxInFlight(T0 + 2000);
  assert.equal(held?.promptId, "prep-a");
  assert.equal(held?.label, "Inpaint (preparing)");
  releaseLtxSlot("prep-a");
  assert.equal(ltxInFlight(T0 + 3000), null);
  releaseLtxSlot("prep-a"); // double release is a no-op
});

test("stale cleanup is compare-and-delete, never an unconditional successor delete", async () => {
  const source = await fs.promises.readFile(
    new URL("../lib/comfy/ltx-lock.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /DELETE FROM cockpit_kv WHERE key = \? AND value = \?/);
});

test("reclaim renames the held claim (prep id → real promptId), keeping startedAt", () => {
  assert.equal(claimLtxSlot("prep-x", "Inpaint (preparing)", T0), true);
  reclaimLtxSlot("prep-x", "comfy-123");
  const held = ltxInFlight(T0 + 1000);
  assert.equal(held?.promptId, "comfy-123");
  assert.equal(held?.startedAt, T0); // stale timer spans the WHOLE operation
  // The old id no longer owns the slot.
  releaseLtxSlot("prep-x");
  assert.equal(ltxInFlight(T0 + 1000)?.promptId, "comfy-123");
  releaseLtxSlot("comfy-123");
  assert.equal(ltxInFlight(T0 + 1000), null);
});

test("reclaim is a no-op when the from-id doesn't hold the slot", () => {
  assert.equal(claimLtxSlot("owner", "LTX render", T0), true);
  reclaimLtxSlot("not-owner", "hijack");
  assert.equal(ltxInFlight(T0)?.promptId, "owner");
  releaseLtxSlot("owner");
});

test("a stale claim expires: read clears it and a new claim succeeds", () => {
  assert.equal(claimLtxSlot("crashed", "LTX render", T0), true);
  // Within the stale window it still blocks…
  assert.equal(claimLtxSlot("next", "LTX render", T0 + STALE_MS - 1000), false);
  // …past it, the crashed claim is cleared and the slot is claimable.
  assert.equal(ltxInFlight(T0 + STALE_MS + 1000), null);
  assert.equal(claimLtxSlot("next", "LTX render", T0 + STALE_MS + 2000), true);
  releaseLtxSlot("next");
});

test("release with a non-owner id never frees someone else's claim", () => {
  assert.equal(claimLtxSlot("real-render", "LTX render", T0), true);
  releaseLtxSlot("some-other-id");
  assert.equal(ltxInFlight(T0 + 1000)?.promptId, "real-render");
  releaseLtxSlot("real-render");
});
