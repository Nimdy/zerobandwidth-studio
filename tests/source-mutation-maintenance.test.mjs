import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("reusable source uploads and deletes share global maintenance admission", async () => {
  const routes = await Promise.all(
    [
      "app/api/items/[id]/route.ts",
      "app/api/items/[id]/upload/route.ts",
      "app/api/locations/[id]/route.ts",
      "app/api/locations/[id]/upload/route.ts",
      "app/api/characters/[id]/route.ts",
      "app/api/characters/[id]/upload/route.ts",
      "app/api/characters/[id]/looks/[lookId]/route.ts",
      "app/api/motions/[id]/route.ts",
    ].map(source),
  );
  for (const route of routes) {
    assert.match(route, /withLibraryDestructiveMaintenance/);
    assert.match(route, /DestructiveMaintenanceBusyError[\s\S]+?status: 409/);
  }
});

test("Source Artifact selection and archive restore share source-mutation maintenance", async () => {
  const routes = await Promise.all(
    [
      "app/api/characters/[id]/source/route.ts",
      "app/api/characters/[id]/references/restore/route.ts",
    ].map(source),
  );
  for (const route of routes) {
    assert.match(route, /withLibrarySourceMutationMaintenance/);
    assert.match(route, /DestructiveMaintenanceBusyError[\s\S]+?status: 409/);
  }
});


/*
 * A test stood here: "Demucs re-reads its exact audio source after atomic
 * admission". Its subject — the stem-separation route — was deleted on
 * 2026-08-18 with the project Music Track, so the property has nowhere to live.
 *
 * THE RACE IT GUARDED, recorded so the fix is not re-lost if any inline-GPU
 * route is ever written again. Demucs ran INLINE in its route rather than in the
 * worker loop. It admitted the job, and only AFTER admission re-read the project
 * to get the audio filename it would separate — because a producer could replace
 * the song between the read and the admission, and separating the OLD file while
 * the ledger row named the new one produced stems that silently did not belong
 * to the track. The test pinned the ordering (`admit` -> `re-read` -> `separate`)
 * and additionally asserted the route never touched the pre-admission
 * `project.audio.file.filename` after re-reading.
 *
 * The general rule: an inline-GPU route must re-read its inputs after it wins
 * admission, never before.
 */

test("the direct wrapper moves durable submission authority and slot atomically", async () => {
  const route = await source("lib/projects/gpu-busy.ts");
  const marker = route.indexOf(
    "The deterministic recovery cursor and shared mutex move in ONE SQLite",
  );
  const atomicHandoff = route.indexOf("handoffDirectHeavyWatchSlot({", marker);
  assert.ok(marker >= 0 && atomicHandoff > marker);
  const handoffBody = route.slice(marker, route.indexOf("this.ownerId = promptId", marker));
  assert.doesNotMatch(handoffBody, /putDirectHeavySubmission|reclaimLtxSlot/);
});
