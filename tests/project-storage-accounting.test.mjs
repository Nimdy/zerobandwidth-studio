/**
 * WHAT A PROJECT ACTUALLY OWNS ON DISK, and what deleting it reclaims.
 *
 * THE DEFECT THIS PINS. The scanner walked `<kind>/<slug>` only, and the two
 * busiest lanes do not write there: keyframes go to
 * `keyframe/projects/<projectId>/shots/<shotId>/...` and panel sketches to
 * `storyboard/<projectId>/<panelId>/`, both keyed by ID. `output/keyframe`
 * contains nothing but `projects`, so the slug path was dead, and `storyboard`
 * was not a known kind at all.
 *
 * Measured on the live install: a project reported 0 B and 0 files against a
 * real 37.6 MB. "Manage space" showed a 0 B badge and the delete modal read
 * "Reclaims 0 B" -- truthfully, because `deleteProjectFiles` walked the same
 * dead paths. 276.5 MB of orphans across 28 deleted projects had already
 * accumulated under the two roots nothing was cleaning.
 *
 * Written against a sandboxed COMFY_OUTPUT_DIR: this exercises a real `fs.rm`,
 * so it must never be able to reach the owner's renders.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "project-storage-"));
process.env.COMFY_OUTPUT_DIR = path.join(sandbox, "output");
process.env.COMFY_INPUT_DIR = path.join(sandbox, "input");
const OUT = process.env.COMFY_OUTPUT_DIR;

const { projectStorage, deleteProjectFiles } = await import("@/lib/comfy/storage");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.COMFY_OUTPUT_DIR;
  delete process.env.COMFY_INPUT_DIR;
});

const ID = "0c92d508-b583-441b-9f66-b1520427680b";
const SLUG = "the-cold-aisle";

async function write(rel, bytes) {
  const full = path.join(OUT, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, Buffer.alloc(bytes, 1));
}

async function seed() {
  await fs.rm(OUT, { recursive: true, force: true });
  // Slug-keyed, which the old scanner saw.
  await write(`video/${SLUG}/take_00001_.mp4`, 1_000);
  await write(`export/${SLUG}/cut.mp4`, 2_000);
  // ID-keyed, which it did not: the two lanes that actually run.
  await write(`keyframe/projects/${ID}/shots/shot-1/runs/r1_00001_.png`, 4_000);
  await write(`keyframe/projects/${ID}/shots/shot-2/runs/r2_00001_.png`, 8_000);
  await write(`storyboard/${ID}/panel-a/sketch_00001_.png`, 16_000);
  await write(`storyboard/${ID}/panel-b/sketch_00001_.png`, 32_000);
  // A DIFFERENT project's media, which must survive every operation below.
  await write(`keyframe/projects/11111111-2222-3333-4444-555555555555/shots/s/x.png`, 64_000);
  await write("video/another-piece/take.mp4", 128_000);
}

test("a project's total includes the ID-keyed keyframes and sketches", async () => {
  await seed();
  const withId = await projectStorage(SLUG, [], ID);
  assert.equal(withId.bytes, 1_000 + 2_000 + 4_000 + 8_000 + 16_000 + 32_000);
  assert.equal(withId.files, 6);

  // The old behaviour, for contrast: without the id the two ID-keyed roots are
  // invisible and the total is a small fraction of the truth.
  const slugOnly = await projectStorage(SLUG, []);
  assert.equal(slugOnly.bytes, 3_000, "slug-only accounting misses 60,000 of 63,000 bytes");
  assert.ok(
    withId.bytes > slugOnly.bytes * 10,
    "the fixture must make the gap unmistakable, or it is not the defect",
  );
});

test("deleting a project reclaims the keyframes and sketches too", async () => {
  await seed();
  const before = await projectStorage(SLUG, [], ID);
  assert.ok(before.bytes > 0);

  await deleteProjectFiles(SLUG, [], ID);

  const after = await projectStorage(SLUG, [], ID);
  assert.deepEqual(after, { bytes: 0, files: 0 }, "nothing of this project may remain");
  for (const dead of [
    `keyframe/projects/${ID}`,
    `storyboard/${ID}`,
    `video/${SLUG}`,
    `export/${SLUG}`,
  ])
    await assert.rejects(fs.stat(path.join(OUT, dead)), { code: "ENOENT" }, `${dead} survived`);
});

test("another project's media is never touched", async () => {
  await seed();
  await deleteProjectFiles(SLUG, [], ID);
  // The neighbours, byte for byte.
  assert.equal(
    (await fs.stat(path.join(OUT, "keyframe/projects/11111111-2222-3333-4444-555555555555/shots/s/x.png"))).size,
    64_000,
  );
  assert.equal((await fs.stat(path.join(OUT, "video/another-piece/take.mp4"))).size, 128_000);
});

test("a malformed project id reaches no fs.rm", async () => {
  /*
   * The id now reaches `fs.rm`, so it gets the same treatment the slug already
   * had. `path.join(root, "..")` would climb out of the media root, and
   * `path.join(root, "")` collapses to the shared root itself -- which would
   * delete EVERY project's keyframes.
   */
  for (const hostile of ["", ".", "..", "../..", "/", "not-a-uuid", `${ID}/../..`]) {
    await seed();
    await deleteProjectFiles("!!not-a-slug!!", [], hostile);
    const survivors = await projectStorage(SLUG, [], ID);
    assert.equal(
      survivors.bytes,
      63_000,
      `id ${JSON.stringify(hostile)} deleted something; every byte must survive a refused id`,
    );
    assert.equal(
      (await fs.stat(path.join(OUT, "video/another-piece/take.mp4"))).size,
      128_000,
      `id ${JSON.stringify(hostile)} reached another project`,
    );
  }
});

test("a malformed SLUG still lets a valid id do its work, and vice versa", async () => {
  // The two guards are independent: one bad half must not silently disable the
  // other, or a project with an odd slug keeps its keyframes forever.
  await seed();
  await deleteProjectFiles("!!bad!!", [], ID);
  await assert.rejects(fs.stat(path.join(OUT, `keyframe/projects/${ID}`)), { code: "ENOENT" });
  assert.equal((await fs.stat(path.join(OUT, `video/${SLUG}/take_00001_.mp4`))).size, 1_000);

  await seed();
  await deleteProjectFiles(SLUG, [], "not-a-uuid");
  await assert.rejects(fs.stat(path.join(OUT, `video/${SLUG}`)), { code: "ENOENT" });
  assert.equal(
    (await fs.stat(path.join(OUT, `keyframe/projects/${ID}/shots/shot-1/runs/r1_00001_.png`))).size,
    4_000,
  );
});
