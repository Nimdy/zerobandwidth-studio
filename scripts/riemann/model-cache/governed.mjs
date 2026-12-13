#!/usr/bin/env node
/**
 * P11-T04 DRIVER: the governed half of the disposable model-cache experiment (docs/riemann/research/
 * P11-model-cache-2026-12-01.md). It talks ONLY to a Studio's Riemann HTTP API, which on the Spark is a PRIVATE
 * candidate (`riemann-cand.sh up`). It never touches the live app's data, and it never writes runtime data except through
 * those routes. The worker packs and restores inside its owned systemd scope under the named budget profile
 * (`model-cache-cpu/v1` above 4 GiB).
 *
 *   node --experimental-strip-types scripts/riemann/model-cache/governed.mjs \
 *     --base http://127.0.0.1:PORT --copy <read-only copy> --source <original path> --sha256 <hex> --format safetensors \
 *     --disposable-root <registered _disposable dir> --live-root <models dir> [--live-root ...] \
 *     --codecs raw/v1,zstd/v1@1,zstd/v1@3,zstd/v1@9 --reps 1 --out <jsonl>
 *
 * Per codec and repetition it records the pack and the restore: admission-to-terminal wall time measured here, the
 * receipt's own measurements (provider child wall time, worker verification decode, child peak RSS), and the container
 * size. For each codec it also writes one P11-T05 lifecycle record (lib/riemann/integrations/model-cache.ts), validated
 * before it is written. The run's archive is identified by its artifact and run ids, never by a host path.
 */
import { createReadStream, promises as fs, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import path from "node:path";
import process from "node:process";

import { MODEL_CACHE_RECORD_KIND, MODEL_CACHE_RECORD_SCHEMA, modelCacheRecordSha256, validateModelCacheRecord } from "../../../lib/riemann/integrations/model-cache.ts";

const V = "riemann-api/v1";
const BASELINE_MAX = BigInt(4) * BigInt(1024) ** BigInt(3);

function args(argv) {
  const out = { liveRoots: [], reps: 1, expiryDays: 7, pollMs: 500 };
  for (let i = 0; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (v === undefined) throw new Error(`missing value for ${k}`);
    if (k === "--base") out.base = v;
    else if (k === "--copy") out.copy = v;
    else if (k === "--source") out.source = v;
    else if (k === "--sha256") out.sha256 = v;
    else if (k === "--format") out.format = v;
    else if (k === "--disposable-root") out.disposableRoot = v;
    else if (k === "--live-root") out.liveRoots.push(v);
    else if (k === "--codecs") out.codecs = v.split(",");
    else if (k === "--reps") out.reps = Number(v);
    else if (k === "--out") out.out = v;
    else if (k === "--expiry-days") out.expiryDays = Number(v);
    else throw new Error(`unknown option ${k}`);
  }
  for (const k of ["base", "copy", "source", "sha256", "format", "disposableRoot", "codecs", "out"]) if (!out[k]) throw new Error(`--${k} is required`);
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(out.base)) throw new Error("--base must be a loopback candidate URL");
  if (!Number.isInteger(out.reps) || out.reps < 1 || out.reps > 10) throw new Error("--reps must be 1..10");
  return out;
}

const opts = args(process.argv.slice(2));

async function api(method, pathname, body, headers = {}) {
  const response = await fetch(`${opts.base}${pathname}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify({ apiVersion: V, ...body }) }),
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
  });
  const json = await response.json();
  if (!response.ok) throw Object.assign(new Error(`${method} ${pathname} -> ${response.status} ${JSON.stringify(json.error ?? json).slice(0, 400)}`), { status: response.status, body: json });
  return json;
}

function codecSpec(id) {
  if (id === "raw/v1") return { codecId: "raw/v1", level: null };
  const m = /^zstd\/v1@(\d+)$/.exec(id);
  if (!m) throw new Error(`codec ${id}`);
  return { codecId: "zstd/v1", level: Number(m[1]) };
}

async function waitTerminal(runId) {
  for (;;) {
    const { run } = await api("GET", `/api/riemann/runs/${runId}`);
    if (["completed", "failed", "refused", "cancelled"].includes(run.state)) return run;
    await new Promise((r) => setTimeout(r, opts.pollMs));
  }
}

async function timedRun(body) {
  const t0 = process.hrtime.bigint();
  const admitted = await api("POST", "/api/riemann/runs", body, { "idempotency-key": `p11-${randomUUID()}` });
  const run = await waitTerminal(admitted.run.runId);
  const wallNs = process.hrtime.bigint() - t0;
  const receipt = run.receiptId ? (await api("GET", `/api/riemann/receipts/${run.receiptId}`)).receipt ?? null : null;
  return { run, receipt, clientWallNanoseconds: wallNs.toString(10) };
}

async function emit(line) {
  await fs.appendFile(opts.out, `${JSON.stringify(line)}\n`, { mode: 0o600 });
}

async function main() {
  const size = BigInt(statSync(opts.copy).size);
  const profileId = size > BASELINE_MAX ? "model-cache-cpu/v1" : "baseline-cpu/v1";
  const caps = await api("GET", "/api/riemann/capabilities");
  // The upload: the copy's bytes stream through the route; the route checks them against the source's digest.
  const t0 = process.hrtime.bigint();
  const { upload } = await api("POST", "/api/riemann/uploads", {
    declaredBytes: size.toString(10), purpose: "input", expectedSha256: opts.sha256, label: path.basename(opts.copy).slice(0, 200),
    ...(profileId === "baseline-cpu/v1" ? {} : { profileId }),
  }, { "idempotency-key": `p11-upload-${randomUUID()}` });
  const put = await fetch(`${opts.base}/api/riemann/uploads/${upload.uploadId}/bytes`, {
    method: "PUT", body: Readable.toWeb(createReadStream(opts.copy, { highWaterMark: 4 * 1024 * 1024 })), duplex: "half",
    headers: { "content-type": "application/octet-stream", "content-length": size.toString(10) },
  });
  const putJson = await put.json();
  if (put.status !== 201) throw new Error(`upload bytes -> ${put.status} ${JSON.stringify(putJson).slice(0, 300)}`);
  const input = putJson.artifact;
  await emit({ kind: "upload", copy: path.basename(opts.copy), profileId, byteLength: input.byteLength, sha256: input.sha256, artifactId: input.artifactId,
    clientWallNanoseconds: (process.hrtime.bigint() - t0).toString(10), zstdVersion: caps.zstdVersion ?? null });
  if (input.sha256 !== opts.sha256) throw new Error("uploaded digest differs from the source digest");

  for (const codecId of opts.codecs) {
    let last = null;
    for (let rep = 1; rep <= opts.reps; rep++) {
      const pack = await timedRun({ operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: codecSpec(codecId), budget: { profileId } });
      await emit({ kind: "pack", codecId, rep, profileId, state: pack.run.state, reason: pack.run.reason ?? null, runId: pack.run.runId,
        output: pack.run.output ?? null, measurements: pack.run.measurements ?? null, evidence: pack.run.evidence ?? null, clientWallNanoseconds: pack.clientWallNanoseconds });
      if (pack.run.state !== "completed") break;
      const zre = pack.run.output;
      const restore = await timedRun({ operation: "restore", input: { artifactId: zre.artifactId, expectedSha256: zre.sha256 }, budget: { profileId } });
      await emit({ kind: "restore", codecId, rep, profileId, state: restore.run.state, reason: restore.run.reason ?? null, runId: restore.run.runId,
        output: restore.run.output ?? null, measurements: restore.run.measurements ?? null, evidence: restore.run.evidence ?? null, clientWallNanoseconds: restore.clientWallNanoseconds });
      last = { pack, restore };
    }
    if (!last) continue;
    const { pack, restore } = last;
    const restored = restore.run.state === "completed" ? restore.run.output : null;
    const verified = restored !== null && restored.sha256 === opts.sha256;
    const created = new Date();
    const record = {
      schema: MODEL_CACHE_RECORD_SCHEMA, recordKind: MODEL_CACHE_RECORD_KIND, liveWeights: false,
      source: { path: opts.source, sha256: opts.sha256, byteLength: size.toString(10), format: opts.format },
      copy: { path: opts.copy, sha256: input.sha256, readOnly: true, disposableRoot: opts.disposableRoot },
      archive: { codecId: codecSpec(codecId).codecId, level: codecSpec(codecId).level, chunkRawBytes: "4194304", byteLength: pack.run.output.byteLength,
        sha256: pack.run.output.sha256, artifactId: pack.run.output.artifactId, runId: pack.run.runId },
      restore: { verified, restoredSha256: restored?.sha256 ?? null, verifiers: verified ? ["riemann-executor restore (provider decode, worker verification decode, digest gate)"] : [],
        verifiedAt: verified ? created.toISOString().replace(/\.\d+Z$/, "Z") : null },
      createdAt: created.toISOString().replace(/\.\d+Z$/, "Z"),
      expiresAt: new Date(created.getTime() + opts.expiryDays * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z"),
    };
    validateModelCacheRecord(record, { liveModelRoots: opts.liveRoots });
    await emit({ kind: "record", codecId, recordSha256: modelCacheRecordSha256(record), record });
  }
}

main().catch(async (error) => {
  await emit({ kind: "error", message: String(error?.message ?? error).slice(0, 600) }).catch(() => undefined);
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
