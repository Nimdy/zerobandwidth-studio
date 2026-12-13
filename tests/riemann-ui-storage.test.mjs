/**
 * THE DATA VIEW'S STORAGE SECTION (P15-T06), mounted with fetch intercepted: nothing is read until "Measure storage",
 * nothing is sent until the operator confirms one run's removal, the request is exactly `{apiVersion}` to that run's
 * cleanup route, and the answer is shown file by file with size and SHA-256. The pure readings never invent a value
 * and refuse a cleanup answer whose removed entries carry no digest.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";

const ui = await import("@/lib/riemann/ui/storage");

const RUN = "00000001-1111-4222-8333-444444444444";
const ATTEMPT = "00000002-1111-4222-8333-444444444444";
const SHA = "a".repeat(64);
const report = (retained = true) => ({
  apiVersion: "riemann-api/v1", requestId: "r",
  storage: {
    schema: "riemann-storage-report/v1", measuredAt: "2026-12-01T22:00:00Z",
    filesystem: { availableBytes: "1000000000", totalBytes: "4000000000" },
    artifacts: { byKind: [{ kind: "zre", owner: "riemann", records: 2, objects: 2, byteLength: "2048" }, { kind: "forensic-export", owner: "forensics", records: 1, objects: 1, byteLength: "512" }], onDisk: { objects: 3, byteLength: "4096" }, unrecorded: { objects: 1, byteLength: "100" } },
    uploads: { stagingFiles: 0, byteLength: "0" },
    attempts: { directories: 3, byteLength: "900", activeRuns: 0, withoutRecord: 0 },
    retained: retained
      ? { attempts: [{ runId: RUN, attemptId: ATTEMPT, operation: "pack", state: "cancelled", reasonCode: "CANCELLED", settledAt: "2026-12-01T21:00:00Z", files: [{ path: `attempts/${ATTEMPT}/output.zre`, kind: "partial-output", byteLength: "700" }], byteLength: "700", cleanups: 0 }], runs: 1, files: 1, byteLength: "700", truncated: false }
      : { attempts: [], runs: 0, files: 0, byteLength: "0", truncated: false },
    policy: "Nothing here is removed automatically.",
  },
});
const cleanupAnswer = { apiVersion: "riemann-api/v1", requestId: "r", cleanup: { runId: RUN, attemptId: ATTEMPT, removed: [{ path: `attempts/${ATTEMPT}/output.zre`, kind: "partial-output", byteLength: "700", sha256: SHA }], kept: [], removedBytes: "700", record: { cleanupId: "00000003-1111-4222-8333-444444444444" } } };
const respond = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");

test("the readings keep the server's numbers and refuse what they cannot read", () => {
  const view = ui.parseStorageReport(report());
  assert.equal(view.retained.length, 1);
  assert.equal(view.retained[0].files[0].path, `attempts/${ATTEMPT}/output.zre`);
  assert.equal(view.unrecorded.objects, 1);
  assert.equal(ui.parseStorageReport({ storage: { schema: "riemann-storage-report/v2" } }), null, "another report version is not read as this one");
  // A host path or a path escape is never shown as a retained file.
  const hostile = report();
  hostile.storage.retained.attempts[0].files = [{ path: "/srv/data/riemann/attempts/x/output.zre", kind: "partial-output", byteLength: "1" }, { path: "attempts/../artifacts/aa", kind: "staging", byteLength: "1" }];
  assert.equal(ui.parseStorageReport(hostile).retained.length, 0);
  assert.ok(ui.parseCleanup(cleanupAnswer));
  const noDigest = structuredClone(cleanupAnswer);
  delete noDigest.cleanup.removed[0].sha256;
  assert.equal(ui.parseCleanup(noDigest), null, "a removal without its SHA-256 is not reported as one");
  assert.match(ui.keptReasonWords("hard_linked"), /another link shares these bytes/);
});

test("Storage reads nothing on mount, measures on request, and removes one run's files only after a confirmation, with exactly {apiVersion}", async () => {
  const requests = [];
  const realFetch = globalThis.fetch;
  let removed = false;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), body: init.body ?? null, type: init.headers?.["content-type"] ?? null });
    if (method === "GET" && url === "/api/riemann/storage") return respond(200, report(!removed));
    if (method === "POST" && url === `/api/riemann/runs/${RUN}/cleanup`) { removed = true; return respond(200, cleanupAnswer); }
    return respond(404, { error: { code: "NOT_FOUND", message: String(url) } });
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/riemann/riemann-storage", "@/components/rnd/riemann/riemann-kit"] });
  try {
    const { RiemannStorage } = await runtime.load("@/components/rnd/riemann/riemann-storage");
    const draw = () => runtime.render(RiemannStorage, {});
    await runtime.flushEffects();
    let tree = draw();
    assert.equal(requests.length, 0, "mounting reads nothing");
    assert.match(textOf(tree), /Nothing is removed automatically/);

    await clickRendered(renderedButton(tree, "Measure storage"));
    tree = draw();
    let text = textOf(tree);
    assert.deepEqual(requests.map((r) => `${r.method} ${r.url}`), ["GET /api/riemann/storage"]);
    assert.match(text, /Without a record 1 · 100 bytes \(kept; never removed here\)/);
    assert.match(text, /forensic-export \(forensics reference\)/);
    assert.match(text, new RegExp(`attempts/${ATTEMPT}/output\\.zre · partial output · 700 bytes`));

    await clickRendered(renderedButton(tree, "Remove 1 file (700 bytes)"));
    tree = draw();
    assert.equal(requests.filter((r) => r.method === "POST").length, 0, "asking is not removing");
    assert.match(textOf(tree), /Remove exactly the 1 file listed above from this run's attempt directory\? Artifacts, inputs and originals are not touched\./);
    await clickRendered(renderedButton(tree, "Keep them"));
    tree = draw();
    assert.equal(requests.filter((r) => r.method === "POST").length, 0, "keeping sends nothing");

    await clickRendered(renderedButton(tree, "Remove 1 file (700 bytes)"));
    await clickRendered(renderedButton(draw(), "Confirm removal"));
    tree = draw();
    text = textOf(tree);
    const posts = requests.filter((r) => r.method === "POST");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, `/api/riemann/runs/${RUN}/cleanup`);
    assert.deepEqual(JSON.parse(posts[0].body), { apiVersion: "riemann-api/v1" });
    assert.equal(posts[0].type, "application/json");
    assert.match(text, /Removed 1 file \(700 bytes\)/);
    assert.match(text, new RegExp(`attempts/${ATTEMPT}/output\\.zre · 700 bytes · sha-256 ${SHA}`));
    assert.match(text, /the receipt is unchanged/);
    assert.match(text, /No settled run left partial or staging files\./, "measured again after the removal");
    assert.equal(renderedNodes(tree, (n) => n.type === "button" && /^Remove /.test(renderedText(n))).length, 0);
  } finally {
    runtime.dispose();
    globalThis.fetch = realFetch;
  }
});
