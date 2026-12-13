import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const {
  clearVramHold,
  freeAfterLibraryRender,
  freeAfterWorkflowPackageRender,
  HEAVY_LIBRARY_MIN_FREE,
  prepareHeavyLibraryEngine,
  readVramHold,
  vramClaimable,
} = await import("@/lib/projects/model-residency");

const GB = 1_073_741_824;

function dependencies(readings) {
  const calls = { frees: 0, waits: [], marks: [] };
  return {
    calls,
    value: {
      assertComfyQueueSafe: async () => undefined,
      freeComfyMemory: async () => { calls.frees += 1; },
      waitForVramHeadroom: async (minimum, timeout) => {
        calls.waits.push({ minimum, timeout });
        return readings.shift() ?? null;
      },
      markResidentEngine: (engine) => calls.marks.push(engine),
      recordColdStart: () => undefined,
    },
  };
}

test("heavy Qwen preparation requires the measured 29GB floor", async () => {
  const fake = dependencies([30 * GB]);
  await prepareHeavyLibraryEngine(fake.value);
  assert.equal(HEAVY_LIBRARY_MIN_FREE, 29 * GB);
  assert.deepEqual(fake.calls.marks, [null, "z-image"]);
  assert.equal(fake.calls.frees, 1);
  assert.equal(fake.calls.waits[0].minimum, 29 * GB);
});

test("heavy Qwen preparation retries one unload but refuses tight VRAM", async () => {
  const fake = dependencies([25 * GB, 26 * GB]);
  await assert.rejects(
    prepareHeavyLibraryEngine(fake.value),
    (error) => {
      assert.match(error.message, /needs ~29GB/);
      assert.match(error.message, /Do not admit another heavy job/);
      assert.match(error.message, /do not restart ComfyUI/);
      assert.doesNotMatch(error.message, /comfyui-server\.sh --restart/);
      return true;
    },
  );
  assert.equal(fake.calls.frees, 2);
  assert.deepEqual(fake.calls.marks, [null], "a refused load is never marked resident");
  assert.equal(readVramHold()?.reason, "qwen-vram-refuse");
});

test("heavy Qwen preparation fails closed when VRAM cannot be measured", async () => {
  const fake = dependencies([null, null]);
  await assert.rejects(prepareHeavyLibraryEngine(fake.value), /unreadable/);
  assert.equal(fake.calls.frees, 2);
  assert.deepEqual(fake.calls.marks, [null]);
});

test("heavy Qwen preparation observes durable worker liveness between side effects", async () => {
  const fake = dependencies([30 * GB]);
  let checks = 0;
  await assert.rejects(
    prepareHeavyLibraryEngine(fake.value, () => {
      checks += 1;
      if (checks === 2) throw new Error("lease lost");
    }),
    /lease lost/,
  );
  assert.equal(fake.calls.frees, 1);
  assert.deepEqual(fake.calls.marks, [null]);
});

test("explicit Qwen Workflow Package cleanup always selects the guarded library unload", async () => {
  const calls = [];
  const assertLive = () => undefined;
  await freeAfterWorkflowPackageRender("qwen-image-edit", assertLive, {
    async freeAfterLibraryRender(receivedAssertLive) {
      calls.push({ kind: "library", assertLive: receivedAssertLive });
    },
    async freeIfHeavyResident() {
      calls.push({ kind: "adaptive" });
    },
  });
  assert.deepEqual(calls, [{ kind: "library", assertLive }]);
});

test("ordinary z-image Workflow Package cleanup keeps the adaptive warm policy", async () => {
  const calls = [];
  const assertLive = () => undefined;
  await freeAfterWorkflowPackageRender("z-image", assertLive, {
    async freeAfterLibraryRender() {
      calls.push({ kind: "library" });
    },
    async freeIfHeavyResident(receivedAssertLive) {
      calls.push({ kind: "adaptive", assertLive: receivedAssertLive });
    },
    async freeIfLtxResident() {
      calls.push({ kind: "ltx" });
    },
  });
  assert.deepEqual(calls, [{ kind: "adaptive", assertLive }]);
});

test("explicit LTX Workflow Package cleanup selects the LTX terminal unload", async () => {
  const calls = [];
  const assertLive = () => undefined;
  await freeAfterWorkflowPackageRender("ltx", assertLive, {
    async freeAfterLibraryRender() {
      calls.push({ kind: "library" });
    },
    async freeIfHeavyResident() {
      calls.push({ kind: "adaptive" });
    },
    async freeIfLtxResident(receivedAssertLive) {
      calls.push({ kind: "ltx", assertLive: receivedAssertLive });
    },
  });
  assert.deepEqual(calls, [{ kind: "ltx", assertLive }]);
});

test("no pinned graph can lower the LTX VRAM floor — there is nothing left to inspect", async () => {
  /*
   * This called `workflowPackageEngineMinFree(engine, pinnedWorkflow)` with three
   * graph shapes and asserted each got 24 GiB. That function is deleted: it
   * walked every node of the pinned graph hunting checkpoint loaders and then
   * returned the same constant from every arm — inspecting bytes to arrive at a
   * value it already had.
   *
   * It earned that walk while `LTX_BASE=nvfp4` could put a lighter 2.3 checkpoint
   * in the graph and unlock a 20 GiB floor. The swap, the checkpoint and the
   * floor are all deleted, and the 2.5 int8 transformer needs ~24 GiB — so a
   * graph-derived discount is now not merely unused but dangerous, since
   * under-reserving is how this 32 GiB card oversubscribes and freezes WSL.
   *
   * So the property becomes structural, and this asserts the structure: the
   * guardian exposes no graph-dependent floor at all. A future lower floor has to
   * be re-earned by measuring a real guarded run, not by reading filenames.
   */
  const residency = await import("@/lib/projects/model-residency");
  assert.equal(
    "workflowPackageEngineMinFree" in residency,
    false,
    "a graph-derived VRAM floor must not come back without a measured run behind it",
  );

  const source = await readFile(
    new URL("../lib/projects/model-residency.ts", import.meta.url),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  assert.match(code, /ltx: 29 \* GB/, "the LTX floor is the empty-card proof, not the 24GB load size");
  assert.doesNotMatch(code, /ltx: 24 \* GB/, "the 24GB LTX floor believed WDDM and froze WSL");
  assert.doesNotMatch(code, /20 \* GB/, "the retired nvfp4 discount must not return");
});

test("Qwen cleanup waits for the 29GB floor and holds the next claim if the unload did not land", async () => {
  const waits = [];
  const calls = { holds: [], clears: 0, marks: [] };
  await freeAfterLibraryRender(() => undefined, {
    inspectQueueSafe: async () => true,
    freeComfyMemory: async () => undefined,
    waitForVramHeadroom: async (minimum, timeout) => {
      waits.push({ minimum, timeout });
      return 12 * GB;
    },
    markResidentEngine: (engine) => calls.marks.push(engine),
    markVramHold: (reason, needFreeBytes) => calls.holds.push({ reason, needFreeBytes }),
    clearVramHold: () => { calls.clears += 1; },
  });
  assert.deepEqual(waits, [{ minimum: HEAVY_LIBRARY_MIN_FREE, timeout: undefined }]);
  assert.deepEqual(calls.marks, [null]);
  assert.deepEqual(calls.holds, [{ reason: "heavy-unload-incomplete", needFreeBytes: HEAVY_LIBRARY_MIN_FREE }]);
  assert.equal(calls.clears, 0, "an incomplete unload must not clear a hold");
});

test("Qwen cleanup clears the claim hold only after honest free recovers", async () => {
  const calls = { holds: 0, clears: 0 };
  await freeAfterLibraryRender(() => undefined, {
    inspectQueueSafe: async () => true,
    freeComfyMemory: async () => undefined,
    waitForVramHeadroom: async () => 30 * GB,
    markResidentEngine: () => undefined,
    markVramHold: () => { calls.holds += 1; },
    clearVramHold: () => { calls.clears += 1; },
  });
  assert.equal(calls.holds, 0);
  assert.equal(calls.clears, 1);
});

test("a VRAM hold blocks the next claim until honest free recovers, and unreadable keeps the hold", async () => {
  clearVramHold();
  assert.equal(await vramClaimable(async () => 12 * GB), true, "no hold: claimable without talking to Comfy");

  const { markVramHold } = await import("@/lib/projects/model-residency");
  markVramHold("qwen-vram-refuse", HEAVY_LIBRARY_MIN_FREE);
  assert.equal(readVramHold()?.reason, "qwen-vram-refuse");
  assert.equal(await vramClaimable(async () => 12 * GB), false);
  assert.equal(await vramClaimable(async () => null), false, "unreadable keeps the hold");
  assert.equal(readVramHold()?.reason, "qwen-vram-refuse");
  assert.equal(await vramClaimable(async () => 30 * GB), true);
  assert.equal(readVramHold(), null);
});

test("a stale marker from a deleted engine forces a real free, never a warm skip", async () => {
  /*
   * `EngineFamily` was narrowed to z-image | ltx on 2026-08-30, dropping wan-s2v
   * and wan-ti2v. This is the VRAM guardian on a 32GB card, so the safe-fallback
   * claim behind that cut is asserted here rather than left in a comment.
   *
   * The property: any value the module does not recognise reads as NULL, and a
   * null resident fails the warm-skip test, so the caller performs a real free.
   * A stale marker that read as a live engine would let a load proceed onto a
   * still-resident model, which is the WSL/WDDM freeze this file exists to stop.
   */
  const source = await readFile("lib/projects/model-residency.ts", "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");

  // The warm skip is the ONLY place a resident marker can shorten the path, and
  // it must demand z-image on both sides -- a bare truthiness check would let a
  // stale value through.
  assert.match(
    code,
    /skipFree\s*\|\|\s*\(engine === "z-image" && residentEngine\(\) === "z-image"\)/,
    "the warm skip must compare BOTH sides against z-image explicitly",
  );

  // And the parse must be an allowlist of live engines, so an unrecognised
  // stored value cannot survive it.
  const parse = code.match(/return v === [^;]+;/)?.[0] ?? "";
  assert.match(parse, /v === "z-image"/);
  assert.match(parse, /v === "ltx"/);
  assert.match(parse, /:\s*null/, "anything unrecognised must fall to null");
  for (const dead of ["wan-s2v", "wan-ti2v", "qwen-image-edit"])
    assert.ok(
      !parse.includes(dead),
      `${dead} must not parse as a resident family -- it has no ENGINE_MIN_FREE floor`,
    );

  // The floor table is the hazard the narrowing actually removed: wan-ti2v sat
  // at 18GB against ltx's 24GB, so a mislabelled LTX load would have reserved
  // 6GB too little. Assert the heavy floor is the largest one that remains.
  const floors = [...code.matchAll(/"?([a-z-]+)"?:\s*(\d+) \* GB,/g)]
    .map(([, name, gb]) => [name, Number(gb)]);
  const ltx = floors.find(([name]) => name === "ltx");
  assert.ok(ltx, `no ltx floor found in: ${JSON.stringify(floors)}`);
  for (const [name, gb] of floors)
    assert.ok(
      gb <= ltx[1],
      `${name} declares a ${gb}GB floor above ltx's ${ltx[1]}GB; the heaviest engine must reserve the most`,
    );
});
