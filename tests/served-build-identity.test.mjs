/**
 * GET /api/health REPORTS WHICH BUILD THIS NEXT PROCESS SERVES (orchestration unit 5, 2026-11-23).
 *
 * `build: { buildId, slot, servedRevision }` is what the deploy activator (`scripts/spark/activate-next-slot.py`)
 * compares with the build it installed, and after a rollback the build it restored. The reading was lifted from the
 * forensic acquisition context (`lib/forensics/build-identity.ts`), which now calls it; the forensic record keeps
 * exactly the values it recorded before.
 *
 * Driven through the real route and the real readers, with `process.cwd()` pointed at a temporary application tree
 * and `ZB_NEXT_DIST_DIR` set as start-next.sh sets it. ComfyUI's probe is answered by a stand-in in this process.
 *
 * Break-tested 2026-11-23 on the Spark, each seen red, then restored and its SHA-256 checked:
 *   - the route without the build block -> 1;
 *   - the served reading re-read on every request instead of kept -> 1 (its second request);
 *   - servedRevision taken from the pointer whatever slot it names -> 3.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const comfy = createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
await new Promise((resolve) => comfy.listen(0, "127.0.0.1", resolve));
process.env.COMFY_URL = `http://127.0.0.1:${comfy.address().port}`;
const previousDist = process.env.ZB_NEXT_DIST_DIR;
process.env.ZB_NEXT_DIST_DIR = ".next/slot-b";
const { GET } = await import("@/app/api/health/route");
const { readBuildIdentityFiles, resolveDistPath } = await import("@/lib/system/build-identity");
const { captureForensicAcquisitionContext } = await import("@/lib/forensics/build-identity");

const repo = process.cwd();
const roots = [];
after(() => {
  process.chdir(repo);
  if (previousDist === undefined) delete process.env.ZB_NEXT_DIST_DIR; else process.env.ZB_NEXT_DIST_DIR = previousDist;
  comfy.close();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function tree(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "zb-served-build-")));
  roots.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

async function inside(root, read) {
  process.chdir(root);
  try { return await read(); } finally { process.chdir(repo); }
}

test("1. GET /api/health carries the served slot, its BUILD_ID and the pointer's revision line, beside the host fields", async () => {
  const root = tree({
    ".next/slot-b/BUILD_ID": "fYFLZFTm9knMvDAW0ot1k\n",
    ".next/slot-a/BUILD_ID": "rHXcg-ka6MQ3ScMLXin4b\n",
    ".zb-next-slot": "slot-b\n8764569 BUILD_ID=fYFLZFTm9knMvDAW0ot1k 2026-11-23T09:27:01+00:00\n",
  });
  const response = await inside(root, () => GET());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.build, { buildId: "fYFLZFTm9knMvDAW0ot1k", slot: "slot-b", servedRevision: "8764569 BUILD_ID=fYFLZFTm9knMvDAW0ot1k 2026-11-23T09:27:01+00:00" });
  assert.equal(body.online, true);
  assert.equal(typeof body.profileId, "string");
  assert.equal(typeof body.hostLabel, "string");

  // 2. The process keeps what it served: a slot rewritten on disk under it does not change the answer.
  fs.writeFileSync(path.join(root, ".next/slot-b/BUILD_ID"), "rewritten-under-a-running-server\n");
  fs.writeFileSync(path.join(root, ".zb-next-slot"), "slot-a\nsomething else\n");
  const again = await (await inside(root, () => GET())).json();
  assert.deepEqual(again.build, body.build, "the served identity is the one the process started with");
});

test("3. the revision line belongs to the served slot only; a missing BUILD_ID and a plain .next read as null", async () => {
  const root = tree({
    ".next/slot-b/BUILD_ID": "B\n",
    ".next/BUILD_ID": "PLAIN\n",
    ".zb-next-slot": "slot-a\nrevision of slot-a\n",
  });
  assert.deepEqual(await readBuildIdentityFiles(root, ".next/slot-b"),
    { distPath: path.join(root, ".next/slot-b"), buildId: "B", servedRevision: null, slot: "slot-b" });
  fs.writeFileSync(path.join(root, ".zb-next-slot"), "slot-b\nrevision of slot-b\n");
  assert.equal((await readBuildIdentityFiles(root, ".next/slot-b")).servedRevision, "revision of slot-b");
  assert.deepEqual(await readBuildIdentityFiles(root, ".next"),
    { distPath: path.join(root, ".next"), buildId: "PLAIN", servedRevision: null, slot: null });
  assert.equal((await readBuildIdentityFiles(root, ".next/slot-a")).buildId, null);
});

test("4. a dist directory outside the tree is refused by the reader, as the forensic record always refused it", async () => {
  const root = tree({ ".next/slot-a/BUILD_ID": "A\n" });
  assert.throws(() => resolveDistPath(root, "../elsewhere"), /outside the application tree/);
  assert.throws(() => resolveDistPath(root, ""), /outside the application tree/);
  await assert.rejects(readBuildIdentityFiles(root, "../elsewhere"), /outside the application tree/);
});

test("5. the forensic acquisition context records the same build identity through the lifted reader", async () => {
  const root = tree({
    ".next/slot-b/BUILD_ID": "fYFLZFTm9knMvDAW0ot1k\n",
    ".next/slot-b/server/app-paths-manifest.json": "{}\n",
    ".zb-next-slot": "slot-b\n8764569 BUILD_ID=fYFLZFTm9knMvDAW0ot1k 2026-11-23T09:27:01+00:00\n",
    "package-lock.json": "{}\n",
  });
  const context = await inside(root, () => captureForensicAcquisitionContext());
  assert.equal(context.buildIdentity.schema, "forensic-application-build/v1");
  assert.equal(context.buildIdentity.buildId, "fYFLZFTm9knMvDAW0ot1k");
  assert.equal(context.buildIdentity.servedRevision, "8764569 BUILD_ID=fYFLZFTm9knMvDAW0ot1k 2026-11-23T09:27:01+00:00");
  assert.equal(context.buildIdentity.qualification, "recorded-production-build");
  assert.deepEqual(Object.keys(context.buildIdentity), ["schema", "commit", "worktreeDiffSha256", "servedRevision", "buildId",
    "runtime", "packageLockSha256", "routeManifestSha256", "qualification", "limitation"]);
  process.env.ZB_NEXT_DIST_DIR = "../outside";
  try {
    await assert.rejects(inside(root, () => captureForensicAcquisitionContext()), /outside the application tree/);
  } finally { process.env.ZB_NEXT_DIST_DIR = ".next/slot-b"; }
});
