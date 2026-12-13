/**
 * COMPARE VERDICTS, SERVER SIDE (lab plan step 7).
 *
 * Through the real route, the real Lab admission (two Runs whose recipes
 * differ in exactly their seed), real receipts and the isolated database. A
 * verdict is stored once and read against BOTH Runs, and the comparison it
 * was given under is computed on the server from the two receipts, never
 * taken from the request: a body that tries to say "controlled" is refused as
 * a key the verdict does not have.
 *
 * Break-tested 2026-09-26: storing `comparison: "controlled"` whatever the
 * receipts say (skipping `labRunComparison`) fails the second test, where the
 * pair differs in two knobs.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const route = await import("@/app/api/lab/verdicts/route");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const FORK = packages.LTX25_LAB_I2V_PACKAGE_ID;
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const revision = (id) => { const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id); return `${entry.id}@sha256:${entry.expectedRawSha256}`; };

async function admit(seed, slotValues = {}) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
  const start = await inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
  const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: FORK, expectedRevision: revision(FORK), prompt: "the tide comes in", inputs: [start.sha256], slotValues: { ...GEOMETRY, ...slotValues }, seeds: [seed],
  }), NO_KICK);
  return run.runId;
}

const post = (body) => route.POST(new Request("http://cockpit.test/api/lab/verdicts", { method: "POST", body: JSON.stringify(body) }));
const get = (query) => route.GET({ nextUrl: new URL(`http://cockpit.test/api/lab/verdicts?${query}`) });

test("a verdict is stored once, read against both Runs, and records the comparison the server computed from both receipts", async () => {
  const a = await admit(1);
  const b = await admit(2);
  const saved = await post({ a, b, verdict: "b-better", note: "B holds the horizon" });
  assert.equal(saved.status, 201);
  const body = await saved.json();
  assert.equal(body.verdict.comparison, "controlled");
  assert.equal(body.verdict.knob, "slot:seed", "the one knob, read from the receipts");
  assert.equal(body.comparison.verdict, "controlled");
  const forA = (await (await get(`run=${a}`)).json()).verdicts;
  const forB = (await (await get(`run=${b}`)).json()).verdicts;
  assert.deepEqual(forA.map((record) => record.verdictId), [body.verdict.verdictId]);
  assert.deepEqual(forB.map((record) => record.verdictId), [body.verdict.verdictId], "the same one verdict, against both Runs");
  const pair = (await (await get(`a=${b}&b=${a}`)).json()).verdicts;
  assert.equal(pair.length, 1, "a pair is read in either order");
  assert.equal(pair[0].note, "B holds the horizon");
});

test("a pair that differs in two knobs is recorded as not controlled, whatever the page thought", async () => {
  const a = await admit(3);
  const b = await admit(4, { saveCrf: 12 });
  const body = await (await post({ a, b, verdict: "a-better" })).json();
  assert.equal(body.verdict.comparison, "not-controlled");
  assert.equal(body.verdict.knob, null);
  assert.equal(body.verdict.note, "");
});

test("a verdict refuses what it is not: one Run twice, an unknown verdict, an extra key, a note too long, a Run that does not exist", async () => {
  const a = await admit(5);
  const b = await admit(6);
  assert.equal((await post({ a, b: a, verdict: "same" })).status, 400);
  assert.equal((await post({ a, b, verdict: "great" })).status, 400);
  const extra = await post({ a, b, verdict: "same", comparison: "controlled" });
  assert.equal(extra.status, 400);
  assert.match((await extra.json()).error, /comparison is not part of it/);
  assert.equal((await post({ a, b, verdict: "same", note: "x".repeat(2001) })).status, 400);
  assert.equal((await post({ a, b: randomUUID(), verdict: "same" })).status, 404);
  assert.equal((await route.POST(new Request("http://cockpit.test/api/lab/verdicts", { method: "POST", body: "[]" }))).status, 400);
  assert.equal((await get("x=1")).status, 400);
  assert.deepEqual((await (await get(`run=${randomUUID()}`)).json()).verdicts, []);
});
