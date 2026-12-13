import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register(`data:text/javascript,${encodeURIComponent('export function resolve(s,c,n){return n(s === "next/server" ? "next/server.js" : s,c)}')}`,import.meta.url);
const ID = "11111111-2222-4333-8444-555555555555", SHA = "a".repeat(64);
const calls = [];
const run = { runId: ID, subjectName: "Person", status: "succeeded", recipe: { steps: 1000 }, manifest: { items: [] }, record: { checkpoints: [{ file: "lora.safetensors", sha256: SHA, step: 1000 }] } };
mock.module("@/lib/training/training-job-server", { namedExports: { readTrainingRunView: (id) => { calls.push(["read",id]); return id === ID ? { run, attempts: [] } : null; } } });
mock.module("@/lib/adapters/adapter-store", { namedExports: { readAdapter: (sha) => { calls.push(["adapter",sha]); return null; } } });
mock.module("@/lib/training/training-evaluation-server", { namedExports: { readTrainingEvaluation: (id) => { calls.push(["evaluation",id]); return null; } } });
const { NextRequest } = await import("next/server.js");
const { GET } = await import("@/app/api/training/runs/[runId]/report/route");
test("report GET uses exact checkpoint lookup and current evaluations; download, missing and invalid IDs", async () => {
 const result = await GET(new NextRequest(`http://localhost/api/training/runs/${ID}/report?download=1`), { params: Promise.resolve({runId:ID}) });
 assert.equal(result.status,200); assert.match(result.headers.get("content-disposition"), /^attachment;/); assert.equal(result.headers.get("cache-control"),"no-store");
 assert.equal((await result.json()).checkpoint.sha256,SHA); assert.deepEqual(calls,[["read",ID],["adapter",SHA],["evaluation",ID]]);
 assert.equal((await GET(new NextRequest("http://localhost"),{params:Promise.resolve({runId:ID.replace(/^1/,"2")})})).status,404);
 const length=calls.length;assert.equal((await GET(new NextRequest("http://localhost"),{params:Promise.resolve({runId:"../bad"})})).status,400);assert.equal(calls.length,length);
});
