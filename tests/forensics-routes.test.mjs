import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";

const buildIdentity = { schema: "test-build/v1", commit: "a".repeat(40) };
mock.module("@/lib/forensics/build-identity", { namedExports: {
  captureForensicAcquisitionContext: async () => ({ buildSha: forensicHash(buildIdentity), buildIdentity, hostQualification: { profileId: "fixture", forensicAnalyzerQualification: "not-run" } }),
} });
const cases = await import("@/app/api/forensics/cases/route");
const detail = await import("@/app/api/forensics/cases/[id]/route");
const evidence = await import("@/app/api/forensics/cases/[id]/evidence/route");
const notes = await import("@/app/api/forensics/cases/[id]/notes/route");
const context = (id) => ({ params: Promise.resolve({ id }) });
const json = (data) => new Request("http://localhost/api/forensics/cases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
const upload = (bytes, extra = {}) => new Request("http://localhost/api/forensics/evidence", {
  method: "POST", headers: { "content-type": "application/octet-stream", "x-forensic-filename": encodeURIComponent("../opaque-file.jpg"), ...extra }, body: bytes,
});

test("Forensic GET on empty state creates neither database nor evidence root", async () => {
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false);
  assert.deepEqual(await (await cases.GET()).json(), { cases: [] });
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false);
  assert.equal(existsSync(process.env.COCKPIT_FORENSICS_ROOT), false);
});

test("HTTP acquisition preserves corrupt/spoofed bytes with separate duplicate identities; notes append", async () => {
  const response = await cases.POST(json({ title: "Route fixture" })); assert.equal(response.status, 201);
  const item = (await response.json()).case;
  const bytes = new Uint8Array([0xff, 0x00, 0x7f, 0x42]);
  const first = await evidence.POST(upload(bytes), context(item.id)); assert.equal(first.status, 201);
  const acquired = (await first.json()).evidence;
  assert.equal(acquired.originalFilename, "../opaque-file.jpg", "filename is recorded data, never a locator");
  assert.equal(acquired.original.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(acquired.original.byteLength, 4);
  const second = await evidence.POST(upload(bytes), context(item.id)); assert.equal(second.status, 201);
  const duplicate = (await second.json()).evidence;
  assert.notEqual(acquired.id, duplicate.id); assert.equal(acquired.original.sha256, duplicate.original.sha256);
  const snapshot = await detail.GET(new Request("http://localhost"), context(item.id)); assert.equal(snapshot.status, 200);
  const view = await snapshot.json(); assert.equal(view.evidence.length, 2); assert.equal(view.experiments.length, 0);
  const a = await notes.POST(json({ note: "Initial assessment remains unknown." }), context(item.id)); assert.equal(a.status, 201);
  const old = (await a.json()).event;
  const b = await notes.POST(json({ note: "Revised interpretation, no evidence rewritten.", supersedes: old.id }), context(item.id)); assert.equal(b.status, 201);
  const after = await (await detail.GET(new Request("http://localhost"), context(item.id))).json();
  assert.equal(after.audit.filter((event) => event.kind === "human-note").length, 1);
  assert.equal(after.audit.filter((event) => event.kind === "supersession").length, 1);
  assert.equal(after.evidence[0].original.sha256, acquired.original.sha256);
  assert.equal((await cases.POST(json({ title: "Invalid", executable: "/bin/sh" }))).status, 400);
  assert.equal((await evidence.POST(upload(bytes, { origin: "https://foreign.invalid" }), context(item.id))).status, 403);
  assert.equal((await evidence.POST(upload(bytes, { "content-length": String(257 * 1024 ** 2) }), context(item.id))).status, 413);
  assert.equal((await detail.GET(new Request("http://localhost"), context("../escape"))).status, 400);
});
