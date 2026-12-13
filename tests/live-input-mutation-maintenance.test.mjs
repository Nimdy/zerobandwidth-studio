import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

// The location / scene-location / scene-location-look routes were deleted with
// id-based place attachment (#57). This list readFile()s each entry, so a stale
// row ENOENTs rather than failing — remove the row with the route.
const projectMutations = [
  ["app/api/projects/[projectId]/route.ts", "PATCH"],
  ["app/api/projects/[projectId]/scene-look/route.ts", "PUT"],
];

// The film's ORDER is editorial (P3, spec §9.3): it waits for this project's admitted work only, never the global
// heavy slot. POST /reorder had no caller and was deleted. tests/shot-order-proposals.test.mjs holds the behaviour.
const timelineMutations = [
  ["app/api/projects/[projectId]/scenes/reorder/route.ts", "POST"],
  ["app/api/projects/[projectId]/shots/reorder/route.ts", "POST"],
];

const shotMutations = [
  ["app/api/projects/[projectId]/shots/[shotId]/route.ts", "PATCH"],
  [
    "app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/[candidateId]/accept/route.ts",
    "POST",
  ],
];

const libraryMutations = [
  ["app/api/items/[id]/route.ts", "PATCH"],
  ["app/api/characters/[id]/route.ts", "PATCH"],
  ["app/api/characters/[id]/looks/route.ts", "POST"],
  ["app/api/characters/[id]/looks/[lookId]/route.ts", "PATCH"],
  ["app/api/locations/[id]/route.ts", "PATCH"],
  ["app/api/motions/[id]/route.ts", "PATCH"],
];

function handler(route, method) {
  const marker = `export async function ${method}`;
  const start = route.indexOf(marker);
  assert.ok(start >= 0, `missing ${method} handler`);
  const end = route.indexOf("export async function ", start + marker.length);
  return route.slice(start, end < 0 ? route.length : end);
}

async function assertGuarded(mutations, guard) {
  for (const [relativePath, method] of mutations) {
    const route = await source(relativePath);
    const operation = handler(route, method);
    if (relativePath === "app/api/projects/[projectId]/route.ts" && method === "PATCH") {
      assert.match(operation, /\bapplyProjectEdit\(/, "PATCH must call its shared edit owner");
      const owner = await source("lib/projects/project-edit-server.ts");
      assert.match(owner, /return\s+withProjectSourceMutationMaintenance\(projectId,[\s\S]{0,100},\s*apply\)/,
        "the shared PATCH owner must retain configuration admission");
    } else {
      assert.match(operation, new RegExp(`\\b${guard}\\b`), `${method} ${relativePath}`);
    }
    assert.match(
      operation,
      /error instanceof DestructiveMaintenanceBusyError[\s\S]+?status: 409/,
      `${method} ${relativePath} must expose contention as HTTP 409`,
    );
  }
}

test("every project-level live render input mutation shares project admission", async () => {
  await assertGuarded(projectMutations, "withProjectSourceMutationMaintenance");
});

test("every reorder of the film shares the project's timeline admission", async () => {
  await assertGuarded(timelineMutations, "withProjectTimelineMutationMaintenance");
});

test("every shot-level live render input mutation shares shot admission", async () => {
  await assertGuarded(shotMutations, "withShotSourceMutationMaintenance");
});

test("every reusable semantic source mutation shares global admission", async () => {
  await assertGuarded(libraryMutations, "withLibrarySourceMutationMaintenance");
});

test("a source mutation is fenced by SCOPE, not by the global heavy slot", async () => {
  /*
   * UPDATED 2026-08-26. This asserted the three source-mutation aliases were
   * "structurally the same atomic maintenance fence" as the destructive ones --
   * a claim about aliasing, with no rationale recorded for why an EDIT needs a
   * DELETE's guarantees. The three tests above it are the real safety property
   * and are unchanged: every mutating route still takes its scoped admission and
   * still surfaces contention as 409.
   *
   * Delegating shot and library edits to the destructive path made them CLAIM
   * THE GLOBAL `ltx-slot`, which is held by whatever is rendering anywhere. So
   * every edit route in the app was refused for the duration of any render, and
   * because the keyframe button PATCHes the shot before admitting its Run, the
   * admission never ran and no job row was created. Queueing a second keyframe
   * looked broken while the API accepted it every time.
   *
   * What the destructive machinery protects is GPU memory and file deletion:
   * durable-watcher renewal, the shared mutex, a raw ComfyUI queue probe,
   * cross-store idle. A JSON field edit frees nothing and deletes nothing.
   *
   * What still applies is the SCOPED active-job check, and it is kept: a shot
   * whose own render is in flight cannot have its source edited, because the
   * Run's frozen snapshot would diverge from the record it came from. Verified
   * live during a render: editing a different shot returns 200, editing the
   * rendering shot returns 409 naming that shot.
   */
  const admission = await source("lib/projects/destructive-admission.ts");
  assert.match(
    admission,
    /withShotSourceMutationMaintenance[\s\S]{0,400}?withSourceMutation\(\{ kind: "shot"/,
  );
  assert.match(
    admission,
    /withLibrarySourceMutationMaintenance[\s\S]{0,400}?withSourceMutation\(\{ kind: "library"/,
  );
  /*
   * PROJECT-level edits stay on the destructive path, deliberately and
   * conservatively: a project field such as `aspect` propagates onto every idle
   * shot, so it mutates many sources at once rather than one. Narrowing it is a
   * separate decision with its own evidence, not a side effect of this one.
   */
  assert.match(
    admission,
    /withProjectSourceMutationMaintenance[\s\S]{0,300}?withProjectDestructiveMaintenance/,
  );
});

test("the Shot pose route is gone, and nothing may reintroduce an unfenced writer", async () => {
  /*
   * This asserted the pose POST took shot maintenance before writing bytes. The
   * route was deleted on 2026-08-18 with the pose control, so the ordering has no
   * subject — but the reason it went is worth keeping as an assertion.
   *
   * The route was UNFENCED. A producer could write `shot.pose` freely, and doing
   * so silently refused the Shot on BOTH keyframe lanes
   * (`project-keyframe-plain-policy.ts:190`, conditioned policy `:109`), while
   * the button called it "planning-only". Its only consumer was a prompt
   * interpolation inside the already-fenced keyframe branch.
   *
   * `Shot.pose` itself stays: it is inside the hashed eligibility snapshot
   * (`project-keyframe-workflow-package-snapshot.ts:496`), so removing the field
   * is a snapshot migration rather than a cleanup, and both policies still refuse
   * a stored pose honestly.
   */
  const { existsSync } = await import("node:fs");
  assert.equal(
    existsSync(new URL("../app/api/projects/[projectId]/shots/[shotId]/pose/route.ts", import.meta.url)),
    false,
    "an unfenced writer for a field that blocks every keyframe lane must not return",
  );
});
