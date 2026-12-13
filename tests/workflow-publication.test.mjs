import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { sha256Hex } from "@/lib/comfy/template-parity";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import {
  getWorkflowPublicationSnapshot,
  publishWorkflowArtifact,
  WorkflowPublicationError,
} from "@/lib/comfy/workflow-publication";

test("publication status reads are pure and report a missing exact Visual revision", async (t) => {
  const fixture = await visualFixture(t);
  const target = path.join(fixture.libraryRoot, ...fixture.targetRelativePath.split("/"));

  const snapshot = await getWorkflowPublicationSnapshot(fixture.options);

  assert.equal(snapshot.libraryAvailable, true);
  assert.deepEqual(snapshot.byState, {
    exact: 0,
    drifted: 0,
    missing: 1,
    "source-invalid": 0,
    "library-unavailable": 0,
    "unsafe-target": 0,
  });
  assert.equal(snapshot.items[0].state, "missing");
  assert.equal(snapshot.items[0].revisionId, fixture.revisionId);
  assert.equal(snapshot.items[0].targetRelativePath, fixture.targetRelativePath);
  await assert.rejects(() => lstat(target), (error) => error?.code === "ENOENT");
  assert.deepEqual(await readdir(fixture.libraryRoot), []);
});

test("an unavailable library is reported without creating it", async (t) => {
  const fixture = await visualFixture(t, { createLibrary: false });

  const snapshot = await getWorkflowPublicationSnapshot(fixture.options);

  assert.equal(snapshot.libraryAvailable, false);
  assert.equal(snapshot.items[0].state, "library-unavailable");
  assert.equal(snapshot.items[0].message.includes(fixture.parent), false);
  await assert.rejects(() => lstat(fixture.libraryRoot), (error) => error?.code === "ENOENT");
});

test("source drift reports the pinned identity rather than blessing observed bytes", async (t) => {
  const fixture = await visualFixture(t);
  const changed = Buffer.from(
    '{"last_node_id":2,"last_link_id":0,"nodes":[{"id":2,"type":"Changed"}],"links":[]}\n',
  );
  await writeFile(path.join(fixture.parent, "templates", "visual.json"), changed);

  const snapshot = await getWorkflowPublicationSnapshot(fixture.options);

  assert.equal(snapshot.items[0].state, "source-invalid");
  assert.equal(snapshot.items[0].expectedRawSha256, sha256Hex(fixture.raw));
  assert.equal(snapshot.items[0].revisionId, fixture.revisionId);
  assert.notEqual(snapshot.items[0].expectedRawSha256, sha256Hex(changed));
});

test("publication status distinguishes exact bytes from preserved drift", async (t) => {
  const fixture = await visualFixture(t);
  const target = path.join(fixture.libraryRoot, ...fixture.targetRelativePath.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, fixture.raw);

  let snapshot = await getWorkflowPublicationSnapshot(fixture.options);
  assert.equal(snapshot.items[0].state, "exact");
  assert.equal(snapshot.items[0].observedRawSha256, sha256Hex(fixture.raw));

  const drift = Buffer.from("{\"changed\":true}\n");
  await writeFile(target, drift);
  snapshot = await getWorkflowPublicationSnapshot(fixture.options);
  assert.equal(snapshot.items[0].state, "drifted");
  assert.equal(snapshot.items[0].observedRawSha256, sha256Hex(drift));
  assert.deepEqual(await readFile(target), drift);
});

test("publishing copies exact source bytes atomically and is idempotent", async (t) => {
  const fixture = await visualFixture(t);
  const target = path.join(fixture.libraryRoot, ...fixture.targetRelativePath.split("/"));
  const unrelated = path.join(fixture.libraryRoot, "manual-local.json");
  await writeFile(unrelated, "manual evidence\n");

  const first = await publishWorkflowArtifact("visual", fixture.revisionId, fixture.options);
  const firstStat = await stat(target);
  const second = await publishWorkflowArtifact("visual", fixture.revisionId, fixture.options);
  const secondStat = await stat(target);

  assert.equal(first.outcome, "published");
  assert.equal(first.publication.state, "exact");
  assert.equal(second.outcome, "already-exact");
  assert.deepEqual(await readFile(target), fixture.raw);
  assert.equal(firstStat.ino, secondStat.ino);
  assert.equal(firstStat.mtimeMs, secondStat.mtimeMs);
  assert.equal(firstStat.mode & 0o777, 0o644);
  assert.equal(await readFile(unrelated, "utf8"), "manual evidence\n");
});

test("publishing refuses stale revisions and never overwrites drift", async (t) => {
  const fixture = await visualFixture(t);
  const target = path.join(fixture.libraryRoot, ...fixture.targetRelativePath.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  const drift = Buffer.from("{\"manual\":true}\n");
  await writeFile(target, drift);

  await assert.rejects(
    () => publishWorkflowArtifact("visual", "visual@sha256:stale", fixture.options),
    (error) => error instanceof WorkflowPublicationError && error.code === "stale-revision",
  );
  await assert.rejects(
    () => publishWorkflowArtifact("visual", fixture.revisionId, fixture.options),
    (error) => error instanceof WorkflowPublicationError && error.code === "target-drift",
  );
  assert.deepEqual(await readFile(target), drift);
});

test("a symlinked publication ancestor is blocked without touching its destination", async (t) => {
  const fixture = await visualFixture(t);
  const outside = path.join(fixture.parent, "outside");
  await mkdir(outside);
  await symlink(outside, path.join(fixture.libraryRoot, "ZeroBandwidth Baselines"));

  const snapshot = await getWorkflowPublicationSnapshot(fixture.options);
  assert.equal(snapshot.items[0].state, "unsafe-target");
  await assert.rejects(
    () => publishWorkflowArtifact("visual", fixture.revisionId, fixture.options),
    (error) => error instanceof WorkflowPublicationError && error.code === "unsafe-target",
  );
  assert.deepEqual(await readdir(outside), []);
});

test("API artifacts and artifacts without a publication target cannot be published", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "workflow-publication-api-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const templatesRoot = path.join(parent, "templates");
  const libraryRoot = path.join(parent, "workflows");
  await mkdir(templatesRoot);
  await mkdir(libraryRoot);
  const raw = Buffer.from('{"1":{"class_type":"Test","inputs":{}}}\n');
  await writeFile(path.join(templatesRoot, "api.json"), raw);
  const manifest = [manifestEntry("api", "api.json", raw, "api", null)];
  const options = { libraryRoot, catalogReadOptions: { templatesRoot, manifest } };

  const snapshot = await getWorkflowPublicationSnapshot(options);
  assert.equal(snapshot.items.length, 0);
  await assert.rejects(
    () => publishWorkflowArtifact("api", `api@sha256:${sha256Hex(raw)}`, options),
    (error) => error instanceof WorkflowPublicationError && error.code === "not-publishable",
  );
});

test("no artifact publishes to ComfyUI's Workflows tab any more", () => {
  /*
   * This named the three curated 2.3 baselines that the cockpit surfaced in the
   * user's ComfyUI library. All three were `example_workflows/LTX-2.3_*` Visual
   * documents, deleted in the 2.3 purge (2026-08-18) along with the other nine.
   *
   * Publication is not gone as a capability — `publishWorkflowArtifact` and its
   * refusals are unchanged, and this file still pins them. What is gone is any
   * artifact CLAIMING a target: a `publicationTarget` naming a file that is not
   * in the tree would publish a broken path into a user's ComfyUI on the first
   * successful publish, which is worse than publishing nothing.
   */
  for (const entry of WORKFLOW_CATALOG_MANIFEST) {
    assert.equal(
      entry.publicationTarget,
      null,
      `${entry.id} declares a publication target with no curated baseline behind it`,
    );
  }
});

async function visualFixture(t, { createLibrary = true } = {}) {
  const parent = await mkdtemp(path.join(os.tmpdir(), "workflow-publication-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const templatesRoot = path.join(parent, "templates");
  const libraryRoot = path.join(parent, "workflows");
  await mkdir(templatesRoot);
  if (createLibrary) await mkdir(libraryRoot);
  const raw = Buffer.from(
    '{"last_node_id":1,"last_link_id":0,"nodes":[{"id":1,"type":"Test"}],"links":[]}\n',
  );
  await writeFile(path.join(templatesRoot, "visual.json"), raw);
  const targetRelativePath = "ZeroBandwidth Baselines/Test/visual.json";
  const manifest = [manifestEntry("visual", "visual.json", raw, "ui", targetRelativePath)];
  return {
    parent,
    raw,
    libraryRoot,
    targetRelativePath,
    revisionId: `visual@sha256:${sha256Hex(raw)}`,
    options: { libraryRoot, catalogReadOptions: { templatesRoot, manifest } },
  };
}

function manifestEntry(id, relativePath, raw, format, publicationTarget) {
  return {
    id,
    displayName: id,
    relativePath,
    expectedRawSha256: sha256Hex(raw),
    provenanceClass: format === "ui" ? "reference" : "canonical",
    format,
    operationalStatus: "unverified",
    artifactRole: format === "ui" ? "visual-editor" : "execution",
    declaredSlots: [],
    declaredArtifacts: [],
    sourceProvenance: {
      label: "Test source",
      verification: "local-only",
      upstreamUrl: null,
      upstreamRevision: null,
    },
    publicationTarget,
  };
}
