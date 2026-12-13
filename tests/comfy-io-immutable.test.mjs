import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-comfy-io-immutable-"));
const inputDir = path.join(tmp, "input");
const outputDir = path.join(tmp, "output");
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const { promoteToInput } = await import("@/lib/comfy/comfy-io");

after(async () => {
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("deterministic output promotion is idempotent but never replaces changed source bytes", async () => {
  const ref = { filename: "frame.png", subfolder: "shots", type: "output" };
  const sourcePath = path.join(outputDir, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(sourcePath), { recursive: true });
  await fs.writeFile(sourcePath, "first output bytes");

  const promoted = await promoteToInput(ref, "ltx_reference_run-output");
  assert.equal(promoted, "ltx_reference_run-output.png");
  assert.equal(await promoteToInput(ref, "ltx_reference_run-output"), promoted);

  await fs.writeFile(sourcePath, "changed output bytes");
  await assert.rejects(
    promoteToInput(ref, "ltx_reference_run-output"),
    /refusing to replace immutable promoted input.*source bytes changed/i,
  );
  assert.equal(
    await fs.readFile(path.join(inputDir, promoted), "utf8"),
    "first output bytes",
  );
});

test("deterministic input promotion freezes a Run-scoped copy and rejects source mutation", async () => {
  const ref = { filename: "upload.png", subfolder: "uploads", type: "input" };
  const sourcePath = path.join(inputDir, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(sourcePath), { recursive: true });
  await fs.writeFile(sourcePath, "first upload bytes");

  const promoted = await promoteToInput(ref, "ltx_reference_run-input");
  assert.equal(promoted, "ltx_reference_run-input.png");
  assert.equal(await promoteToInput(ref, "ltx_reference_run-input"), promoted);

  await fs.writeFile(sourcePath, "changed upload bytes");
  await assert.rejects(
    promoteToInput(ref, "ltx_reference_run-input"),
    /refusing to replace immutable promoted input.*source bytes changed/i,
  );
  assert.equal(
    await fs.readFile(path.join(inputDir, promoted), "utf8"),
    "first upload bytes",
  );
});

test("deterministic promotion rejects a preexisting symlink destination", async () => {
  const ref = { filename: "symlink-source.png", subfolder: "shots", type: "output" };
  const sourcePath = path.join(outputDir, ref.subfolder, ref.filename);
  const mutableTarget = path.join(inputDir, "mutable-target.png");
  const destinationPath = path.join(inputDir, "ltx_reference_symlink.png");
  await fs.mkdir(path.dirname(sourcePath), { recursive: true });
  await fs.mkdir(inputDir, { recursive: true });
  await fs.writeFile(sourcePath, "same bytes");
  await fs.writeFile(mutableTarget, "same bytes");
  await fs.symlink(mutableTarget, destinationPath);

  await assert.rejects(
    promoteToInput(ref, "ltx_reference_symlink"),
    /refusing non-regular immutable promoted input destination/i,
  );
  assert.equal((await fs.lstat(destinationPath)).isSymbolicLink(), true);
});
