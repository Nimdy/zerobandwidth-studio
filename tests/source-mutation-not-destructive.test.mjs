import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}
const read = async (p) => fs.readFile(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * A SOURCE MUTATION IS NOT A DESTRUCTIVE ONE.
 *
 * Both source-mutation wrappers used to delegate to the full destructive path,
 * which claims the GLOBAL `ltx-slot`. That slot is held by whatever is
 * rendering, anywhere, so every edit route -- shot, item, character, location,
 * motion, prompt candidate -- was refused for the whole duration of any render.
 *
 * The producer-visible symptom was worse than "cannot edit": the keyframe button
 * PATCHes the shot before admitting the Run, so the 409 meant the admission
 * never ran and NO job row was created. Queueing a second keyframe looked
 * broken while the API accepted it every time.
 */
test("a source mutation does not take the global heavy slot", async () => {
  const code = stripComments(await read("lib/projects/destructive-admission.ts"));
  const start = code.indexOf("async function withSourceMutation");
  assert.ok(start > 0, "the source-mutation path must exist separately");
  const body = code.slice(start, code.indexOf("export function withShotSourceMutationMaintenance"));

  // It keeps the scoped active-job check...
  assert.match(body, /activeJobs\(scope\)/);
  assert.match(body, /jobBusyError\(scope, rows\)/);
  // ...and takes none of the GPU-memory machinery.
  for (const forbidden of ["claimLtxSlotGuarded", "inspectComfyQueueSafety", "renewLtxSlot", "assertCrossStoreIdle"]) {
    assert.ok(
      !body.includes(forbidden),
      `a JSON edit frees no GPU memory and must not reach ${forbidden}`,
    );
  }

  // And the two wrappers must route to it, not to the destructive path.
  const shotWrapper = code.slice(code.indexOf("export function withShotSourceMutationMaintenance"));
  assert.match(shotWrapper, /withSourceMutation\(\{ kind: "shot"/);
  assert.doesNotMatch(
    shotWrapper.slice(0, 400),
    /withShotDestructiveMaintenance/,
    "a shot edit must not be treated as a deletion",
  );
});

test("the destructive path keeps every guard, because deletion frees real memory", async () => {
  /*
   * The split must not weaken actual deletion. That path exists so a direct
   * effect cannot retain a stale project/shot snapshot across a delete, and it
   * is what probes ComfyUI's raw queue before freeing anything.
   */
  const code = stripComments(await read("lib/projects/destructive-admission.ts"));
  const start = code.indexOf("async function withMaintenance");
  const body = code.slice(start, code.indexOf("export function withProjectDestructiveMaintenance"));
  for (const required of ["claimLtxSlotGuarded", "inspectQueueSafety", "assertCrossStoreIdle", "releaseLtxSlot"]) {
    assert.ok(body.includes(required), `the destructive path must still ${required}`);
  }
});
