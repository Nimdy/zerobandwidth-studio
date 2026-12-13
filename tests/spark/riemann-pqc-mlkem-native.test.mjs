/**
 * H-CRYPTO-2 CROSS-CHECK: the research ML-KEM (lib/riemann/research/pqc/mlkem.ts) against mlkem-native v2.1.0, the PQ
 * Code Package's native implementation, built on the DGX Spark by scripts/riemann/providers/acquire-mlkem-native.sh
 * with BOTH its AArch64 native backend and its portable C backend (scripts/riemann/providers/mlkem-native-driver.c over
 * mlkem-native's public API). As for the age provider, a host without the provider FAILS this file: the first
 * statement resolves and verifies every driver against provider.json. Nothing here is skipped.
 *
 * WHAT THIS DOES AND DOES NOT ESTABLISH. The TypeScript ML-KEM is a research reference for mathematical inspection. It
 * is NOT constant-time and NOT production-secure. Byte-for-byte agreement with an established implementation, like
 * passing NIST vectors, shows functional agreement on the inputs tried; it does not establish implementation security
 * (side channels, fault behaviour, memory handling). Production post-quantum encryption in Studio is upstream age.
 *
 * For each parameter set and each mlkem-native backend:
 *  1. 200 seeds (d, z, m) from a per-run random root (printed with any failure; ZB_MLKEM_XCHECK_ROOT=<64 hex> replays
 *     it): keys (KeyGen_internal vs keypair_derand), ciphertexts and shared secrets (Encaps_internal vs enc_derand),
 *     and Decaps vs dec, byte for byte.
 *  2. Implicit rejection: ciphertexts with ONE bit flipped (first bit, last bit, the first bit of the v part, a middle
 *     bit, a random bit), uniformly random ciphertexts, and a valid ciphertext for a DIFFERENT key. Both must return the
 *     same K̄, and K̄ must equal J(z‖c) = SHAKE256(z‖c, 32) computed here independently of both implementations.
 *  3. Wrong lengths: mlkem-native's API takes fixed-size buffers and has no length argument, so the length check
 *     lives at OUR driver boundary (it answers "ERR …" and does not call the API); the TypeScript throws MlKemInputError
 *     naming the FIPS 203 type check. Each case records what each side did.
 *  4. FIPS 203 §7.2 modulus check (an ek coefficient ≥ q) and §7.3 hash check (a dk whose stored H(ek) is wrong):
 *     mlkem-native's own check_pk / check_sk (MLK_ERR_INVALID_PK = -4, MLK_ERR_INVALID_SK = -5) and its enc / dec, which
 *     apply the same checks, against the TypeScript encapsulationKeyProblem / decapsulationKeyProblem and its throws.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, lstatSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  decaps,
  decapsulationKeyProblem,
  encapsInternal,
  encapsulationKeyProblem,
  keyGenInternal,
  MlKemInputError,
  PARAMETER_SETS,
} from "../../lib/riemann/research/pqc/mlkem.ts";

const LOCK = JSON.parse(readFileSync(new URL("../../scripts/riemann/dependency-lock.json", import.meta.url), "utf8"));
const MLKEM_LOCK = LOCK.providers.find((p) => p.id === "mlkem-native/v2.1.0");
const DRIVER_SOURCE = new URL("../../scripts/riemann/providers/mlkem-native-driver.c", import.meta.url);
const SETS = [["ML-KEM-512", 512], ["ML-KEM-768", 768], ["ML-KEM-1024", 1024]];
const BACKENDS = ["aarch64-native", "c"];
const SEEDS = 200;
const MLK_ERR_INVALID_PK = -4;
const MLK_ERR_INVALID_SK = -5;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hex = (u8) => Buffer.from(u8).toString("hex");
const bytes = (h) => new Uint8Array(Buffer.from(h, "hex"));
const shake = (label, length) => new Uint8Array(createHash("shake256", { outputLength: length }).update(label).digest());
const J = (z, c) => new Uint8Array(createHash("shake256", { outputLength: 32 }).update(z).update(c).digest());

// ── Resolve and verify the provider (fails the file when absent) ──
const ROOT = (() => {
  const configured = (process.env.RIEMANN_PROVIDER_ROOT ?? "").trim();
  return configured || path.join(os.homedir(), ".local", "share", "zerobandwidth", "riemann-providers");
})();
const MANIFEST_PATH = path.join(ROOT, "mlkem-native/v2.1.0/provider.json");
let MANIFEST;
try {
  MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
} catch (error) {
  throw new Error(`mlkem-native v2.1.0 is not installed on this host (${MANIFEST_PATH}: ${error.code ?? error.message}). Run scripts/riemann/providers/acquire-mlkem-native.sh --from <archive> --vectors <dir>.`);
}
const DRIVERS = {};
for (const [, level] of SETS) {
  for (const backend of BACKENDS) {
    const name = `mlkem-native-driver-${level}-${backend}`;
    const record = MANIFEST.executables?.[name];
    assert.ok(record, `provider.json lists no ${name}`);
    const file = path.join(ROOT, record.relativePath);
    assert.ok(lstatSync(file).isFile(), `${file} is not a regular file`);
    const content = readFileSync(file);
    assert.equal(content.length, record.size, `${name} size differs from provider.json`);
    assert.equal(sha256(content), record.sha256, `${name} differs from provider.json; re-run acquire-mlkem-native.sh --verify`);
    DRIVERS[`${level}/${backend}`] = file;
  }
}

/** One driver process answering every request line in order. */
function driver(level, backend, lines) {
  const r = spawnSync(DRIVERS[`${level}/${backend}`], ["kat"], { input: lines.join("\n") + "\n", env: {}, maxBuffer: 256 << 20, encoding: "utf8" });
  assert.equal(r.status, 0, `driver ${level}/${backend} exited ${r.status}: ${r.stderr}`);
  const out = r.stdout.trimEnd().split("\n");
  assert.equal(out.length, lines.length, `driver ${level}/${backend} answered ${out.length} of ${lines.length} requests`);
  return out.map((line) => line.split(" "));
}

const ROOT_SEED = process.env.ZB_MLKEM_XCHECK_ROOT ? Buffer.from(process.env.ZB_MLKEM_XCHECK_ROOT, "hex") : randomBytes(32);
const RUN = `root=${ROOT_SEED.toString("hex")}`;
const seed = (set, i, what, length = 32) => shake(Buffer.concat([ROOT_SEED, Buffer.from(`/${set}/${i}/${what}`)]), length);

test("the provider is the pinned release, its drivers are the bytes provider.json recorded, built from this driver source", () => {
  assert.ok(MLKEM_LOCK, "dependency-lock.json has no mlkem-native/v2.1.0 entry");
  assert.equal(MANIFEST.archive.sha256, MLKEM_LOCK.upstream.archive.sha256);
  assert.equal(MANIFEST.upstream.commit, MLKEM_LOCK.upstream.commit);
  assert.equal(MANIFEST.verification.upstreamSuiteNativeOpt1.result, "pass");
  assert.equal(MANIFEST.verification.upstreamSuitePortableOpt0.result, "pass");
  assert.equal(MANIFEST.driverSource.sha256, sha256(readFileSync(DRIVER_SOURCE)),
    "scripts/riemann/providers/mlkem-native-driver.c changed since the drivers were built: rebuild the provider (acquire-mlkem-native.sh) before trusting this check");
  for (const [set, level] of SETS) {
    for (const backend of BACKENDS) {
      const info = JSON.parse(spawnSync(DRIVERS[`${level}/${backend}`], ["info"], { env: {}, encoding: "utf8" }).stdout);
      const p = PARAMETER_SETS[set];
      assert.deepEqual(info, {
        driver: "zb-mlkem-native-driver/1", parameterSet: set, backend,
        sizes: { encapsulationKeyBytes: p.encapsulationKeyBytes, decapsulationKeyBytes: p.decapsulationKeyBytes, ciphertextBytes: p.ciphertextBytes, sharedSecretBytes: 32 },
      });
    }
  }
});

for (const [set, level] of SETS) {
  const p = PARAMETER_SETS[set];
  // The TypeScript side, computed once per parameter set and shared by both backends.
  const cases = Array.from({ length: SEEDS }, (_, i) => {
    const d = seed(set, i, "d"), z = seed(set, i, "z"), m = seed(set, i, "m");
    const pair = keyGenInternal(set, d, z);
    const enc = encapsInternal(set, pair.ek, m);
    return { d, z, m, pair, enc };
  });

  for (const backend of BACKENDS) {
    test(`${set} / ${backend}: keys, ciphertexts and shared secrets agree byte for byte on ${SEEDS} random seeds (${RUN})`, () => {
      const keys = driver(level, backend, cases.map((c) => `K ${hex(c.d)}${hex(c.z)}`));
      const encs = driver(level, backend, cases.map((c) => `E ${hex(c.pair.ek)} ${hex(c.m)}`));
      const decs = driver(level, backend, cases.map((c) => `D ${hex(c.pair.dk)} ${hex(c.enc.ciphertext)}`));
      cases.forEach((c, i) => {
        const at = `${set}/${backend} seed ${i} ${RUN}`;
        assert.deepEqual(keys[i].slice(0, 2), ["K", "0"], at);
        assert.equal(keys[i][2], hex(c.pair.ek), `ek ${at}`);
        assert.equal(keys[i][3], hex(c.pair.dk), `dk ${at}`);
        assert.deepEqual(encs[i].slice(0, 2), ["E", "0"], at);
        assert.equal(encs[i][2], hex(c.enc.ciphertext), `ciphertext ${at}`);
        assert.equal(encs[i][3], hex(c.enc.sharedSecret), `encapsulated secret ${at}`);
        assert.deepEqual(decs[i], ["D", "0", hex(c.enc.sharedSecret)], `decapsulated secret ${at}`);
        assert.equal(hex(decaps(set, c.pair.dk, c.enc.ciphertext)), hex(c.enc.sharedSecret), `TS decaps ${at}`);
      });
    });

    test(`${set} / ${backend}: implicit rejection gives the same K̄ = J(z‖c) for bit flips, random ciphertexts and another key's ciphertext (${RUN})`, () => {
      const vStart = 32 * p.du * p.k; // first byte of the compressed v part
      const requests = [];
      const expected = [];
      const tamper = (dk, z, c, label) => {
        const ts = decaps(set, dk, c); // the TypeScript returns K̄; it does not throw
        const kBar = J(z, c);
        assert.equal(hex(ts), hex(kBar), `TS K̄ ${label}`);
        requests.push(`D ${hex(dk)} ${hex(c)}`);
        expected.push({ kBar, label });
      };
      for (let i = 0; i < 40; i += 1) {
        const { pair, enc, z } = cases[i];
        const c0 = enc.ciphertext;
        const randomBit = seed(set, i, "bit", 4).reduce((a, b) => a * 256 + b, 0) % (c0.length * 8);
        for (const bit of [0, c0.length * 8 - 1, vStart * 8, (c0.length * 8) >> 1, randomBit]) {
          const c = Uint8Array.from(c0);
          c[bit >> 3] ^= 1 << (bit & 7);
          tamper(pair.dk, z, c, `seed ${i} bit ${bit}`);
        }
        tamper(pair.dk, z, seed(set, i, "random-ct", p.ciphertextBytes), `seed ${i} random ciphertext`);
        const other = cases[(i + 1) % SEEDS];
        tamper(pair.dk, z, other.enc.ciphertext, `seed ${i} ciphertext for seed ${(i + 1) % SEEDS}'s key`);
      }
      const answers = driver(level, backend, requests);
      answers.forEach((answer, k) => {
        assert.deepEqual(answer, ["D", "0", hex(expected[k].kBar)], `mlkem-native K̄ ${set}/${backend} ${expected[k].label} ${RUN}`);
      });
      assert.equal(answers.length, 40 * 7);
    });

    test(`${set} / ${backend}: wrong lengths are refused by our driver boundary (no API call) and by the TypeScript type checks`, () => {
      const { pair, enc, d, z, m } = cases[0];
      const longer = (u8) => Uint8Array.from([...u8, 0]);
      const shorter = (u8) => u8.slice(0, u8.length - 1);
      const rows = [
        { req: `K ${hex(shorter(Uint8Array.from([...d, ...z])))}`, ts: () => keyGenInternal(set, shorter(d), z), check: "seed" },
        { req: `K ${hex(longer(Uint8Array.from([...d, ...z])))}`, ts: () => keyGenInternal(set, d, longer(z)), check: "seed" },
        { req: `E ${hex(shorter(pair.ek))} ${hex(m)}`, ts: () => encapsInternal(set, shorter(pair.ek), m), check: "encapsulation key type check" },
        { req: `E ${hex(longer(pair.ek))} ${hex(m)}`, ts: () => encapsInternal(set, longer(pair.ek), m), check: "encapsulation key type check" },
        { req: `E ${hex(pair.ek)} ${hex(shorter(m))}`, ts: () => encapsInternal(set, pair.ek, shorter(m)), check: "seed" },
        { req: `D ${hex(pair.dk)} ${hex(shorter(enc.ciphertext))}`, ts: () => decaps(set, pair.dk, shorter(enc.ciphertext)), check: "ciphertext type check" },
        { req: `D ${hex(pair.dk)} ${hex(longer(enc.ciphertext))}`, ts: () => decaps(set, pair.dk, longer(enc.ciphertext)), check: "ciphertext type check" },
        { req: `D ${hex(shorter(pair.dk))} ${hex(enc.ciphertext)}`, ts: () => decaps(set, shorter(pair.dk), enc.ciphertext), check: "decapsulation key type check" },
        { req: `D ${hex(longer(pair.dk))} ${hex(enc.ciphertext)}`, ts: () => decaps(set, longer(pair.dk), enc.ciphertext), check: "decapsulation key type check" },
        { req: `P ${hex(shorter(pair.ek))}`, ts: () => assert.equal(encapsulationKeyProblem(set, shorter(pair.ek)), "type check: wrong length"), check: null },
        { req: `S ${hex(longer(pair.dk))}`, ts: () => assert.equal(decapsulationKeyProblem(set, longer(pair.dk)), "type check: wrong length"), check: null },
      ];
      const answers = driver(level, backend, rows.map((r) => r.req));
      rows.forEach((row, k) => {
        assert.equal(answers[k][0], "ERR", `driver must refuse ${row.req.slice(0, 2)} (${k}) at its boundary, got ${answers[k].join(" ").slice(0, 80)}`);
        if (row.check) {
          assert.throws(row.ts, (error) => error instanceof MlKemInputError && error.check === row.check, `TS ${k}`);
        } else {
          row.ts();
        }
      });
    });

    test(`${set} / ${backend}: FIPS 203 §7.2 modulus check and §7.3 hash check agree (check_pk/check_sk, enc/dec vs the TypeScript)`, () => {
      const { pair, enc, m } = cases[1];
      // ek with its first 12-bit coefficient set to 4095 (≥ q = 3329): bytes 0 and the low nibble of byte 1.
      const badEk = Uint8Array.from(pair.ek);
      badEk[0] = 0xff;
      badEk[1] |= 0x0f;
      // ek with its first coefficient = q exactly (3329 = 0xD01): the smallest unreduced value.
      const qEk = Uint8Array.from(pair.ek);
      qEk[0] = 0x01;
      qEk[1] = (qEk[1] & 0xf0) | 0x0d;
      // dk whose stored H(ek) (bytes 768k+32 .. 768k+64) has one bit flipped; and dk whose embedded ek was changed.
      const badHashDk = Uint8Array.from(pair.dk);
      badHashDk[768 * p.k + 32] ^= 0x01;
      const badEkInDk = Uint8Array.from(pair.dk);
      badEkInDk[384 * p.k] ^= 0x01;
      const answers = driver(level, backend, [
        `P ${hex(pair.ek)}`, `P ${hex(badEk)}`, `P ${hex(qEk)}`,
        `E ${hex(badEk)} ${hex(m)}`, `E ${hex(qEk)} ${hex(m)}`,
        `S ${hex(pair.dk)}`, `S ${hex(badHashDk)}`, `S ${hex(badEkInDk)}`,
        `D ${hex(badHashDk)} ${hex(enc.ciphertext)}`, `D ${hex(badEkInDk)} ${hex(enc.ciphertext)}`,
      ]);
      assert.deepEqual(answers, [
        ["P", "0"], ["P", String(MLK_ERR_INVALID_PK)], ["P", String(MLK_ERR_INVALID_PK)],
        ["E", String(MLK_ERR_INVALID_PK), "-", "-"], ["E", String(MLK_ERR_INVALID_PK), "-", "-"],
        ["S", "0"], ["S", String(MLK_ERR_INVALID_SK)], ["S", String(MLK_ERR_INVALID_SK)],
        ["D", String(MLK_ERR_INVALID_SK), "-"], ["D", String(MLK_ERR_INVALID_SK), "-"],
      ]);
      assert.equal(encapsulationKeyProblem(set, pair.ek), null);
      for (const ek of [badEk, qEk]) {
        assert.match(encapsulationKeyProblem(set, ek), /^modulus check/);
        assert.throws(() => encapsInternal(set, ek, m), (e) => e instanceof MlKemInputError && e.check === "encapsulation key modulus check");
      }
      assert.equal(decapsulationKeyProblem(set, pair.dk), null);
      for (const dk of [badHashDk, badEkInDk]) {
        assert.match(decapsulationKeyProblem(set, dk), /^hash check/);
        assert.throws(() => decaps(set, dk, enc.ciphertext), (e) => e instanceof MlKemInputError && e.check === "decapsulation key hash check");
      }
    });
  }
}

test("the bench mode reports per-operation median and IQR, sizes and peak RSS, and checks every round trip", () => {
  for (const backend of BACKENDS) {
    const r = spawnSync(DRIVERS[`768/${backend}`], ["bench", "50", "5"], { env: {}, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const m = JSON.parse(r.stdout);
    assert.equal(m.schema, "zerobandwidth-riemann-pqc-measure-native/v1");
    assert.equal(m.backend, backend);
    assert.equal(m.iterations, 50);
    for (const op of ["keyGen", "encaps", "decaps"]) {
      assert.equal(m[op].samples, 50);
      assert.ok(m[op].medianNs > 0 && m[op].iqrNs >= 0 && m[op].minNs <= m[op].medianNs && m[op].medianNs <= m[op].maxNs, op);
    }
    assert.deepEqual(m.sizes, { encapsulationKeyBytes: 1184, decapsulationKeyBytes: 2400, ciphertextBytes: 1088, sharedSecretBytes: 32 });
    assert.ok(m.peakRssKiB > 0);
  }
});
