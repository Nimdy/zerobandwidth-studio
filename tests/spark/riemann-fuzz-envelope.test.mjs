/**
 * P16-T02 — SEEDED FUZZING OF THE `age-x25519/v1` ENVELOPE BOUNDARY with the pinned upstream age v1.3.2 (Spark),
 * synthetic identities only, in a temporary directory deleted afterwards.
 *
 *  1. Hostile ciphertext: a real multi-chunk `.zre.age`, then truncated (at random offsets and at every framing
 *     boundary family: header, MAC line, nonce, first/middle/final 64 KiB payload chunk), bit-flipped in the header,
 *     a recipient stanza, the MAC line or the payload, extended, spliced, chunk-swapped, given an oversized header,
 *     too many stanzas, or armored. decryptAndRestore must refuse with a named code (AUTHENTICATION_FAILED,
 *     FORMAT_UNSUPPORTED or DECODE_LIMIT), report integrity "not_run" (the inner decoder never saw unauthenticated
 *     bytes), clean up ("removed"), and leave the staging directory EMPTY — no partial plaintext, although age itself
 *     writes an authenticated prefix before it detects the damage.
 *  2. Wrong identity: AUTHENTICATION_FAILED / no_identity_matched, staging empty.
 *  3. VALIDLY ENCRYPTED, MALFORMED INNER CONTAINERS (the ledger's P16-T02 requirement): fuzzed v1 containers
 *     (tests/riemann-fuzz-zre-profiles.mjs) are encrypted by the plain pinned CLI to a test recipient, so envelope
 *     authentication SUCCEEDS; the restore must then reach the same verdict as the plain decoder under the same input
 *     bound — refused with the identical code and reason (envelopeAuthentication "passed", integrity "failed",
 *     staging empty) or accepted with the identical restored digest. Authentication never bypasses decoder limits.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { decodeZre, encodeZreBytes } from "../../lib/riemann/container/index.ts";
import { RiemannContractError } from "../../lib/riemann/contracts.ts";
import { pinnedAgeExecutablePath } from "../../lib/riemann/crypto/age-provider-server.ts";
import { decryptAndRestore } from "../../lib/riemann/crypto/envelope-server.ts";
import { createSyntheticIdentityForTests, issueIdentityHandle } from "../../lib/riemann/crypto/identities-server.ts";
import { FuzzTally, caseCount, caseRng, mutateBytes } from "../../scripts/riemann/qualification/fuzz-kit.mjs";
import { ZRE_FUZZ_PROFILES } from "../riemann-fuzz-zre-profiles.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-fuzz-envelope-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
const ROOT = path.join(TMP, "identities");
const WORK = path.join(TMP, "work");
mkdirSync(WORK, { mode: 0o700 });
const AGE = await pinnedAgeExecutablePath("age");
const A = await createSyntheticIdentityForTests({ root: ROOT, label: "fuzz recovery A" });
const B = await createSyntheticIdentityForTests({ root: ROOT, label: "fuzz outsider B" });

let n = 0;
function stagingDir() {
  const d = path.join(TMP, `staging-${++n}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}
function workFile(bytes) {
  const f = path.join(WORK, `${++n}.zre.age`);
  writeFileSync(f, bytes, { mode: 0o600 });
  return f;
}
function ageEncryptCli(plain) {
  const src = path.join(WORK, `${++n}.zre`);
  const out = path.join(WORK, `${++n}.zre.age`);
  writeFileSync(src, plain, { mode: 0o600 });
  const r = spawnSync(AGE, ["-r", A.recipient, "-o", out, src], { env: {} });
  assert.equal(r.status, 0, "the pinned age CLI encrypts");
  rmSync(src);
  return out;
}
async function restore(agePath, identity = A) {
  const dir = stagingDir();
  const handle = await issueIdentityHandle(identity.identityId, { operation: "restore", inputSha256: sha(readFileSync(agePath)), ttlMs: 60_000 }, { root: ROOT });
  const outcome = await decryptAndRestore({ agePath, stagingDir: dir, identityId: identity.identityId, handle });
  const left = readdirSync(dir);
  // A long campaign must not accumulate: the case's files go once observed.
  rmSync(dir, { recursive: true, force: true });
  if (agePath.startsWith(WORK)) rmSync(agePath, { force: true });
  return { outcome, left };
}

/** A base ciphertext with several 64 KiB payload chunks, so chunk-level damage is reachable. */
const BASE_SOURCE = Buffer.from(Array.from({ length: 9000 }, (_, i) => `record ${i} ${(i * 7919) % 104729}\n`).join(""));
const { container: BASE_ZRE } = await encodeZreBytes(BASE_SOURCE, { codec: "raw", chunkTarget: 65_536 });
const BASE_AGE = readFileSync(ageEncryptCli(BASE_ZRE));
const HEADER_END = BASE_AGE.indexOf("\n---") + 1 + BASE_AGE.subarray(BASE_AGE.indexOf("\n---") + 1).indexOf("\n") + 1;
const PAYLOAD = { start: HEADER_END + 16, chunk: 65_536 + 16 };

function hostileCiphertext(rng) {
  const c = BASE_AGE;
  const k = rng.int(14);
  const flip = (at) => { const x = Buffer.from(c); x[at] ^= 1 << rng.int(8); return x; };
  const header = c.subarray(0, HEADER_END).toString("latin1");
  const chunks = Math.ceil((c.length - PAYLOAD.start) / PAYLOAD.chunk);
  switch (k) {
    case 0: return { bytes: c.subarray(0, rng.int(c.length)), op: "truncate-random" };
    case 1: return { bytes: c.subarray(0, rng.pick([0, 1, 20, HEADER_END - 1, HEADER_END, HEADER_END + 8, PAYLOAD.start, PAYLOAD.start + PAYLOAD.chunk, PAYLOAD.start + PAYLOAD.chunk * (chunks - 1), c.length - 1])), op: "truncate-boundary" };
    case 2: return { bytes: flip(rng.int(HEADER_END)), op: "flip-header" };
    case 3: return { bytes: flip(header.indexOf("\n---") + 5 + rng.int(40)), op: "flip-mac" };
    case 4: return { bytes: flip(HEADER_END + rng.int(16)), op: "flip-nonce" };
    case 5: return { bytes: flip(PAYLOAD.start + rng.int(PAYLOAD.chunk)), op: "flip-first-chunk" };
    case 6: return { bytes: flip(c.length - 1 - rng.int(Math.min(1000, c.length - PAYLOAD.start))), op: "flip-final-chunk" };
    case 7: return { bytes: Buffer.concat([c, rng.bytes(1 + rng.int(100))]), op: "append" };
    case 8: { // swap two full payload chunks
      const i = rng.int(chunks - 1);
      const a = c.subarray(PAYLOAD.start + i * PAYLOAD.chunk, PAYLOAD.start + (i + 1) * PAYLOAD.chunk);
      const b = c.subarray(PAYLOAD.start + (i + 1) * PAYLOAD.chunk, PAYLOAD.start + (i + 2) * PAYLOAD.chunk);
      if (b.length !== a.length) return { bytes: c.subarray(0, PAYLOAD.start + i * PAYLOAD.chunk), op: "drop-tail-chunks" };
      return { bytes: Buffer.concat([c.subarray(0, PAYLOAD.start + i * PAYLOAD.chunk), b, a, c.subarray(PAYLOAD.start + (i + 2) * PAYLOAD.chunk)]), op: "swap-chunks" };
    }
    case 9: { // remove the final chunk
      const last = PAYLOAD.start + (chunks - 1) * PAYLOAD.chunk;
      return { bytes: c.subarray(0, last), op: "drop-final-chunk" };
    }
    case 10: { // an oversized header: one stanza body line repeated past 64 KiB
      const lines = header.split("\n");
      const at = lines.findIndex((l) => l.startsWith("-> ")) + 1;
      const filler = Array.from({ length: 1100 }, () => "A".repeat(64));
      return { bytes: Buffer.concat([Buffer.from([...lines.slice(0, at), ...filler, ...lines.slice(at)].join("\n"), "latin1"), c.subarray(HEADER_END)]), op: "oversized-header" };
    }
    case 11: { // more than 32 recipient stanzas
      const lines = header.split("\n");
      const at = lines.findIndex((l) => l.startsWith("-> "));
      const stanza = lines.slice(at, at + 2);
      const many = Array.from({ length: 33 }, () => stanza).flat();
      return { bytes: Buffer.concat([Buffer.from([...lines.slice(0, at), ...many, ...lines.slice(at + 2)].join("\n"), "latin1"), c.subarray(HEADER_END)]), op: "too-many-stanzas" };
    }
    case 12: return { bytes: Buffer.concat([Buffer.from("-----BEGIN AGE ENCRYPTED FILE-----\n"), c.subarray(0, 200)]), op: "armored" };
    default: { const m = mutateBytes(rng, c, 3); return { bytes: m.bytes, op: `bytes.${m.ops.join("+")}` }; }
  }
}

const ENVELOPE_CODES = new Set(["AUTHENTICATION_FAILED", "FORMAT_UNSUPPORTED", "DECODE_LIMIT"]);

test(`fuzz hostile .zre.age bytes: refused by name, nothing decrypted is left behind (${caseCount(96)} cases)`, async () => {
  const target = "envelope-hostile-ciphertext";
  const count = caseCount(96);
  const tally = new FuzzTally(target, { defaultCases: 96 });
  const problems = [];
  // The unmodified base restores (otherwise every refusal below is meaningless).
  const base = await restore(workFile(BASE_AGE));
  assert.equal(base.outcome.ok, true, JSON.stringify(base.outcome));
  assert.equal(base.outcome.restoredSha256, sha(BASE_SOURCE));
  for (let i = 0; i < count; i++) {
    const rng = caseRng(target, i);
    const { bytes, op } = hostileCiphertext(rng);
    if (Buffer.from(bytes).equals(BASE_AGE)) { tally.record(i, "unchanged", { ops: [op] }); continue; }
    const t0 = process.hrtime.bigint();
    const { outcome, left } = await restore(workFile(bytes));
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    tally.record(i, outcome.ok ? "ACCEPTED" : `${outcome.code}/${outcome.details?.reason}`, { ms, ops: [op] });
    const where = `case ${i} ${op}`;
    if (outcome.ok) { problems.push(`${where}: a damaged ciphertext was ACCEPTED`); continue; }
    if (!ENVELOPE_CODES.has(outcome.code) || !outcome.details?.reason) problems.push(`${where}: refused ${outcome.code}/${outcome.details?.reason}`);
    if (outcome.evidence.integrity !== "not_run") problems.push(`${where}: integrity ${outcome.evidence.integrity}: the inner decoder saw unauthenticated bytes`);
    if (outcome.cleanup !== "removed" || left.length !== 0) problems.push(`${where}: staging keeps ${left.join(",")} (cleanup ${outcome.cleanup})`);
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `seed ${s.seed}`);
  assert.ok(Object.keys(s.outcomes).some((o) => o.startsWith("AUTHENTICATION_FAILED")) && Object.keys(s.outcomes).some((o) => o.startsWith("FORMAT_UNSUPPORTED")), JSON.stringify(s.outcomes));
});

test("a wrong identity is AUTHENTICATION_FAILED and leaves staging empty", async () => {
  const { outcome, left } = await restore(workFile(BASE_AGE), B);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "AUTHENTICATION_FAILED");
  assert.equal(outcome.details.reason, "no_identity_matched");
  assert.deepEqual(left, []);
});

test(`fuzz validly encrypted MALFORMED inner containers: authentication never bypasses the decoder (${caseCount(80)} cases)`, async () => {
  const target = "envelope-authentic-malformed-inner";
  const profile = ZRE_FUZZ_PROFILES.find((p) => p.id === "zre-v1.0");
  const count = caseCount(80);
  const tally = new FuzzTally(target, { defaultCases: 80 });
  const problems = [];
  for (let i = 0; i < count; i++) {
    const rng = caseRng(target, i);
    const seed = profile.seed(rng);
    const { bytes, ops } = i % 8 === 0 ? { bytes: seed.bytes, ops: ["valid-seed"] } : profile.mutate(rng, seed);
    // The plain decoder's verdict under the bound the restore path applies (the actual inner length).
    let plain;
    const parts = [];
    try {
      const v = await decodeZre([bytes], { limits: { maxInputBytes: BigInt(bytes.length) }, sink: (b) => { parts.push(Buffer.from(b)); } });
      plain = `ok:${v.originalSha256}`;
    } catch (error) {
      assert.ok(error instanceof RiemannContractError, String(error));
      plain = `${error.code}/${error.details.reason}`;
    }
    const { outcome, left } = await restore(ageEncryptCli(bytes));
    const wrapped = outcome.ok ? `ok:${outcome.restoredSha256}` : `${outcome.code}/${outcome.details?.reason}`;
    tally.record(i, plain.startsWith("ok:") ? "accepted" : plain.split("/")[0], { ops });
    const where = `case ${i} ops=${ops.join("+")}`;
    if (outcome.evidence.envelopeAuthentication !== "passed") problems.push(`${where}: envelope ${outcome.evidence.envelopeAuthentication}`);
    if (wrapped !== plain) problems.push(`${where}: plain decoder ${plain}, through the envelope ${wrapped}`);
    if (!outcome.ok) {
      if (outcome.evidence.integrity !== "failed") problems.push(`${where}: integrity ${outcome.evidence.integrity}`);
      if (left.length !== 0 || outcome.cleanup !== "removed") problems.push(`${where}: staging keeps ${left.join(",")}`);
    } else if (left.length !== 1) problems.push(`${where}: an accepted restore leaves ${left.length} files`);
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `seed ${s.seed}`);
  assert.ok(s.outcomes.accepted > 0 && (s.outcomes.INTEGRITY_FAILED ?? 0) > 0, JSON.stringify(s.outcomes));
});
