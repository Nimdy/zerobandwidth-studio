/**
 * TAGS AT CREATION: a script tags its test renders as it makes them (owner,
 * 2026-09-28: seventeen test renders landed untagged in his Runs). `POST
 * /api/lab/runs` takes `tags` BESIDE the closed intent; they land in the
 * take's curation row and nowhere else.
 *
 *   1. The same admission with and without tags writes byte-identical ledger
 *      payloads, receipt events (their ids included, so their digests) and
 *      source digests, each on its own fresh database with a fixed Run id and
 *      clock; only lab_runs.tags_json differs.
 *   2. Through the route: the tags land on every seed's take; malformed tags
 *      are a 400 in the PATCH rule's words; a key the intent has no field for
 *      is still refused by name beside them.
 *
 * Break-tested 2026-09-28: carrying the tags into the source snapshot (the
 * prompt) turns 1 red at the payload; dropping them at the insert turns 1 and
 * 2 red at tags_json.
 */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

function admitInChild(tags) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lab-delete-tags-"));
  const out = execFileSync(process.execPath, [
    "--experimental-strip-types", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning",
    "--conditions", "react-server", "--import", "./tests/setup.mjs", "tests/fixtures/lab-delete-tags-child.mjs", tags ? JSON.stringify(tags) : "none",
  ], { env: { ...process.env, COCKPIT_DB_PATH: path.join(dir, "cockpit.db") }, encoding: "utf8", timeout: 120_000 });
  return JSON.parse(out);
}

test("1. with and without tags, the payload, every receipt event and the source digest are byte-identical", () => {
  const plain = admitInChild(null);
  const tagged = admitInChild(["test", "swimlane-audit"]);
  assert.equal(tagged.payload, plain.payload, "the ledger payload");
  assert.ok(plain.events.length >= 5);
  assert.deepEqual(tagged.events, plain.events, "every receipt event, its id (a digest of its content) included");
  assert.equal(tagged.sourceSha256, plain.sourceSha256);
  assert.equal(plain.tags, "[]");
  assert.deepEqual(JSON.parse(tagged.tags), ["test", "swimlane-audit"], "and the tags are on the take");
  assert.ok(!tagged.payload.includes("swimlane-audit") && !JSON.stringify(tagged.events).includes("swimlane-audit"));
});

test("2. through the route: tags land on every seed's take; bad tags and unknown keys are refused by name", async () => {
  /* A route file has no seam: its own admitLabRuns is served through mock.module, the real admission with no worker kicked. */
  const lab = await import("@/lib/lab/lab-run-server");
  const served = mock.module("@/lib/lab/lab-run-server", {
    namedExports: { ...lab, admitLabRuns: (request, overrides = {}, scope, curation) => lab.admitLabRuns(request, { ...overrides, ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" }, scope, curation) },
  });
  after(() => served.restore());
  const route = await import("@/app/api/lab/runs/route");
  const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
  const { readLabRunForWorker } = await import("@/lib/lab/lab-store");
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === "z-image-turbo");
  const intent = { mode: "image", packageId: "z-image-turbo", expectedRevision: `${entry.id}@sha256:${entry.expectedRawSha256}`, prompt: "a lamp", inputs: [], slotValues: { width: 1024, height: 576 }, seeds: [1, 2] };
  const post = async (body) => {
    const response = await route.POST(new Request("http://localhost/api/lab/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const made = await post({ ...intent, tags: [" test ", "test", "swimlane-audit"] });
  assert.equal(made.status, 202, JSON.stringify(made.body));
  for (const run of made.body.runs) assert.deepEqual(readLabRunForWorker(run.runId).tags, ["test", "swimlane-audit"], "trimmed, each once, on every seed");
  const bad = await post({ ...intent, tags: ["x".repeat(41)] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /tags must be up to 12 words of up to 40 characters/);
  const unknown = await post({ ...intent, tags: ["test"], characterId: "c" });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /no field for characterId/);
  const untagged = await post({ ...intent, seeds: [3] });
  assert.deepEqual(readLabRunForWorker(untagged.body.runs[0].runId).tags, []);
});
