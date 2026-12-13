/**
 * THE ADAPTER REGISTRY'S RULES AND ITS STORE (2026-09-28, #181 Phase 3).
 *
 * - the trigger is matched as the model reads it: exact case, as a word of
 *   its own, never added (the refusal says to type it);
 * - an adapter is named by its content: only `cockpit/<sha256>.safetensors`
 *   is an adapter's locator;
 * - "trained on" names a transformer the cockpit pins, and the one pin not in
 *   any package manifest (the dev BF16) is models.tsv's own row;
 * - the store keeps identity immutable, revoked terminal and every row, and
 *   the SQL guards hold even when the store's own check is bypassed.
 *
 * Break-tested 2026-09-28, each restored: matching the trigger
 * case-insensitively or as a substring fails the trigger cases; dropping the
 * table's identity trigger, the revoked trigger or the no-delete trigger fails
 * the raw-SQL cases.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const {
  ADAPTER_STATE_TRANSITIONS,
  LTX25_22B_TRANSFORMERS,
  LTX25_DEV_BF16_TRANSFORMER,
  adapterLocator,
  adapterLoraName,
  adapterShaFromLoraName,
  adapterTriggerProblem,
  adapterTriggerRefusal,
  promptCarriesTrigger,
} = await import("@/lib/adapters/adapter-registry");
const store = await import("@/lib/adapters/adapter-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const SHA = (fill) => fill.repeat(64);

function record(sha256, overrides = {}) {
  const at = "2026-09-28T12:00:00.000Z";
  return {
    sha256,
    byteLength: 1234,
    locator: adapterLocator(sha256),
    subject: "Bandwidth",
    engineFamily: "ltx25-22b",
    baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    trigger: "bndwdth",
    licence: "ltx-2.x-community",
    state: "candidate",
    stateReason: "imported",
    stateChangedAt: at,
    provenance: { path: "ai-toolkit/runs/x/x.safetensors", trainingRunId: null, checkpointStep: null, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 100, tensors: 4, ranks: [32], dtypes: ["BF16"], targets: 2, audioTargets: 0, metadata: {} },
    keyMap: { source: "test", bases: [] },
    importedAt: at,
    ...overrides,
  };
}

test("the trigger is the model's token: exact case, standing as a word of its own", () => {
  assert.equal(promptCarriesTrigger("bndwdth walks into the rain", "bndwdth"), true);
  assert.equal(promptCarriesTrigger("A wide shot. bndwdth's coat is wet.", "bndwdth"), true, "a possessive keeps the token");
  assert.equal(promptCarriesTrigger("(bndwdth) at the window", "bndwdth"), true);
  assert.equal(promptCarriesTrigger("Bndwdth walks", "bndwdth"), false, "case is the tokenizer's");
  assert.equal(promptCarriesTrigger("bndwdthx walks", "bndwdth"), false, "inside another word is not the token");
  assert.equal(promptCarriesTrigger("xbndwdth walks", "bndwdth"), false);
  assert.equal(promptCarriesTrigger("bndwdth_2 walks", "bndwdth"), false, "an underscore joins a word");
  assert.equal(promptCarriesTrigger("the rain, then bndwdthx, then bndwdth.", "bndwdth"), true, "a later standalone use counts");
  assert.equal(promptCarriesTrigger("anything", ""), false);
});

test("a missing trigger is refused with the words to type, never appended", () => {
  const adapter = { subject: "Bandwidth", trigger: "bndwdth", sha256: SHA("a") };
  assert.equal(adapterTriggerRefusal("bndwdth in the rain", adapter), null);
  const refusal = adapterTriggerRefusal("a woman in the rain", adapter);
  assert.match(refusal, /answers to "bndwdth"/);
  assert.match(refusal, /never adds it/);
  assert.match(refusal, /aaaaaaaaaaaa/);
});

test("the trigger's own shape at import", () => {
  assert.equal(adapterTriggerProblem("bndwdth"), null);
  assert.match(adapterTriggerProblem(""), /cannot be empty/);
  assert.match(adapterTriggerProblem(" bndwdth"), /leading or trailing space/);
  assert.match(adapterTriggerProblem("a\nb"), /one line/);
  assert.match(adapterTriggerProblem("---"), /letter or digit/);
  assert.match(adapterTriggerProblem("x".repeat(65)), /64 characters/);
});

test("an adapter's locator is its content: only cockpit/<sha256>.safetensors names one", () => {
  const sha = SHA("b");
  assert.equal(adapterLoraName(sha), `cockpit/${sha}.safetensors`);
  assert.equal(adapterLocator(sha), `loras/cockpit/${sha}.safetensors`);
  assert.equal(adapterShaFromLoraName(`cockpit/${sha}.safetensors`), sha);
  for (const other of [`cockpit/${sha}.ckpt`, `other/${sha}.safetensors`, `cockpit/${sha.toUpperCase()}.safetensors`, "cockpit/unbound.safetensors", `cockpit/../${sha}.safetensors`, 42]) {
    assert.equal(adapterShaFromLoraName(other), null, String(other));
  }
  assert.throws(() => adapterLoraName("not-a-sha"));
});

test("'trained on' names a pinned transformer; the dev BF16 pin is models.tsv row 22 verbatim", () => {
  const tsv = fs.readFileSync("scripts/spark/models.tsv", "utf8").split("\n").map((line) => line.split("\t"));
  const row = tsv.find((cells) => cells[1] === LTX25_DEV_BF16_TRANSFORMER.locator);
  assert.ok(row, "models.tsv pins the dev BF16 transformer");
  assert.equal(row[3], LTX25_DEV_BF16_TRANSFORMER.sha256);
  const devInt8 = tsv.find((cells) => cells[1] === "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors");
  assert.equal(LTX25_22B_TRANSFORMERS[devInt8[3]], devInt8[1], "the dev INT8 pin agrees with models.tsv");
  assert.equal(Object.keys(LTX25_22B_TRANSFORMERS).length, 4);
});

test("revoked is terminal and every other move is named", () => {
  assert.deepEqual(ADAPTER_STATE_TRANSITIONS.revoked, []);
  assert.ok(ADAPTER_STATE_TRANSITIONS.candidate.includes("available"));
  assert.ok(!ADAPTER_STATE_TRANSITIONS.available.includes("candidate"), "a kept adapter does not go back to candidate");
});

test("the store: insert, read, filter, move state with a reason; revoked stays revoked", () => {
  const a = SHA("c");
  const b = SHA("d");
  store.insertAdapter(record(a));
  store.insertAdapter(record(b, { subject: "Zero", trigger: "zr0", importedAt: "2026-09-28T13:00:00.000Z" }));
  assert.equal(store.readAdapter(a).subject, "Bandwidth");
  assert.equal(store.readAdapter(SHA("e")), null);
  assert.equal(store.readAdapter("not-a-sha"), null);
  assert.deepEqual(store.listAdapters().map((adapter) => adapter.subject).slice(0, 2), ["Zero", "Bandwidth"], "newest import first");
  assert.throws(() => store.insertAdapter(record(a)), "the same bytes are one row");

  assert.throws(() => store.setAdapterState(a, "available", "  "), /Say why/);
  const kept = store.setAdapterState(a, "available", "owner kept it", "2026-09-28T14:00:00.000Z");
  assert.equal(kept.state, "available");
  assert.equal(kept.stateReason, "owner kept it");
  assert.equal(kept.subject, "Bandwidth", "the evidence is untouched");
  assert.deepEqual(store.listAdapters({ states: ["available"] }).map((adapter) => adapter.sha256), [a]);
  assert.throws(() => store.setAdapterState(a, "candidate", "back"), /cannot become candidate/);
  store.setAdapterState(a, "revoked", "bad data");
  assert.throws(() => store.setAdapterState(a, "available", "undo"), /stays revoked/);
});

test("the table's own guards hold with the store bypassed: identity immutable, revoked terminal, no delete", () => {
  const sha = SHA("f");
  store.insertAdapter(record(sha));
  cockpitDb();
  const db = new DatabaseSync(process.env.COCKPIT_DB_PATH);
  try {
    assert.throws(() => db.prepare("UPDATE adapters SET trigger_word = 'other' WHERE sha256 = ?").run(sha), /ADAPTER_IDENTITY_IMMUTABLE/);
    assert.throws(() => db.prepare("UPDATE adapters SET byte_length = 1 WHERE sha256 = ?").run(sha), /ADAPTER_IDENTITY_IMMUTABLE/);
    assert.throws(() => db.prepare("UPDATE adapters SET record_json = '{}' WHERE sha256 = ?").run(sha), /ADAPTER_IDENTITY_IMMUTABLE/);
    assert.throws(() => db.prepare("DELETE FROM adapters WHERE sha256 = ?").run(sha), /ADAPTER_ROWS_ARE_EVIDENCE/);
    db.prepare("UPDATE adapters SET state = 'revoked' WHERE sha256 = ?").run(sha);
    assert.throws(() => db.prepare("UPDATE adapters SET state = 'available' WHERE sha256 = ?").run(sha), /ADAPTER_REVOKED_TERMINAL/);
    assert.throws(
      () => db.prepare(`INSERT INTO adapters (sha256, byte_length, locator, subject, engine_family, base_sha256, trigger_word, licence, state, state_reason, state_changed_at, record_json, imported_at)
        VALUES (?, 1, 'loras/elsewhere.safetensors', 's', 'ltx25-22b', ?, 't', 'l', 'candidate', null, 'x', '{}', 'x')`).run(SHA("1"), SHA("2")),
      /CHECK constraint failed/,
      "a row's locator is its own digest's",
    );
  } finally {
    db.close();
  }
  assert.equal(store.readAdapter(sha).state, "revoked");
});
