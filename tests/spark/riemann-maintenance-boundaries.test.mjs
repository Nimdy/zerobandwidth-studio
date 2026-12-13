/**
 * P17-T08 MAINTENANCE BOUNDARIES (docs/riemann/12-maintenance-boundaries.md).
 *
 * Acceptance: "Routine maintenance cannot silently change codec identities, invalidate old decryptability, promote a
 * research cipher or start an unattended campaign." Each test below is a tripwire for one of those four, read from the
 * live code and committed bytes rather than from prose:
 *
 *  1. OLD DECRYPTABILITY — a .zre.age made once with the pinned age v1.3.2 (2026-12-01) and committed as a frozen
 *     fixture must still decrypt, through the product's own ageDecrypt, to the exact committed inner container, and that
 *     container must still decode to its original. An age update, a provider re-pin or an envelope change that loses
 *     the ability to open yesterday's exports fails here. The identity is the public known-answer vector 0x01..0x20
 *     (also used by riemann-age-provider.test.mjs); it protects nothing.
 *  2. CODEC IDENTITIES — the v1 production allowlist, its levels and the manifest codec strings are exactly the frozen
 *     set; the committed v1 fixtures and adaptive-pcm/v1 golden vectors keep their recorded bytes. A new codec is a new
 *     versioned identity, never an edit of these.
 *  3. NO RESEARCH PROMOTION — no research transform id and no export profile id is accepted as a production codec, and
 *     the encrypted-export profile is only age-x25519/v1.
 *  4. NO UNATTENDED CAMPAIGN — no Riemann source schedules work (timers, cron, systemd OnCalendar), and the server's
 *     start-up hooks do not import Riemann execution code.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { PRODUCTION_CODEC_IDS, ZSTD_LEVELS, MANIFEST_CODEC_FOR, RiemannContractError } from "../../lib/riemann/contracts.ts";
import { AGE_PROFILE_ID, ageDecrypt } from "../../lib/riemann/crypto/age-provider-server.ts";
import { encodeBech32 } from "../../lib/riemann/crypto/recipients.ts";
import { decodeZre } from "../../lib/riemann/container/index.ts";
import { RESEARCH_TRANSFORM_IDS } from "../../lib/riemann/benchmarks/transforms.ts";
import { PROFILE_IDS } from "../../lib/riemann/profiles/adaptive-pcm.ts";
import { validateRunRequest } from "../../lib/riemann/job-server.ts";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-maint-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));

// ── 1. Old decryptability ────────────────────────────────────────────────────────────────────────────────────────

const FROZEN_AGE = path.join(ROOT, "tests/fixtures/riemann/age-x25519-v1-frozen/zeros-4096-zstd.zre.age");
const FROZEN_INNER = path.join(ROOT, "tests/fixtures/riemann/zre-v1/zeros-4096-zstd.zre");
const FROZEN = {
  ciphertextSha256: "716fff29f3a58895d814ea1f1b42c41a545cc2ba881c7a2856db7131c6d61172",
  innerSha256: "0ca401fdf3534ea1454c5846683c9a87ca59eeac35f2b8ca1001e27655ce052d",
  originalSha256: "ad7facb2586fc6e966c004d7d1d16b024f5805ff7cb47c7a85dabd8b48892ca7",
  originalBytes: 4096,
};

test("a .zre.age made on 2026-12-01 with the pinned age still opens to its exact inner container and original", async () => {
  const ciphertext = readFileSync(FROZEN_AGE);
  assert.equal(sha(ciphertext), FROZEN.ciphertextSha256, "the frozen ciphertext is never regenerated");
  assert.equal(sha(readFileSync(FROZEN_INNER)), FROZEN.innerSha256);

  const work = mkdtempSync(path.join(TMP, "dec-"));
  const keyFile = path.join(work, "known.txt");
  const known = encodeBech32("age-secret-key-", Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toUpperCase();
  writeFileSync(keyFile, `${known}\n`, { mode: 0o600 });
  const out = path.join(work, "inner.zre");
  const result = await ageDecrypt(FROZEN_AGE, out, keyFile);
  assert.equal(result.stanzaCount, 1);
  const inner = readFileSync(out);
  assert.equal(sha(inner), FROZEN.innerSha256, "decrypts to the exact committed inner container");

  const parts = [];
  const v = await decodeZre([inner], { sink: (b) => { parts.push(Buffer.from(b)); } });
  const original = Buffer.concat(parts);
  assert.equal(original.length, FROZEN.originalBytes);
  assert.equal(sha(original), FROZEN.originalSha256);
  assert.equal(v.originalSha256, FROZEN.originalSha256);
});

// ── 2. Codec identities ──────────────────────────────────────────────────────────────────────────────────────────

test("the v1 production codec identities are exactly the frozen set", () => {
  assert.deepEqual([...PRODUCTION_CODEC_IDS], ["raw/v1", "zstd/v1"]);
  assert.deepEqual([...ZSTD_LEVELS], [1, 3, 9]);
  assert.deepEqual({ ...MANIFEST_CODEC_FOR }, { "raw/v1": "raw", "zstd/v1": "zstd" });
  assert.deepEqual([...PROFILE_IDS], ["adaptive-pcm/v1"], "a new profile is a new versioned contract (docs/riemann/11)");
});

/** Recorded 2026-12-01: every committed container fixture and golden vector, by SHA-256 of its bytes. */
function fixtureDigests(dir) {
  const out = {};
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (statSync(file).isFile() && /\.(zre|zrap|bin|wav|json)$/.test(name)) out[name] = sha(readFileSync(file));
  }
  return out;
}

test("committed v1 containers and adaptive-pcm/v1 golden vectors keep their recorded bytes", () => {
  const recorded = JSON.parse(readFileSync(path.join(ROOT, "tests/fixtures/riemann/maintenance-digests.json"), "utf8"));
  for (const dir of Object.keys(recorded).filter((k) => !k.startsWith("_"))) {
    const current = fixtureDigests(path.join(ROOT, dir));
    for (const [name, digest] of Object.entries(recorded[dir])) {
      assert.equal(current[name], digest, `${dir}/${name} changed: a codec identity is never edited in place`);
    }
  }
  assert.ok(Object.keys(recorded["tests/fixtures/riemann/zre-v1"]).length >= 4);
  assert.ok(Object.keys(recorded["tests/fixtures/riemann/zre-adaptive-pcm-v1"]).length >= 10);
});

// ── 3. No research promotion ─────────────────────────────────────────────────────────────────────────────────────

function packRequest(codec, extra = {}) {
  return {
    operation: "pack",
    input: { artifactId: "11111111-1111-4111-8111-111111111111", expectedSha256: "a".repeat(64) },
    codec,
    ...extra,
  };
}

function refusedWith(fn, code) {
  let caught = null;
  try { fn(); } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected ${code}, got ${caught}`);
  assert.equal(caught.code, code);
  return caught;
}

test("no research transform and no export profile is accepted as a production codec", () => {
  assert.ok(RESEARCH_TRANSFORM_IDS.length > 0);
  const offered = [...RESEARCH_TRANSFORM_IDS, ...PROFILE_IDS, "research:adaptive.v1/pcm", "flac/v1", "zstd/v2"];
  for (const id of offered) {
    assert.equal(PRODUCTION_CODEC_IDS.includes(id), false, id);
    refusedWith(() => validateRunRequest(packRequest({ codecId: id, level: null, chunkRawBytes: "4194304" })), "CODEC_UNSUPPORTED");
  }
  // The control: the frozen codecs are accepted by the same validator.
  assert.equal(validateRunRequest(packRequest({ codecId: "raw/v1", level: null, chunkRawBytes: "4194304" })).codec.codecId, "raw/v1");
});

test("the encrypted-export profile is only age-x25519/v1; a research cipher id is refused", () => {
  assert.equal(AGE_PROFILE_ID, "age-x25519/v1");
  const recipients = ["22222222-2222-4222-8222-222222222222"];
  for (const profileId of ["riemann-cipher/v1", "research:riemann-stream/v0", "age-x25519/v2", "age-scrypt/v1"]) {
    const e = refusedWith(() => validateRunRequest(packRequest(
      { codecId: "raw/v1", level: null, chunkRawBytes: "4194304" },
      { envelope: { profileId, recipientIds: recipients }, decryptionIdentityId: "33333333-3333-4333-8333-333333333333" },
    )), "SPEC_INVALID");
    assert.equal(e.details.reason, "envelope_profile_unsupported");
  }
});

// ── 4. No unattended campaign ────────────────────────────────────────────────────────────────────────────────────

function sources(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx|mjs|js|py|sh)$/.test(entry.name)) out.push(p);
  }
  return out;
}

const SCHEDULERS = [
  [/\bOnCalendar\b/, "systemd calendar timer"],
  [/\bcrontab\b/, "cron"],
  [/systemd-run[^\n]*--on-(?:calendar|active|boot|unit-active)/, "transient systemd timer"],
  [/\.timer\b["'`]/, "systemd .timer unit"],
  [/setInterval\s*\(/, "interval timer"],
];

/**
 * The only intervals Riemann code may hold are bounded to one run's lifetime: the execution heartbeat and the child
 * poll in execution-server.ts, each cleared when that run settles. Anything else that repeats is a scheduler.
 */
const RUN_SCOPED_INTERVALS = new Map([["lib/riemann/execution-server.ts", 2]]);

test("no Riemann source schedules work, and start-up hooks import no Riemann execution", () => {
  const files = ["lib/riemann", "scripts/riemann", "app/api/riemann", "components/rnd/riemann"]
    .flatMap((d) => sources(path.join(ROOT, d)));
  assert.ok(files.length > 50, "scanned the Riemann tree");
  const intervals = new Map();
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const text = readFileSync(file, "utf8");
    for (const [pattern, what] of SCHEDULERS) {
      if (what === "interval timer") {
        const n = (text.match(/setInterval\s*\(/g) ?? []).length;
        if (n) intervals.set(rel, n);
        continue;
      }
      assert.equal(pattern.test(text), false, `${rel} contains a ${what}`);
    }
  }
  for (const [rel, n] of intervals) {
    if (rel.startsWith("components/")) continue; // browser polling of a page the operator has open, not server work
    assert.equal(n, RUN_SCOPED_INTERVALS.get(rel), `${rel} holds ${n} interval timer(s); only run-scoped intervals are allowed`);
  }
  for (const hook of ["instrumentation.ts", "instrumentation-node.ts"]) {
    const text = readFileSync(path.join(ROOT, hook), "utf8");
    assert.equal(/riemann/i.test(text), false, `${hook} must not start Riemann work`);
  }
});
