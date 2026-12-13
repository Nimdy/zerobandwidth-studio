import { test } from "node:test";
import assert from "node:assert/strict";
import { assertForensicMutationOrigin, readForensicJson, assertForensicKeys, forensicId } from "@/lib/forensics/http";

test("forensic mutation rejects cross-origin and cross-site requests before parsing", async () => {
  for (const headers of [{ origin: "https://elsewhere.invalid" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }]) {
    const request = new Request("http://localhost:3001/api/forensics/cases", { method: "POST", headers });
    assert.throws(() => assertForensicMutationOrigin(request), (error) => error.status === 403);
  }
  assert.doesNotThrow(() => assertForensicMutationOrigin(new Request("http://localhost:3001", { headers: { origin: "http://localhost:3001" } })));
});

test("forensic same-origin mutations follow the browser Host through the Spark tunnel", () => {
  const request = (headers) => new Request("http://localhost:3000/api/forensics/cases", { method: "POST", headers });
  assert.doesNotThrow(() => assertForensicMutationOrigin(request({ host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin" })));
  assert.throws(() => assertForensicMutationOrigin(request({ host: "127.0.0.1:3001", origin: "https://foreign.invalid", "x-forwarded-host": "foreign.invalid", "x-forwarded-proto": "https" })), error => error.status === 403);
  assert.throws(() => assertForensicMutationOrigin(request({ host: "foreign.invalid/ignored", origin: "http://localhost:3000" })), error => error.status === 403);
});

test("forensic JSON is bounded independently of Content-Length and rejects malformed data", async () => {
  const request = (body) => new Request("http://localhost/api/forensics/cases", { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.deepEqual(await readForensicJson(request('{"title":"Case"}')), { title: "Case" });
  await assert.rejects(readForensicJson(request('"' + "x".repeat(100) + '"'), 20), (error) => error.status === 413);
  await assert.rejects(readForensicJson(request("[]")), (error) => error.status === 400);
  await assert.rejects(readForensicJson(request(new Uint8Array([0xff]))), (error) => error.status === 400);
  assert.throws(() => assertForensicKeys({ path: "/private" }, ["title"]), /Unsupported fields/);
  assert.throws(() => forensicId("../../secret"), /Invalid forensic identifier/);
});
