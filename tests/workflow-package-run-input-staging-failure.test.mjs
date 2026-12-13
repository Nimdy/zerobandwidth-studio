import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stageWorkflowPackageRunInput, discardUnregisteredWorkflowPackageRunInputBundle } from "@/lib/projects/workflow-package-run-inputs";
import { createWorkflowPackageJobAdmitting } from "@/lib/projects/gpu-job-store";

assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
async function fixture(runId = randomUUID(), role = "source-image") {
  const bytes = Buffer.from(`${runId}/${role}`);
  const sourcePath = path.join(process.env.COMFY_OUTPUT_DIR, `${runId}-${role}.png`);
  await fs.writeFile(sourcePath, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const directory = path.join(process.env.COMFY_INPUT_DIR, "zerobandwidth-runs", runId);
  return { directory, claim: path.join(directory, `.${role}-0.binding.json`), destination: path.join(directory, `${role}-0-${sha256}.png`),
    input: { runId, role, ordinal: 0, mediaKind: "image", extension: "png", sourcePath, expectedSource: { sha256, byteLength: bytes.length } } };
}
const diskFailure = () => Object.assign(new Error("injected artifact link failure"), { code: "ENOSPC" });

test("a second-input publish failure removes its own orphan claim so the completed first input can be discarded", async t => {
  const first = await fixture();
  const prepared = await stageWorkflowPackageRunInput(first.input);
  const before = (await fs.readdir(first.directory)).sort();
  const second = await fixture(first.input.runId, "second-source-image");
  const originalLink = fs.link;
  let reached = false;
  t.mock.method(fs, "link", async (from, to) => {
    if (to === second.destination) { reached = true; await fs.access(second.claim); throw diskFailure(); }
    return originalLink(from, to);
  });
  await assert.rejects(stageWorkflowPackageRunInput(second.input), /injected artifact link failure/);
  assert.equal(reached, true, "the failure occurs after the claim was published, not before staging");
  assert.deepEqual((await fs.readdir(first.directory)).sort(), before, "only the completed first input remains");
  assert.deepEqual(await discardUnregisteredWorkflowPackageRunInputBundle([prepared]), { outcome: "discarded" });
  await assert.rejects(fs.access(first.directory), { code: "ENOENT" });
  t.mock.restoreAll();
  const retried = await stageWorkflowPackageRunInput(second.input);
  assert.equal(retried.sha256, second.input.expectedSource.sha256);
  assert.deepEqual(await discardUnregisteredWorkflowPackageRunInputBundle([retried]), { outcome: "discarded" });
});

test("a failed replay never removes a claim it reused from an earlier staging attempt", async t => {
  const f = await fixture();
  await stageWorkflowPackageRunInput(f.input);
  const before = await fs.readFile(f.claim);
  const beforeStat = await fs.stat(f.claim);
  await fs.unlink(f.destination);
  const originalLink = fs.link;
  t.mock.method(fs, "link", async (from, to) => {
    if (to === f.destination) throw diskFailure();
    return originalLink(from, to);
  });
  await assert.rejects(stageWorkflowPackageRunInput(f.input), /injected artifact link failure/);
  assert.deepEqual(await fs.readFile(f.claim), before);
  assert.equal((await fs.stat(f.claim)).ino, beforeStat.ino);
  assert.deepEqual(await fs.readdir(f.directory), [path.basename(f.claim)]);
});

test("failed staging preserves a replaced claim, existing destination and newly durable Run", async t => {
  for (const mode of ["replaced-claim", "changed-claim", "destination", "durable-run"]) {
    await t.test(mode, async t => {
      const f = await fixture();
      const originalLink = fs.link;
      let expectedClaim;
      t.mock.method(fs, "link", async (from, to) => {
        if (to !== f.destination) return originalLink(from, to);
        if (mode === "replaced-claim") {
          const original = await fs.readFile(f.claim);
          await fs.unlink(f.claim); await fs.writeFile(f.claim, original);
          await originalLink(f.claim, path.join(f.directory, "replacement-alias"));
        }
        if (mode === "changed-claim") { const changed = await fs.readFile(f.claim); changed[0] = "[".charCodeAt(0); await fs.chmod(f.claim, 0o644); await fs.writeFile(f.claim, changed); }
        if (mode === "destination") await fs.writeFile(f.destination, "keep existing artifact");
        if (mode === "durable-run") createWorkflowPackageJobAdmitting({ id: f.input.runId, resourceType: "item", resourceId: `fixture-${f.input.runId}`, payload: { packageId: "fixture" } });
        expectedClaim = await fs.readFile(f.claim);
        throw diskFailure();
      });
      await assert.rejects(stageWorkflowPackageRunInput(f.input), /injected artifact link failure/);
      assert.deepEqual(await fs.readFile(f.claim), expectedClaim, mode);
      if (mode === "destination") assert.equal(await fs.readFile(f.destination, "utf8"), "keep existing artifact");
      assert.equal((await fs.readdir(f.directory)).some(name => name.endsWith(".tmp")), false, "private temporaries are released");
    });
  }
});

test("a binding remains visibly publishing until its artifact settles so a concurrent replay cannot race orphan cleanup", async t => {
  const f = await fixture();
  const originalLink = fs.link;
  const originalRm = fs.rm;
  let releaseFirst;
  const hold = new Promise(resolve => { releaseFirst = resolve; });
  let firstAtArtifact;
  const artifactReached = new Promise(resolve => { firstAtArtifact = resolve; });
  let replayAtClaim;
  const replayReached = new Promise(resolve => { replayAtClaim = resolve; });
  let claims = 0;
  let artifacts = 0;
  let firstArtifactTemporary;
  let firstArtifactCleanupLinks;
  t.mock.method(fs, "link", async (from, to) => {
    if (to === f.claim) { claims++; if (claims === 2) replayAtClaim(); }
    if (to === f.destination) { artifacts++; if (artifacts === 1) { firstArtifactTemporary = from; firstAtArtifact(); await hold; } }
    return originalLink(from, to);
  });
  t.mock.method(fs, "rm", async (file, options) => {
    if (file === firstArtifactTemporary && firstArtifactCleanupLinks === undefined) firstArtifactCleanupLinks = (await fs.stat(f.claim)).nlink;
    return originalRm(file, options);
  });
  const first = stageWorkflowPackageRunInput(f.input);
  await artifactReached;
  const replay = stageWorkflowPackageRunInput(f.input);
  try {
    await replayReached;
    assert.equal((await fs.stat(f.claim)).nlink, 2, "our private publication link keeps peer publishers waiting");
    assert.equal(artifacts, 1);
  } finally { releaseFirst(); }
  const [a, b] = await Promise.all([first, replay]);
  assert.deepEqual(a, b);
  assert.equal(firstArtifactCleanupLinks, 2, "the artifact's private link is released before peers see a settled claim");
  assert.equal((await fs.stat(f.claim)).nlink, 1);
  assert.equal((await fs.readdir(f.directory)).length, 2);
});
