import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stageWorkflowPackageRunInput, discardUnregisteredWorkflowPackageRunInput, discardUnregisteredWorkflowPackageRunInputBundle } from "@/lib/projects/workflow-package-run-inputs";

async function stage(runId, role) {
  const bytes = Buffer.from(`${runId}/${role}`);
  const sourcePath = path.join(process.env.COMFY_OUTPUT_DIR, `${runId}-${role}.png`);
  await fs.writeFile(sourcePath, bytes);
  return stageWorkflowPackageRunInput({ runId, role, ordinal: 0, mediaKind: "image", extension: "png", sourcePath,
    expectedSource: { sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length } });
}
async function pair() {
  const runId = randomUUID();
  const entries = [await stage(runId, "source-image"), await stage(runId, "second-source-image")];
  return { entries, directory: path.join(process.env.COMFY_INPUT_DIR, entries[0].subfolder) };
}
test("unpublished two-image cleanup removes the complete exact bundle and preserves the legacy singleton boundary", async () => {
  const { entries, directory } = await pair();
  await assert.rejects(discardUnregisteredWorkflowPackageRunInput(entries[0]), /unexpected files/);
  assert.equal((await fs.readdir(directory)).length, 4);
  assert.deepEqual(await discardUnregisteredWorkflowPackageRunInputBundle(entries), { outcome: "discarded" });
  await assert.rejects(fs.access(directory), { code: "ENOENT" });
  const single = await stage(randomUUID(), "source-image");
  assert.deepEqual(await discardUnregisteredWorkflowPackageRunInput(single), { outcome: "discarded" });
});
test("bundle cleanup refuses unlisted files, changed bytes, mixed Runs and duplicate roles without deleting a member", async () => {
  for (const property of ["unlisted", "bytes", "mixed", "duplicate"]) {
    const { entries, directory } = await pair();
    let proposed = entries;
    if (property === "unlisted") await fs.writeFile(path.join(directory, "artist-notes.txt"), "keep");
    if (property === "bytes") {
      const filename = path.join(directory, entries[1].filename);
      await fs.chmod(filename, 0o644);
      await fs.writeFile(filename, "changed");
    }
    if (property === "mixed") proposed = [entries[0], await stage(randomUUID(), "second-source-image")];
    if (property === "duplicate") proposed = [entries[0], entries[0]];
    await assert.rejects(discardUnregisteredWorkflowPackageRunInputBundle(proposed), /unexpected files|bytes differ|one Run and distinct/);
    await fs.access(path.join(directory, entries[0].filename));
    await fs.access(path.join(directory, entries[1].filename));
  }
});
