# ML-KEM (FIPS 203) reference vectors

A trimmed subset of NIST's Automated Cryptographic Validation Protocol (ACVP) vectors for ML-KEM, used by
`tests/riemann-pqc-mlkem.test.mjs` to prove the research implementation `lib/riemann/research/pqc/mlkem.ts` byte for
byte before any H-CRYPTO-2 benchmark figure is trusted. That implementation is research only (not constant-time) and is
never used for production encryption; production post-quantum protection uses upstream age.

## Source

- Repository: <https://github.com/usnistgov/ACVP-Server>, revision `c719d09ba78c58c8a2083f0967c23fafb2e088bc`
  (the default branch head on 2026-12-02), fetched read-only from `raw.githubusercontent.com` on 2026-12-02.

| Committed file | Upstream file | Upstream SHA-256 | Upstream Git blob |
| --- | --- | --- | --- |
| `acvp-ml-kem-keygen-fips203.json` | `gen-val/json-files/ML-KEM-keyGen-FIPS203/internalProjection.json` | `1708c2d54d17a53577cd56694c002ef7a6687baaf05d567a077fee770a56d713` | `e44d0d0d661b45e4feff80cea83dbd55ddc926b1` |
| `acvp-ml-kem-encapdecap-fips203.json` | `gen-val/json-files/ML-KEM-encapDecap-FIPS203/internalProjection.json` | `42d4cf0816c9998fd43259ffd28773944be096a94dff2140346fa3f6de75f055` | `95d3aef93c4e183152e93992610190d00e05efdf` |

The matching `expectedResults.json` files (SHA-256 `f88e02c023e01202529f4701fcfd81426ba6a074c0d2a64df044fbadf01e170f`
for keyGen, `47709884b4d8b462f5fa7de8b5f88a06b9a774e223c55f32c004351c65fcf122` for encapDecap) carry the same answers;
`internalProjection.json` holds inputs and answers together, so only it is used. Each committed file repeats its
source record under `source`.

## What was kept

Whole tests were dropped; every kept test object is byte-for-byte the upstream JSON value (`tcId` identifies it
upstream). Each group records `sourceTestCount`. Selection, in `tcId` order:

| Function | Per parameter set (512, 768, 1024) | Kept |
| --- | --- | --- |
| keyGen (AFT) | first 4 of 25 | 12 |
| encapsulation (AFT) | first 4 of 25 | 12 |
| decapsulation (VAL) | first 3 valid + first 3 "modified ciphertext" (implicit rejection, expected K̄) of 10 | 18 |
| encapsulationKeyCheck (VAL, §7.2 modulus check) | first 2 passing + first 2 failing of 10 | 12 |
| decapsulationKeyCheck (VAL, §7.3 hash check) | first 2 passing + first 2 failing of 10 | 12 |

66 tests, about 560 KB.

## Licence

The ACVP-Server README's licence section (copied verbatim in
[third-party-licenses/NIST-ACVP-Server-notice.txt](../../../../third-party-licenses/NIST-ACVP-Server-notice.txt))
applies: NIST-developed software and data, provided as a public service, and "not subject to copyright protection
within the United States" (a US-government work, 17 U.S.C. §105). It asks that modified works say what changed and
when, and acknowledge NIST as the source: the National Institute of Standards and Technology produced these vectors;
this folder changed them only by dropping whole tests and adding the `about`, `source`, `selection` and
`sourceTestCount` fields (2026-12-02). Outside the United States NIST may hold copyright; the notice grants use,
copying, modification and distribution.
