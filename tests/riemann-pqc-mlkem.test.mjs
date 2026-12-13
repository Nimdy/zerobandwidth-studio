// H-CRYPTO-2 reference: the research ML-KEM (lib/riemann/research/pqc/mlkem.ts) against NIST's ACVP FIPS 203 vectors
// (a trimmed, verbatim subset in tests/fixtures/riemann/pqc/), the FIPS 203 input checks, a randomized round trip, a
// ciphertext bit flip, and the measurement helper's shape. Mutation proofs on the Spark (2026-12-02), both reverted
// before commit: ζ = 13 in place of 17 failed 5 of 10 tests (the keyGen, encapsulation and decapsulation vectors, the
// round trip, the measurement round-trip check); Decaps always returning K′ (no implicit rejection) failed 2 of 10 (the
// ACVP modified-ciphertext vectors and the bit-flip J(z‖c) check).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  decaps,
  decapsulationKeyProblem,
  encaps,
  encapsInternal,
  encapsulationKeyProblem,
  keyGen,
  keyGenInternal,
  mlKem,
  MlKemInputError,
  PARAMETER_SETS,
} from "../lib/riemann/research/pqc/mlkem.ts";
import { measureMlKem, summarize, MEASURE_SCHEMA } from "../lib/riemann/research/pqc/measure.ts";

const FIXTURES = path.resolve(import.meta.dirname, "fixtures/riemann/pqc");
const load = (name) => JSON.parse(readFileSync(path.join(FIXTURES, name), "utf8"));
const KEYGEN = load("acvp-ml-kem-keygen-fips203.json");
const ENCAP_DECAP = load("acvp-ml-kem-encapdecap-fips203.json");
const SETS = ["ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"];

const bytes = (hex) => new Uint8Array(Buffer.from(hex, "hex"));
const hex = (u8) => Buffer.from(u8).toString("hex").toUpperCase();

function groups(doc, fn) {
  return doc.testGroups.filter((g) => (fn === undefined ? true : g.function === fn));
}

test("the fixtures are the pinned ACVP revision and cover every parameter set and function", () => {
  for (const doc of [KEYGEN, ENCAP_DECAP]) {
    assert.equal(doc.source.repository, "https://github.com/usnistgov/ACVP-Server");
    assert.equal(doc.source.revision, "c719d09ba78c58c8a2083f0967c23fafb2e088bc");
    assert.equal(doc.algorithm, "ML-KEM");
    assert.equal(doc.revision, "FIPS203");
  }
  assert.deepEqual(groups(KEYGEN).map((g) => g.parameterSet).sort(), [...SETS].sort());
  for (const fn of ["encapsulation", "decapsulation", "encapsulationKeyCheck", "decapsulationKeyCheck"]) {
    assert.deepEqual(groups(ENCAP_DECAP, fn).map((g) => g.parameterSet).sort(), [...SETS].sort(), fn);
  }
  // Decapsulation keeps both valid ciphertexts and modified ones (the implicit-rejection path); the key checks keep
  // both outcomes.
  for (const fn of ["decapsulation", "encapsulationKeyCheck", "decapsulationKeyCheck"]) {
    for (const g of groups(ENCAP_DECAP, fn)) {
      assert.ok(g.tests.some((t) => t.testPassed === true), `${fn} ${g.parameterSet} keeps a passing case`);
      assert.ok(g.tests.some((t) => t.testPassed === false), `${fn} ${g.parameterSet} keeps a failing case`);
    }
  }
});

test("ACVP keyGen: ek and dk match byte for byte from (d, z)", () => {
  let count = 0;
  for (const g of groups(KEYGEN)) {
    const kem = mlKem(g.parameterSet);
    for (const t of g.tests) {
      const { ek, dk } = kem.keyGenInternal(bytes(t.d), bytes(t.z));
      assert.equal(hex(ek), t.ek.toUpperCase(), `tcId ${t.tcId} ek`);
      assert.equal(hex(dk), t.dk.toUpperCase(), `tcId ${t.tcId} dk`);
      count += 1;
    }
  }
  assert.equal(count, 12);
});

test("ACVP encapsulation: c and K match byte for byte from (ek, m), and decapsulation recovers K", () => {
  let count = 0;
  for (const g of groups(ENCAP_DECAP, "encapsulation")) {
    for (const t of g.tests) {
      const { sharedSecret, ciphertext } = encapsInternal(g.parameterSet, bytes(t.ek), bytes(t.m));
      assert.equal(hex(ciphertext), t.c.toUpperCase(), `tcId ${t.tcId} c`);
      assert.equal(hex(sharedSecret), t.k.toUpperCase(), `tcId ${t.tcId} K`);
      assert.equal(hex(decaps(g.parameterSet, bytes(t.dk), bytes(t.c))), t.k.toUpperCase(), `tcId ${t.tcId} decaps`);
      count += 1;
    }
  }
  assert.equal(count, 12);
});

test("ACVP decapsulation: valid ciphertexts give K, modified ciphertexts give the implicit-rejection key K̄", () => {
  let valid = 0;
  let rejected = 0;
  for (const g of groups(ENCAP_DECAP, "decapsulation")) {
    for (const t of g.tests) {
      const k = decaps(g.parameterSet, bytes(t.dk), bytes(t.c));
      assert.equal(hex(k), t.k.toUpperCase(), `tcId ${t.tcId} (${t.reason})`);
      if (t.testPassed) valid += 1;
      else {
        assert.equal(t.reason, "modified ciphertext");
        rejected += 1;
      }
    }
  }
  assert.equal(valid, 9);
  assert.equal(rejected, 9);
});

test("ACVP key checks: the §7.2 modulus check and §7.3 hash check agree with every expected verdict", () => {
  let count = 0;
  for (const g of groups(ENCAP_DECAP, "encapsulationKeyCheck")) {
    for (const t of g.tests) {
      const problem = encapsulationKeyProblem(g.parameterSet, bytes(t.ek));
      assert.equal(problem === null, t.testPassed, `tcId ${t.tcId} (${t.reason}): ${problem}`);
      if (!t.testPassed) {
        assert.throws(() => encapsInternal(g.parameterSet, bytes(t.ek), new Uint8Array(32)), MlKemInputError);
      }
      count += 1;
    }
  }
  for (const g of groups(ENCAP_DECAP, "decapsulationKeyCheck")) {
    const ctBytes = PARAMETER_SETS[g.parameterSet].ciphertextBytes;
    for (const t of g.tests) {
      const problem = decapsulationKeyProblem(g.parameterSet, bytes(t.dk));
      assert.equal(problem === null, t.testPassed, `tcId ${t.tcId} (${t.reason}): ${problem}`);
      if (!t.testPassed) {
        assert.throws(() => decaps(g.parameterSet, bytes(t.dk), new Uint8Array(ctBytes)), MlKemInputError);
      }
      count += 1;
    }
  }
  assert.equal(count, 24);
});

test("malformed keys and ciphertexts are refused per FIPS 203", () => {
  for (const set of SETS) {
    const p = PARAMETER_SETS[set];
    const { ek, dk } = keyGenInternal(set, new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
    assert.equal(ek.length, p.encapsulationKeyBytes);
    assert.equal(dk.length, p.decapsulationKeyBytes);
    assert.equal(encapsulationKeyProblem(set, ek), null);
    assert.equal(decapsulationKeyProblem(set, dk), null);
    const m = new Uint8Array(32).fill(3);
    const { ciphertext } = encapsInternal(set, ek, m);

    // Type checks: wrong lengths.
    assert.throws(() => encapsInternal(set, ek.subarray(1), m), MlKemInputError);
    assert.throws(() => encapsInternal(set, new Uint8Array([...ek, 0]), m), MlKemInputError);
    assert.throws(() => decaps(set, dk.subarray(1), ciphertext), MlKemInputError);
    assert.throws(() => decaps(set, dk, ciphertext.subarray(1)), MlKemInputError);
    assert.throws(() => keyGenInternal(set, new Uint8Array(31), new Uint8Array(32)), MlKemInputError);

    // Modulus check: set the first 12-bit coefficient to 4095 (≥ q).
    const badEk = Uint8Array.from(ek);
    badEk[0] = 0xff;
    badEk[1] |= 0x0f;
    assert.match(encapsulationKeyProblem(set, badEk), /modulus check/);
    assert.throws(() => encapsInternal(set, badEk, m), (error) => error instanceof MlKemInputError && /modulus/.test(error.check));
    // The ρ bytes are not coefficients: changing them keeps the key well formed.
    const otherRho = Uint8Array.from(ek);
    otherRho[otherRho.length - 1] ^= 1;
    assert.equal(encapsulationKeyProblem(set, otherRho), null);

    // Hash check: flip one bit of the embedded ek, then one bit of the stored H(ek).
    for (const offset of [384 * p.k, 768 * p.k + 32]) {
      const badDk = Uint8Array.from(dk);
      badDk[offset] ^= 1;
      assert.match(decapsulationKeyProblem(set, badDk), /hash check/);
      assert.throws(() => decaps(set, badDk, ciphertext), (error) => error instanceof MlKemInputError && /hash/.test(error.check));
    }
  }
  assert.throws(() => mlKem("ML-KEM-2048"), RangeError);
});

test("randomized round trip: decaps(dk, encaps(ek).c) recovers the shared secret for every parameter set", () => {
  for (const set of SETS) {
    for (let i = 0; i < 3; i += 1) {
      const kem = mlKem(set);
      const { ek, dk } = kem.keyGen();
      const { sharedSecret, ciphertext } = kem.encaps(ek);
      assert.equal(sharedSecret.length, 32);
      assert.equal(ciphertext.length, kem.params.ciphertextBytes);
      assert.deepEqual(kem.decaps(dk, ciphertext), sharedSecret);
      // Fresh randomness each time.
      assert.notDeepEqual(encaps(set, ek).sharedSecret, sharedSecret);
      assert.notDeepEqual(keyGen(set).ek, ek);
    }
  }
});

test("a one-bit ciphertext mutation changes the shared secret to the implicit-rejection key J(z‖c)", async () => {
  const { createHash } = await import("node:crypto");
  for (const set of SETS) {
    const p = PARAMETER_SETS[set];
    const { ek, dk } = keyGen(set);
    const { sharedSecret, ciphertext } = encaps(set, ek);
    for (const bit of [0, 8 * ciphertext.length - 1, 4 * ciphertext.length + 3]) {
      const mutated = Uint8Array.from(ciphertext);
      mutated[bit >> 3] ^= 1 << (bit & 7);
      const k = decaps(set, dk, mutated);
      assert.notDeepEqual(k, sharedSecret, `${set} bit ${bit}`);
      const z = dk.subarray(768 * p.k + 64);
      const kBar = createHash("shake256", { outputLength: 32 }).update(z).update(mutated).digest();
      assert.equal(hex(k), hex(kBar), `${set} bit ${bit}: implicit rejection`);
    }
  }
});

test("the measurement helper reports medians, IQR and sizes in the expected shape (a few iterations only)", () => {
  const m = measureMlKem("ML-KEM-512", { iterations: 3, warmup: 1 });
  assert.equal(m.schema, MEASURE_SCHEMA);
  assert.equal(m.parameterSet, "ML-KEM-512");
  assert.equal(m.iterations, 3);
  assert.equal(m.warmup, 1);
  for (const op of ["keyGen", "encaps", "decaps"]) {
    const s = m[op];
    assert.equal(s.samples, 3);
    assert.ok(s.medianNs > 0 && Number.isFinite(s.medianNs), op);
    assert.ok(s.minNs <= s.q1Ns && s.q1Ns <= s.medianNs && s.medianNs <= s.q3Ns && s.q3Ns <= s.maxNs, op);
    assert.equal(s.iqrNs, s.q3Ns - s.q1Ns);
  }
  assert.deepEqual(m.sizes, { encapsulationKeyBytes: 800, decapsulationKeyBytes: 1632, ciphertextBytes: 768, sharedSecretBytes: 32 });
  assert.equal(m.runtime.node, process.version);
  assert.deepEqual(summarize([4, 1, 3, 2]), { samples: 4, medianNs: 2.5, q1Ns: 1.75, q3Ns: 3.25, iqrNs: 1.5, minNs: 1, maxNs: 4 });
  assert.throws(() => measureMlKem("ML-KEM-512", { iterations: 0 }), RangeError);
});

test("FIPS 203 sizes: ek 384k+32, dk 768k+96, c 32(du·k+dv)", () => {
  assert.deepEqual(
    SETS.map((s) => {
      const p = PARAMETER_SETS[s];
      return [p.encapsulationKeyBytes, p.decapsulationKeyBytes, p.ciphertextBytes];
    }),
    [[800, 1632, 768], [1184, 2400, 1088], [1568, 3168, 1568]],
  );
});
