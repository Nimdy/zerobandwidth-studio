# 12 — Maintenance boundaries (P17-T08)

What routine maintenance of the Riemann Lab may and may not do. Routine maintenance includes dependency updates,
provider re-pins, refactors, schema revisions, storage cleanup and documentation. Its acceptance clause: **routine
maintenance cannot silently change codec identities, invalidate old decryptability, promote a research cipher or start
an unattended campaign.** Each rule below names the check that enforces it. A rule without a check is labelled as
policy.

## 1. Format compatibility

- **A format identity is never edited in place.** These are frozen:
  - The v1 production allowlist: `raw/v1` and `zstd/v1`, levels 1, 3 and 9, manifest codec strings `raw` and `zstd`.
  - The `.zre` v1.0 container (doc 05).
  - The adaptive-pcm/v1 profile: the `ZRRTv1` prefix plus an inner v1.0 container (doc 11).

  A change in behaviour is a new versioned identity with its own contract, golden vectors and independent decoder.
  Readers for every older identity stay in the tree.
  *Check:* `tests/spark/riemann-maintenance-boundaries.test.mjs` pins the allowlist, the profile list and the SHA-256 of every
  committed v1 container fixture and adaptive-pcm/v1 golden vector (`tests/fixtures/riemann/maintenance-digests.json`).
  Never edit an entry of that file; a new identity adds new files.
- **Two independent readers must agree.** The TypeScript decoder and the Python reference
  (`scripts/riemann/reference/zre_reference.py`) are fuzzed against each other for both v1.0 and adaptive-pcm/v1. They
  must give the same accept/refuse verdict, refusal class and restored digest (`tests/riemann-fuzz-container.test.mjs`).
  Changing one reader without the other fails that test.
- **Unknown formats refuse precisely.** A newer container version, profile id or codec is refused with a typed reason
  naming what is supported. It is never decoded "best effort". Old records render from their recorded values, never
  from current defaults (P15-T04).

## 2. Dependency and provider updates

- Every acquired artifact is pinned by exact version and SHA-256 in `scripts/riemann/dependency-lock.json`, unpacked
  into `~/.local/share/zerobandwidth/riemann-providers/<name>/<version>/`. Its upstream signature or transparency proof
  is verified at acquisition, where the project publishes one (age: sigsum). The executable's SHA-256 is re-verified at
  every admission and spawn; drift gives `PROVIDER_DRIFT` and creates nothing (`tests/spark/riemann-crypto-qualification.test.mjs`).
- **A provider update is a new pin, not an overwrite.** Install the new version beside the old one, update the lock in
  a reviewed commit and run the frozen-ciphertext test below against the new pin before it serves.
- The optional native sample kernel (`native:zbr_samples/abi1`) is an implementation of the reference pipeline, not a
  format. It must stay byte-identical to the TypeScript reference (`tests/riemann-native.test.mjs` plus its load-time
  self-test). A changed ABI is a new kernel id, and the kernel is never enabled by default.

## 3. Old decryptability and key recovery

- **Yesterday's exports must still open.** `tests/fixtures/riemann/age-x25519-v1-frozen/zeros-4096-zstd.zre.age` was
  made once on 2026-12-01 with the pinned age v1.3.2, to the public known-answer identity (bytes `0x01..0x20`, not a
  real key). The test decrypts it through the product's own `ageDecrypt` and requires the exact committed inner
  container and its original. An age update, re-pin or envelope change that loses this fails the suite. Never
  regenerate that file. Its post-quantum counterpart,
  `tests/fixtures/riemann/age-mlkem768x25519-v1-frozen/zeros-4096-zstd.zre.age` (made 2026-12-03 with the same pinned
  age to the hybrid identity of the same public seed `0x01..0x20`; `fixture.json` records the recipient and digests,
  and no secret-key text), must restore byte-exactly through `decryptAndRestore`
  (`tests/spark/riemann-age-pq-profile.test.mjs`). Never regenerate it either.
- Recipient retirement only stops new selection. The key association that explains old exports is kept (doc 04 §6).
  Deleting a private identity is a separate, explicit operator act. No cleanup does it, and it may make old ciphertext
  unreadable; that is stated where the deletion is offered.
- The owner's registered recovery recipient is part of every encrypted export. Recovering an export needs that
  identity, which is kept outside the repository; the lab stores only nonsecret registry ids.

## 4. Research stays research

- **No research transform, export profile or new id is a production codec.** The run validator refuses them with
  `CODEC_UNSUPPORTED`, and the boundary test offers every registered research transform id to it. An export profile is
  a separate explicit choice that needs an operator admission (`POST /api/riemann/decisions`, operator-only); a
  decision can be retired and never widens the v1 allowlist.
- **The encrypted-export profiles are `age-x25519/v1` and, since 2026-12-02, `age-mlkem768x25519/v1`** (upstream
  age's own hybrid post-quantum mode with the same pinned binary, added as a separately versioned profile by an
  explicit lead-assigned change; doc 04 §3a). `age-x25519/v1` and its records are unchanged. A research cipher id,
  any other age profile or a passphrase profile is refused with `envelope_profile_unsupported` (boundary test). Riemann-inspired ciphers stay
  research artifacts (doc 04 §6): they never encrypt the only copy of anything and never appear in the export selector.
- A research hypothesis record is never edited. A change is a new hypothesis or version
  (`lib/riemann/research/hypotheses.ts`). A held-out corpus that has been measured becomes development data and is
  never re-used as unseen.

## 5. No unattended work

- **No scheduler.** No Riemann source may contain a calendar timer, cron entry, transient systemd timer or `.timer`
  unit. The only server-side intervals allowed are the two run-scoped ones in `execution-server.ts` (heartbeat and child
  poll), both cleared when the run settles. The server's start-up hooks import no Riemann code. *Check:* the boundary
  test scans `lib/riemann`, `scripts/riemann`, `app/api/riemann` and `components/rnd/riemann`.
- Campaigns (benchmarks, fuzzing, Lean verification, held-out trials) are started by a person, one bounded run at a
  time, through the shared worker or `spark-heavy.sh`. Anything that runs longer than one session is recorded in the
  ledger with its stop condition.
- Storage cleanup removes only what it can name and reports every path it removed. It never deletes originals,
  accepted media, model weights, protected Forensics evidence or unmarked directories on age alone. *Policy:* the
  storage lifecycle tools on the Spark (`_housekeeping`), and the Riemann retained-partials action (P15-T06).
- Rolling back to an older build keeps the current database only when a compatibility record says the older code reads
  it (`scripts/spark/rollback-compatibility.json`). A verified recovery snapshot is taken first, and an older database
  is never restored automatically (`tests/spark-activator.test.mjs`).

## 6. Regression corpus retention

- The committed fixtures (`tests/fixtures/riemann/`) are the permanent regression corpus: they are small, synthetic or
  public, and they live in Git.
- Measured corpora (private PCM, Studio media copies, decoded radio tracks) are not committed. They are named by
  SHA-256 in the evidence manifests under `qualification/riemann-20261201/evidence/`, which the Spark's retention tool
  holds while a document cites them. The bytes are re-derivable from their recorded source and command, or are
  explicitly not retained; the evidence says which.

## 7. Future research proposals

A new research question is a focused follow-on experiment, not a feature plan. It gets:
- a frozen hypothesis record;
- a pre-registration committed before any held-out read;
- a fresh held-out set;
- one bounded run;
- a disposition that keeps "execution completed" separate from "hypothesis supported".

A tighter theoretical bound is recorded as a bound, never as a measured speedup. Promotion of any result into the
product goes through §1 (new identity) and §4 (operator admission), never through routine maintenance.
