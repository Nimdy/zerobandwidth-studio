#!/usr/bin/env node
/** Explicit, read-only selected-Run report. Separate from doctor.mjs so the
 * normal checkup gains no network call, model check or automatic execution.
 * Exit 0: valid advisory report read (including unknown/refusal); exit 2:
 * invalid arguments, unavailable transport/report, or malformed response.
 */
const USAGE = `Usage: node scripts/doctor-capability.mjs --base-url http://127.0.0.1:3001 --package <package-id> --run <Run-UUID>
Reads one selected Run through Cockpit's capability GET. No generation or installation.
Exit 0 means the advisory report was read, never that generation is allowed.
Exit 2 means invalid arguments or an unavailable/invalid report.
Normal scripts/doctor.mjs behavior is unchanged.`;
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 8_000;
const SHA = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.length <= 8192;
const texts = value => Array.isArray(value) && value.length <= 512 && value.every(text);
const nullableText = value => value === null || text(value);
const nullableSha = value => value === null || (typeof value === "string" && SHA.test(value));
// Never echo raw argument/error bodies. Prose may contain upstream URLs; omit
// those and common credential forms rather than log their userinfo/query data.
function safe(value) {
  return String(value).replace(/https?:\/\/[^\s<>"']+/gi, "[URL omitted]")
    .replace(/\b(?:authorization|proxy-authorization)\s*[:=]\s*[^\r\n]+/gi, "[authorization omitted]")
    .replace(/\b(?:password|passwd|token|api[_-]?key|secret)\s*[:=]\s*[^\s,;]+/gi, "[credential omitted]")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, 8192);
}
function argumentsOf(args) {
  if (args.length === 1 && args[0] === "--help") return null;
  const values = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!["--base-url", "--package", "--run"].includes(key) || values.has(key) || typeof value !== "string" || value.startsWith("--")) throw Error("args");
    values.set(key, value);
  }
  if (values.size !== 3 || !/^[a-z0-9][a-z0-9-]{0,255}$/.test(values.get("--package")) || !UUID.test(values.get("--run"))) throw Error("args");
  let base;
  try { base = new URL(values.get("--base-url")); } catch { throw Error("args"); }
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== "/") throw Error("args");
  return { base: base.origin, packageId: values.get("--package"), runId: values.get("--run") };
}
function validate(value, selected) {
  const invalid = () => { throw Error("report"); };
  if (!object(value) || value.version !== 1 || value.packageId !== selected.packageId || value.runId !== selected.runId
    || !["available", "unavailable"].includes(value.status) || !text(value.readAt) || !Number.isFinite(Date.parse(value.readAt))
    || !nullableText(value.reason) || !nullableSha(value.modelManifestSha256) || !texts(value.limits)
    || !(value.revisionId === null || (typeof value.revisionId === "string" && value.revisionId.startsWith(`${selected.packageId}@sha256:`) && SHA.test(value.revisionId.slice(selected.packageId.length + 8))))
    || !Array.isArray(value.adapterFiles) || value.adapterFiles.length > 128
    || !Array.isArray(value.observations) || value.observations.length > 256) invalid();
  for (const file of value.adapterFiles) {
    if (!object(file) || !text(file.locator) || !SHA.test(file.sha256) || !Number.isSafeInteger(file.byteLength) || file.byteLength < 0) invalid();
  }
  for (const event of value.observations) {
    const e = event?.evaluation;
    if (!object(event) || !text(event.eventId) || !object(e) || ![null, "measured", "allowed-untested", "missing-files", "disabled"].includes(e.status)
      || e.assessment !== (e.status === null ? "unresolved" : "resolved") || e.changesAdmission !== false
      || typeof e.requirementsMet !== "boolean" || typeof e.optInRequired !== "boolean"
      || !object(e.permission) || typeof e.permission.packageAllowed !== "boolean" || typeof e.permission.generationAllowed !== "boolean" || !nullableText(e.permission.reason)
      || !Array.isArray(e.reasons) || e.reasons.length > 512 || e.reasons.some(reason => !object(reason) || !text(reason.code) || !text(reason.message))
      || !Array.isArray(e.missingFiles) || e.missingFiles.length > 512
      || !object(e.evidence) || !texts(e.evidence.succeeded) || !texts(e.evidence.otherOutcomes) || !Array.isArray(e.evidence.notComparable)
      || !Array.isArray(e.evidence.witnesses) || e.evidence.witnesses.length > 512) invalid();
    for (const file of e.missingFiles) {
      if (!object(file) || !object(file.artifact) || !text(file.artifact.locator) || !(file.installCommand === null || texts(file.installCommand))) invalid();
    }
    for (const witness of e.evidence.witnesses) {
      if (!object(witness) || witness.scope !== "recorded-fields-only" || !["complete-sampled-window", "partial"].includes(witness.memoryCoverage)
        || !texts(witness.matchedFields) || !texts(witness.unknownFields) || !texts(witness.unavailableMetrics)
        || !object(witness.row) || witness.row.runId !== selected.runId || !text(witness.row.eventId) || !text(witness.row.recordedAt)
        || !object(witness.row.observation) || !["succeeded", "failed", "interrupted", "unknown"].includes(witness.row.observation.outcome)) invalid();
    }
  }
  return value;
}
async function reportFrom(selected) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(Error("timeout")); }, TIMEOUT_MS); });
  const endpoint = new URL(`/api/lab/engines/${encodeURIComponent(selected.packageId)}/capability`, selected.base);
  endpoint.searchParams.set("runId", selected.runId);
  let reader;
  const request = (async () => {
    const response = await fetch(endpoint, { method: "GET", redirect: "error", credentials: "omit", headers: { accept: "application/json" }, signal: controller.signal });
    if (![200, 503].includes(response.status)) throw Error(`http:${response.status}`);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw Error("report");
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) throw Error("size");
    if (!response.body) throw Error("report");
    reader = response.body.getReader();
    let bytes = 0; const chunks = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw Error("size");
      chunks.push(value);
    }
    const body = validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))), selected);
    if ((response.status === 200) !== (body.status === "available")) throw Error("report");
    return body;
  })();
  try { return await Promise.race([request, deadline]); }
  finally { clearTimeout(timer); controller.abort(); if (reader) void reader.cancel().catch(() => {}); }
}
function printReport(report, selected) {
  console.log("Selected Run capability — advisory");
  console.log(`Package: ${selected.packageId}\nRun: ${selected.runId}\nRead at: ${safe(report.readAt)}`);
  console.log(`Receipt: ${selected.base}/api/receipts/${selected.runId}`);
  console.log(`Revision: ${report.revisionId ?? "unknown"}\nModel manifest: ${report.modelManifestSha256 ?? "unknown"}`);
  if (report.status === "unavailable") {
    console.log(`UNAVAILABLE (not a capability refusal): ${safe(report.reason ?? "No report is available.")}`);
  } else if (!report.observations.length) {
    console.log(`NO RECORDED OBSERVATIONS: ${safe(report.reason ?? "No evidence was recorded for this historical Run; nothing was backfilled.")}`);
  }
  for (const file of report.adapterFiles) console.log(`Selected adapter: ${safe(file.locator)} | SHA-256 ${file.sha256} | ${file.byteLength} bytes`);
  const labels = { measured: "MEASURED — recorded scope only", "allowed-untested": "ALLOWED, UNTESTED — explicit opt-in still required", "missing-files": "MISSING FILES — known absence", disabled: "KNOWN REFUSAL — disabled" };
  for (const event of report.observations) {
    const e = event.evaluation;
    console.log(`\nEvent ${safe(event.eventId)}: ${e.status === null ? "UNKNOWN — unresolved facts" : labels[e.status]}`);
    console.log(`Current permission: package ${e.permission.packageAllowed ? "allowed" : "refused"}; generation ${e.permission.generationAllowed ? "allowed" : "refused"}`);
    if (e.permission.reason) console.log(`Permission reason: ${safe(e.permission.reason)}`);
    console.log(`Requirements verified met: ${e.requirementsMet ? "yes" : "no — see reasons"}`);
    for (const reason of e.reasons) console.log(`  ${safe(reason.code)}: ${safe(reason.message)}`);
    for (const file of e.missingFiles) console.log(`  Missing: ${safe(file.artifact.locator)}; install hint (not executed): ${file.installCommand === null ? "unknown" : safe(JSON.stringify(file.installCommand))}`);
    for (const witness of e.evidence.witnesses) {
      console.log(`  Recorded execution ${safe(witness.row.eventId)}: ${witness.row.observation.outcome}; ${safe(witness.row.recordedAt)}; memory coverage ${witness.memoryCoverage}`);
      console.log(`    Matched recorded fields: ${witness.matchedFields.map(safe).join(", ") || "none"}`);
      console.log(`    Unknown fields: ${witness.unknownFields.map(safe).join(", ") || "none listed"}`);
      console.log(`    Unavailable memory counters: ${witness.unavailableMetrics.map(safe).join(", ") || "none listed"}`);
    }
    if (e.evidence.notComparable.length) console.log(`  Noncomparable recorded observations: ${e.evidence.notComparable.length}; no capability witness borrowed.`);
  }
  for (const limit of report.limits) console.log(`Limit: ${safe(limit)}`);
  console.log("Advisory only. Existing host policy, worker and residency guardian still decide admission.");
}
let selected;
try { selected = argumentsOf(process.argv.slice(2)); }
catch { console.error("Invalid arguments. Supply an HTTP(S) origin without credentials, path, query or fragment, one package id and one Run UUID."); console.error(USAGE); process.exitCode = 2; }
if (selected === null) console.log(USAGE);
else if (selected) {
  try { const report = await reportFrom(selected); printReport(report, selected); if (report.status === "unavailable") process.exitCode = 2; }
  catch (error) {
    const code = error instanceof Error ? error.message : "";
    console.error(code === "timeout" ? "Capability report unavailable: read exceeded 8 seconds. No capability refusal was established."
      : code === "size" ? "Capability report unavailable: response exceeded its byte bound. No capability refusal was established."
        : /^http:\d{3}$/.test(code) ? `Capability report unavailable: HTTP ${code.slice(5)}. No capability refusal was established.`
          : "Capability report unavailable: transport failed or response was invalid. No capability refusal was established.");
    process.exitCode = 2;
  }
}
