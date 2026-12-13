/**
 * One Lab admission with a fixed Run id and clock, on this process's own fresh
 * database, with or without curation tags (argv[2] is a JSON list or "none").
 * Prints what the admission wrote: the ledger payload, every receipt event's
 * payload, the compiled graph the receipt holds, the source digest and the
 * curation row's tags. Run by tests/lab-delete-tags.test.mjs.
 */
const tags = process.argv[2] === "none" ? null : JSON.parse(process.argv[2]);
const RUN_ID = "7a9e0000-0000-4000-8000-00000000c0de";
const NOW = new Date("2026-09-28T12:00:00.000Z");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === "z-image-turbo");
const request = contract.parseLabRunRequest({
  mode: "image", packageId: "z-image-turbo", expectedRevision: `${entry.id}@sha256:${entry.expectedRawSha256}`,
  prompt: "a lamp in an empty room", inputs: [], slotValues: { width: 1024, height: 576 }, seeds: [7],
});
await lab.admitLabRuns(request, { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark", randomUuid: () => RUN_ID, now: () => NOW }, {}, tags ? { tags } : {});
const db = cockpitDb();
const job = db.prepare("SELECT payload_json FROM cockpit_jobs WHERE id = ?").get(RUN_ID);
const events = db.prepare("SELECT event_id, event_key, link, payload_json FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence").all(RUN_ID);
const lab_ = db.prepare("SELECT source_sha256, tags_json FROM lab_runs WHERE run_id = ?").get(RUN_ID);
process.stdout.write(JSON.stringify({ payload: job.payload_json, events, sourceSha256: lab_.source_sha256, tags: lab_.tags_json }));
