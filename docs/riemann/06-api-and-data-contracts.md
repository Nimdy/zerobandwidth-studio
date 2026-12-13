# Riemann API, persistence and CLI contracts

**Originally a specification** (planning baseline `946e28e19a337c72ad18ef999e9b00445bbcec8e`). Since 2026-12-01 most of it is implemented. **What is live is what [docs/API.md](../API.md) lists**: that reference is generated from the route source (`node scripts/generate-api-reference.mjs write`) and `tests/api-reference-current.test.mjs` fails when it drifts; this chapter does not override it. §3a summarizes the live routes against the table below; a route the generated reference does not list is not live.

## 3a. Live state (2026-12-01, P15-T07)

- **Not implemented** from the §3 table: `POST /api/riemann/runs/[id]/retry` (a retry is a new run admission with a new key), and the `public` receipt projection (`?projection=local` only). The decisions route implements `admit_profile` / `retire_profile` only (§5).
- **Differs from the §3 table (checked against the route source 2026-12-02):** `POST /api/riemann/uploads` returns `{upload: {uploadId, expiresAt, state, purpose, declaredBytes, label}}` with no upload URL; the bytes go to `PUT /api/riemann/uploads/[id]/bytes`. `GET /api/riemann/runs` filters by `operation` and `state` only (no dataset filter). `GET /api/riemann/provenance` pages one `kind` (`sources|theorems|hypotheses|reference`), with no source or algorithm filter. Page sizes: list routes (`runs`, `provenance`, `artifacts`, `results`, `experiments`, `datasets` and the like) take `limit` 1 to 100 and refuse more with 422 `SPEC_INVALID`; a run's `events` and `trials` take 1 to 200 (default 200) and refuse more (until 2026-12-02, `runs`, `provenance`, `events` and `trials` accepted up to 999 and capped it silently). An Idempotency-Key is required on uploads, runs, fixtures, recipients and computations, and optional (replays when sent) on datasets, dataset revisions, experiments and recipient retirement.
- **Live beyond the §3 table:** `GET /api/riemann/artifacts` and `/artifacts/[id]/preview`; `GET /api/riemann/runs/[id]/report` and `/trials`; `GET /api/riemann/results`, `/lineage`, `/profiles`, `/identities`; `POST /api/riemann/fixtures` and `GET /fixtures/generators`; `POST /api/riemann/computations` and the Atlas reads `GET /api/riemann/atlas/computed`, `/atlas/layers/[runId]`.
- **History and compatibility (P15-T04).** `GET /api/riemann/capabilities` carries `formats` (`containerVersions`, `profiles`, `receiptSchemas`, `runSpecSchemas`, `reportSchemas`; owner `lib/riemann/compat.ts`). Anything else is refused `422 FORMAT_UNSUPPORTED` whose `details` name `reason`, `subject`, `found` and `supported`: a container of another version at verify/restore admission (`reason: "version"`, e.g. found `2.0`, supported `1.0`); an uploaded profile file naming an unknown profile (`profile_unknown`) or a known one with no export record here (`profile_unrecorded`: a profile file carries no digest of its restored bytes); a stored report of another schema version (`report_schema_unsupported`, `report_lane_unsupported`; before this it was 409 `report_unverifiable`); and, at the worker, a queued run whose frozen spec schema or profile this version does not know (settled `refused`, nothing read or launched). Stored records are never rewritten: `GET /api/riemann/receipts/[id]` serves the sealed receipt as stored and adds `schemaSupport {schema, supported, supportedSchemas}`; a run view whose receipt schema is unknown carries `receiptUnsupported` instead of reading its evidence as v1.
- **Custom research (2026-12-01).** `POST /api/riemann/experiments` also takes `{apiVersion, custom, preview?}`: an operator's own `U-` hypothesis frozen inside the revision's configuration (schema `riemann-custom-experiment-config/v1`), over registered compression arms and the operator's own dataset revision, or a registered arithmetic operator with bounded parameters and an optional one-parameter sweep (one revision per point), with criteria from recorded metrics. `preview: true` answers 200 with the exact configuration(s) and SHA-256 and writes nothing. Stored in the existing experiment tables (no schema change); runs, cancel, reports and trials use the existing routes. `GET /api/riemann/results` adds `userDefined` and `userCriterion` (`qualified: false`); a custom run never has a `hypothesisResult`, is never H-* or profile-admission evidence, and a custom operator revision never reads a frozen protocol's held-out data. Inventory and design: `research/custom-research-inventory-2026-12-01.md` (a private research record).
- **Storage and recovery (P15-T06).** `GET /api/riemann/storage` → `{storage}` (`riemann-storage-report/v1`): recorded artifacts by kind and owner, content-addressed objects on disk and how many have no record, upload staging, attempt directories, and every SETTLED run's retained partial output (`output.zre`, `restored.bin`) and staging names, as root-relative paths with sizes. Reads only. `POST /api/riemann/runs/[id]/cleanup` with JSON `{apiVersion}` and no other field is the one explicit removal: it touches only that run's own attempt directory and only those names, keeps (and reports with a reason) a symlink, a second link to another object or a file that changes while read, and answers `{cleanup: {removed: [{path, kind, byteLength, sha256}], kept, removedBytes, record}}`. A run that is not settled, or whose ledger job is still active, is `409 RUN_ACTIVE` and nothing is removed. Each removal is an append-only `riemann_attempt_cleanups` row (schema revision 2026120106) plus a `cleanup.removed` run event; the receipt route lists it under `cleanups`; the sealed receipt is unchanged. Artifacts, inputs, unrecorded objects and upload staging are reported, never removed. Nothing runs on a timer or at start. The route is the app's own scratch, not an admission decision, so the Lab's same-origin button may call it (the browser-origin rule still refuses cross-site requests). Receipts of a cancelled or provider-death (`INTERRUPTED`, `TIMEOUT`) run now record `reason.details.partialOutput` like every other child failure (`retained`, `removed` or `none`; older receipts are not rewritten).
- **Envelope profiles (2026-12-02).** `envelope.profileId` on a pack is `age-x25519/v1` or `age-mlkem768x25519/v1` (upstream age's hybrid post-quantum mode, ML-KEM-768 + X25519; [04 §3a](04-security-and-encryption.md#3a-the-post-quantum-hybrid-profile-age-mlkem768x25519v1-2026-12-02)); any other id is `422 SPEC_INVALID` `envelope_profile_unsupported`. Under the hybrid profile every selected recipient and the recovery identity must be hybrid (`age1pq1…`), and under the classical one none may be: otherwise `422 RECIPIENT_INVALID` with `details.reason` `classical_recipient_in_post_quantum_profile`, `post_quantum_recipient_in_classical_profile`, `classical_recovery_identity_in_post_quantum_profile` or `post_quantum_recovery_identity_in_classical_profile`, and nothing is created. `GET /api/riemann/capabilities` keeps `envelope.{profileId, available, reason, code, …}` for the classical profile and adds `envelope.profiles: [{profileId, available, reason, code}, {profileId: "age-mlkem768x25519/v1", available, reason, code, versionReported}]`; the hybrid one is available only when the verified age reports v1.3.2 or later and `age-keygen -pq` works. `POST /api/riemann/recipients` accepts a hybrid `age1pq1…` recipient (exactly 1,216 bytes, 1,959 characters) into `riemann_pq_recipients` (schema revision 2026120201), in the same view and UUID space as `riemann_recipients` (owner-approved additive migration, 2026-12-03; rollback record `deploy-b87f04a-under-2026120201`). Only public recipient strings are stored: a secret-key-shaped recipient is `RECIPIENT_INVALID`, a label containing secret-key text is `422 SPEC_INVALID` `label_secret_key` (both kinds), and the table's CHECK admits nothing but a 1,959-character `age1pq1` string. `GET /api/riemann/identities` items gain `kind: "mlkem768x25519"` on a hybrid identity only. The frozen spec records the requested profile and, for a hybrid pack, the hybrid launch-policy ToolPin; the receipt's `envelope.profileId` for a published export or a `.zre.age` restore is the profile DERIVED from the ciphertext's header stanzas (`null` when a restore's header derives none), and the run view adds `envelopeProfileId` from it for a completed export or restore. Existing classical specs, receipts and identity records are unchanged.

## 1. Scope, identities and limits

The initial inner `.zre` format represents **one opaque file**. Production codec IDs are `raw/v1` and `zstd/v1`; the latter may emit the format's defined raw fallback. Encryption wraps the completed inner representation as `.zre.age` using the approved upstream age profile. An existing finalized forensic tar is one opaque input. A multi-file UI selection submits separate file jobs or selects an already finalized archive created by its existing owner; this API does not invent a directory archiver or extract the members of a forensic tar.

Resource record IDs—run, job, attempt, artifact, dataset, revision and recipient—use canonical UUID v4, matching existing worker admission. Registered codec/profile/provider/schema identifiers are closed versioned strings such as `zstd/v1`, not UUIDs. SHA-256 values are lowercase 64-character hex. API and receipt JSON byte counts are canonical unsigned decimal strings, parsed with checked integer arithmetic; no scientific notation, signs, leading zeroes except `0`, floats, or values beyond SQLite's signed 64-bit range. This is distinct from the portable v1 JCS manifest: its `original.byte_length` is an exact JSON integer bounded by 1 TiB, as required by [the format](05-container-format-v1.md). The serializer performs a checked conversion and never copies an API object directly into that manifest. Timestamps use UTC RFC 3339. Durations are nonnegative integer nanoseconds in decimal strings, with timing scope recorded. Missing measurements are `null`, never zero.

Initial format/operation policy:

| Limit | Initial contract |
| --- | --- |
| Raw chunk | Default 4 MiB; maximum 16 MiB |
| Encoded chunk | Preliminary parser ceiling 32 MiB; v1 codec rules further require stored bytes no greater than raw bytes, hence at most 16 MiB |
| Container manifest | Maximum 1 MiB of UTF-8 bytes |
| Ordinary worker RSS budget | 512 MiB, enforced on the full owned process tree |
| Original/expanded payload | Default maximum 4 GiB per object; optional larger named profile requires separate budget/admission |
| JSON mutation body | Maximum 64 KiB; larger dataset manifests use their explicitly bounded endpoint |
| Dataset manifest | Maximum 1 MiB and 1,024 entries initially |
| List page | Default 25; maximum 100 |
| Event page | Maximum 200 events and 256 KiB; large diagnostics use a separate bounded artifact |
| Recipient count | 1–32 recipients of one profile's kind: native X25519 (`age-x25519/v1`) or hybrid `age1pq1…` (`age-mlkem768x25519/v1`) |

The 4 GiB limit applies to original/expanded payload, not the containing object's overhead. The normative inner bound is `288 + M + 96*K + N`, where M is the bounded manifest size, K is the validated chunk count and N is the admitted original length. There is no v1 index. Derive the additional encrypted transport allowance from the pinned age profile and its bounded header/framing, expose the checked function through capabilities, and cap unauthenticated uploads before parsing. This prevents a valid maximum-size raw export from becoming impossible to restore because its framing exceeds 4 GiB. Neither the client nor an untrusted header may raise any limit. A request can choose a named qualified profile or lower its budget. Unknown profiles refuse. Scratch reservation includes simultaneous source, compressed plaintext, ciphertext and restore quarantine where the chosen operation actually needs them.

## 2. TypeScript domain contracts

Keep validators and canonicalization in a pure module with equivalent Python/CLI fixtures. Reject duplicate JSON keys, unknown required features, nonfinite numbers and unexpected mutation fields. Hash the validated canonical structure, not arbitrary incoming JSON text.

```ts
type Uuid = string;       // Runtime: canonical UUID v4.
type Sha256 = string;     // Runtime: /^[0-9a-f]{64}$/.
type Count = string;      // Runtime: canonical decimal, checked bounds.
type EvidenceState = "not_applicable" | "not_run" | "passed" | "failed" | "unavailable";
type RunState = "requested" | "queued" | "claimed" | "running" | "finalizing"
  | "completed" | "refused" | "failed" | "cancelled";
type Stage = "preflight" | "compressing" | "encrypting" | "decrypting"
  | "decoding" | "verifying" | "benchmarking" | "publishing";

interface ArtifactRef {
  artifactId: Uuid;
  sha256: Sha256;
  byteLength: Count;
  kind: "opaque-source" | "forensic-export" | "zre" | "zre-age"
    | "restored-file" | "benchmark-report" | "proof-report";
  owner: "riemann" | "studio" | "forensics";
}
interface CodecSpec {
  codecId: "raw/v1" | "zstd/v1";
  level: 1 | 3 | 9 | null; // null only for raw/v1; initial default Zstd level 3.
  chunkRawBytes: Count;
  transformId: "identity/v1"; // Maps to manifest transform="none"; no v1 extensions.
}
interface BudgetSpec {
  profileId: string;
  maxExpandedBytes: Count;
  maxRssBytes: Count;
  maxScratchBytes: Count;
  maxElapsedSeconds: number;
  threads: number;
}
interface ToolPin {
  providerId: string;
  version: string;
  sourceRevision: string;
  executableSha256: Sha256;
  environmentSha256: Sha256;
}
interface FrozenRunSpec {
  schema: "riemann-run-spec/v1";
  operation: "pack" | "verify" | "restore" | "benchmark" | "proof-check";
  input: ArtifactRef | null; // null only for a registered synthetic experiment.
  datasetRevisionId: Uuid | null;
  experimentRevisionId: Uuid | null;
  codec: CodecSpec | null;
  envelope: { profileId: "age-x25519/v1" | "age-mlkem768x25519/v1"; recipientIds: Uuid[] } | null;
  decryptionIdentityId: Uuid | null; // Nonsecret ID; also required for v1 encrypted-pack self-recovery.
  budget: BudgetSpec;
  providers: ToolPin[];            // Server resolves and freezes these.
  executionClass: "cpu" | "cuda";
  implementationCommit: string;
  implementationTreeSha: string; // Git tree object ID from the actual source checkout.
  sourceManifestSha256: Sha256; // Hash of the recorded source manifest, a different identity.
}
interface RunView {
  schema: "riemann-run-view/v1";
  runId: Uuid; jobId: Uuid; attemptId: Uuid;
  specSha256: Sha256;
  state: RunState;
  stage: Stage | null;
  stopRequested: boolean;
  revision: number;
  processedBytes: Count;
  totalBytes: Count | null;
  output: ArtifactRef | null;
  receiptId: Uuid | null;
  reason: RiemannError | null;
  createdAt: string; updatedAt: string;
}
interface RiemannError {
  code: string;
  message: string;      // Safe, concrete explanation; no raw child stderr.
  retryable: boolean;
  retryAfterMs: number | null;
  stage: Stage | null;
  details: Record<string, string | number | boolean | null>;
}
```

The client sends a request subset: operation, registered input ID, expected input digest, approved codec/profile IDs, public recipient IDs, lower budget overrides and optional opaque identity handle. It cannot supply `providers`, implementation identities, resource class, successful evidence states or a precomputed authoritative specification hash. Server resolution creates the frozen spec and computes its digest before admission.

The API IDs `raw/v1` and `zstd/v1` map only to manifest codec strings `raw` and `zstd`. `identity/v1` maps to `encoding.transform="none"`, and v1 always writes `encoding.dictionary="none"` and `encoding.preservation_scope="whole_file"`. Experimental codec/transform parameters belong to a registered research experiment revision, never to the production v1 pack request.

The initial encrypted `pack` profile is self-recoverable. Its recipient set must include the configured owner recovery recipient, and `decryptionIdentityId` must resolve to that identity with fresh scoped authorization. The worker must complete local envelope decryption and inner byte-exact verification before publishing the encrypted export. No request flag can skip that check or substitute encryption-process success for it. External-recipient-only exports require a later explicit profile; ordinary unencrypted packing does not require an identity. Recipient identities are immutable, recipient IDs must be unique, and canonical ordering makes repeated equivalent selections produce the same normalized spec. Every recipient and the recovery identity must be of the profile's one kind (§3a "Envelope profiles").

The ephemeral identity authorization handle is validated by a narrowly scoped host-side resolver for this feature, bound to the operation/input and limited in lifetime. Do not assume Studio already has a general secret broker or authenticated user principal; implementing this resolver does not change its local single-operator trust model. It is not persisted in the run payload or tracing. Only a nonsecret registry reference may enter the spec. Recovery after loss/expiry of the ephemeral authorization requires a fresh handle or an explicit KEY_UNAVAILABLE result; the registry ID alone does not renew authority. Registering private identities occurs through the protected local setup mechanism, never by posting keys, passwords or absolute paths to this API. Recovery requiring an unavailable identity becomes explicitly refused/blocked; it never substitutes another identity.

## 3. HTTP route contracts

Every JSON response has `apiVersion: "riemann-api/v1"` and `requestId`. Every JSON mutation body includes `apiVersion`; route tables omit this common field for readability. Raw-byte upload version is fixed by its server-issued upload record. JSON mutations require an `Idempotency-Key` except cancellation, which is inherently idempotent. The raw PUT uses the upload ID and its single-writer/complete-object rules as its idempotency scope. Keys are 16–128 printable ASCII characters and must not contain secrets. JSON responses use `Cache-Control: no-store`. Error responses use `{apiVersion, requestId, error}`. All routes retain the existing Host/origin policy; raw upload routes join `UNPROXIED_BODY_ROUTES` and invoke the refusal helper **before** reading any body.

| Method and route | Request | Success result and rules |
| --- | --- | --- |
| `GET /api/riemann/capabilities` | None | 200: installed provider pins, allowed operation/profile/codec IDs, format versions, precise budgets, executing host and qualification/refusal states; no download; the only process launch is the first post-quantum probe on a host (the pinned `age --version` and a throwaway `age-keygen -pq` in a private temporary directory, remembered afterwards) |
| `POST /api/riemann/uploads` | JSON `{declaredBytes, expectedSha256?, purpose}` | 201: opaque upload ID, bounded upload URL and expiry; purpose is a closed input/archive enum |
| `PUT /api/riemann/uploads/[id]/bytes` | `application/octet-stream`; declared byte length | 201 only after complete size/hash checks and immutable artifact publication; disconnect leaves incomplete upload, not an artifact |
| `GET /api/riemann/uploads/[id]` | None | 200: receiving/complete/failed/expired state and artifact only when complete |
| `POST /api/riemann/inputs/resolve` | Existing owner, artifact/export ID and expected digest | 200: Riemann `ArtifactRef`; resolve through the existing owner, never a caller path; forensic source must be finalized (a reference, not copied); a Studio source (`owner: "studio"`, `source: "studio:<kind>:<ids>"`, P11) is copied byte-exact with provenance naming the Studio source and its SHA-256, the original untouched |
| `GET /api/riemann/inputs/studio` | none, `projectId`, or `source` | 200: read-only Studio picker (projects; a project's supported artifacts; one artifact described and hashed now) and the excluded kinds with reasons |
| `POST /api/riemann/runs` | Operation request subset described above | 202: `RunView`, `Location` and exact frozen spec digest; duplicate admission returns original IDs |
| `GET /api/riemann/runs` | Cursor, limit, optional operation/state/dataset filter | 200: stable ordered items and nullable next cursor |
| `GET /api/riemann/runs/[id]` | Optional known revision | 200: current `RunView`; include spec/receipt links, not huge logs |
| `GET /api/riemann/runs/[id]/events` | `after` sequence and limit | 200: ordered events, next sequence and terminal flag; bounded polling is sufficient for v1 |
| `POST /api/riemann/runs/[id]/cancel` | JSON `{reason?}` with bounded text | 202 while active: stop-requested state; 200 if already terminal; preserve the original terminal outcome |
| `POST /api/riemann/runs/[id]/retry` | New idempotency key; fresh identity handle when required | 202 only from refused/failed/cancelled: new run/job/attempt linked by `retryOfRunId`; immutable original spec reused after fresh provider/input checks, or explicit conflict; active runs return 409 |
| `GET /api/riemann/receipts/[id]` | `projection=local|public`, default local | 200: immutable receipt or explicit public projection with its own digest |
| `GET /api/riemann/artifacts/[id]` | Optional single byte range | 200/206 immutable published bytes; 416 invalid range; no partial/staging object may be downloaded |
| `POST /api/riemann/datasets` | JSON label and purpose | 201: dataset identity; creates no payload copy |
| `POST /api/riemann/datasets/[id]/revisions` | Bounded manifest of registered input IDs, expected digests, split and metadata | 201: immutable revision ID and manifest hash; requires expected parent revision when extending |
| `GET /api/riemann/datasets/[id]/revisions` | Cursor/limit | 200: immutable revision summaries |
| `POST /api/riemann/experiments` | Frozen hypothesis, dataset revision, arms, trial order/seed policy, metrics and budget | 201: experiment revision and config hash; cannot tune or qualify implicitly |
| `POST /api/riemann/experiments/[id]/runs` | Registered experiment revision and idempotency key | 202: benchmark run through the same shared worker, plus experiment-run identity |
| `POST /api/riemann/decisions` | Subject ID/hash, decision enum, rationale, evidence IDs and expected current decision | 201: append-only operator decision; reject stale or mismatched evidence |
| `GET /api/riemann/provenance` | Cursor, source/algorithm filter | 200: source/lemma/algorithm evidence records; external and local verification remain separate |
| `GET/POST /api/riemann/recipients` | POST: label plus a native (`age1…`) or hybrid post-quantum (`age1pq1…`) public recipient | 200 list / 201 record; upstream parser validates; no private-identity endpoint |
| `POST /api/riemann/recipients/[id]/retire` | Expected version | 200: unavailable for new encryption, still identified in historical receipts |

Upload creation reserves bounded capacity; only one body writer can own an upload. After a lost success response, clients call the status route before resending. A repeated PUT must not append bytes or replace a completed object. Upload expiry cleanup touches only module-owned unadopted staging objects. Artifact storage identity is distinct from the upload ID.

No browser/API field accepts filesystem roots, destination paths, executable paths, shell strings, arbitrary URLs, source code, pickle-like objects, secret key bytes or custom codec expressions. Restore produces a new owned artifact. Importing it into a Studio project remains an explicit existing-owner operation.

### Errors and concurrency

| HTTP | Stable codes | Required interpretation |
| --- | --- | --- |
| 400 | `INVALID_JSON`, `INVALID_ID`, `UNKNOWN_FIELD` | Request cannot be parsed/recognized |
| 403 | `ORIGIN_REFUSED`, `HOST_REFUSED` | Existing request policy refused; not an authentication claim |
| 404 | `NOT_FOUND` | Resource unavailable; never expose a host path |
| 409 | `IDEMPOTENCY_CONFLICT`, `SOURCE_CHANGED`, `STALE_REVISION`, `RUN_ACTIVE`, `PROVIDER_DRIFT`, `IDENTITY_HANDLE_EXPIRED` | Caller must resolve the named conflict; no silent fallback |
| 413 | `BODY_LIMIT`, `PAYLOAD_LIMIT`, `CHUNK_LIMIT`, `MANIFEST_LIMIT` | Declared or observed size exceeds bound |
| 415 | `CONTENT_TYPE_UNSUPPORTED` | Route cannot consume this representation |
| 422 | `SPEC_INVALID`, `CODEC_UNSUPPORTED`, `FORMAT_UNSUPPORTED`, `RECIPIENT_INVALID`, `KEY_UNAVAILABLE` | Syntactically valid but unusable selection/input |
| 429 | `QUEUE_CAPACITY`, `UPLOAD_CAPACITY` | Retryable capacity issue with bounded retry guidance |
| 503 | `PROVIDER_UNAVAILABLE`, `HOST_UNQUALIFIED`, `RESOURCE_UNAVAILABLE` | Capability absent/refused; no work started |

Once admitted, execution failures are recorded in the run/receipt rather than changing a later GET into HTTP 500. Include `AUTHENTICATION_FAILED`, `INTEGRITY_FAILED`, `DECODE_LIMIT`, `TIMEOUT`, `DISK_FULL`, `CANCELLED`, `INTERRUPTED`, `WORKER_LOST`, `PROCESS_UNRESOLVED` and `OUTPUT_ADOPTION_FAILED` as execution reason codes. Authentication failures share safe wording; detailed upstream parser output stays in redacted restricted diagnostics.

Idempotency scope is installation plus logical route/operation and subject ID plus caller key. Hash the normalized request including immutable input/provider selection and resolved public identity ID, excluding ephemeral handles. Same key and request returns the existing result; different content returns 409. Reading that existing admission never relaunches execution or renews expired key authority. Keep admission idempotency records with the run, not on a short timer that allows delayed retries to execute twice. Use SQLite uniqueness and a single transaction, never an in-memory precheck. A new-key request for an already active identical spec returns `RUN_ACTIVE`; an intentional later rerun receives a new run and receipt.

Pagination uses keyset order `(created_at DESC, id DESC)` with an opaque cursor bound to filter/version. Preserve an `asOf` boundary so newer insertions do not duplicate earlier pages. Event pagination uses monotonic per-run sequence. Reject malformed/foreign-filter cursors rather than silently restarting the list.

## 4. Persistence owned by existing SQLite migrations

Use the existing `cockpitDb`/migration owner and its schema revision mechanism. Do not open a competing database or migrate from an HTTP handler. The shared `cockpit_jobs` row remains the execution/lease authority. Initial Riemann tasks use `job_class='gpu'` for compatibility with the existing serialized unified-memory lane; the frozen `executionClass` describes actual CPU/CUDA work. Add the kind to all claim, recovery and busy predicates identified in the integration review.

| Recommended table | Key data and constraints |
| --- | --- |
| `riemann_uploads` | Upload ID, state, expected/observed bytes/hash, expiry, private staging locator, writer ownership; completed reference cannot change |
| `riemann_artifacts` | Artifact ID, content digest, byte length, kind, private locator, creation time; insert only after durable verified publication; immutable identity |
| `riemann_datasets` | Dataset ID, label, purpose, created time; label edits use revision comparison |
| `riemann_dataset_revisions` | Revision ID, dataset FK, parent FK, schema, canonical manifest, digest; unique `(dataset_id, manifest_sha256)`; immutable |
| `riemann_specs` | Spec ID, schema, canonical JSON, digest; unique digest; immutable |
| `riemann_runs` | Run ID, spec FK, job FK unique, state/stage, row revision, stop request, retry-of FK, timestamps; terminal result cannot be rewritten |
| `riemann_attempts` | Attempt ID, unique run FK, attempt number fixed to 1 by a v1 constraint, durable launch identity, observed process state, outcome; recovery observes that same attempt and never replays ciphertext state; a retry uses a new linked run |
| `riemann_admissions` | Scope, idempotency key, normalized request digest, run FK; unique `(scope, idempotency_key)`; append-only |
| `riemann_events` | Run FK, sequence, kind, canonical payload, time; primary key `(run_id, sequence)`; append-only |
| `riemann_receipts` | Receipt ID, run/attempt FKs, schema, canonical JSON, digest; unique attempt and digest; append-only |
| `riemann_experiment_revisions` | Revision ID, logical experiment ID, dataset-revision FK, frozen arms/metrics/splits/budgets, config digest; immutable |
| `riemann_experiment_runs` | Experiment-revision FK, run FK, qualification/development purpose and declared evaluation scope; unique run FK |
| `riemann_trials` | Trial ID, experiment-run FK, arm ID, file ID, repetition, outcome, metrics/receipt; unique trial identity; append-only |
| `riemann_decisions` | Decision ID, subject ID/digest, decision enum, rationale, evidence digests, prior decision FK, operator label, timestamp; append-only |
| `riemann_recipients` | Public ID, canonical recipient/fingerprint, label, retired time, revision; no private key column |
| `riemann_pq_recipients` | The same columns and triggers for hybrid post-quantum `age1pq1…` recipients (1,959 characters); schema revision 2026120201, additive |

Add `idx_riemann_runs_created`, `idx_riemann_runs_state_created`, `idx_riemann_events_run_sequence`, `idx_riemann_trials_experiment_arm` and partial unique `idx_riemann_one_active_spec` on `riemann_runs(spec_id)` for requested/queued/claimed/running/finalizing states. The latter is scoped to this feature, not all shared ledger jobs. Same-key admission resolves before that competing-active-spec check. Use foreign keys and guarded update/insert validators; append-only tables reject UPDATE/DELETE/REPLACE. Schema migration tests cover fresh and upgraded disposable databases and HMR reuse. Never choose a migration revision number without checking current main.

Publish file bytes first into private content-addressed storage, then commit artifact/receipt adoption under the strict current worker fence. A crash between those steps leaves an unadopted object for reconciliation; file existence alone cannot create success. Retention/GC uses reference ownership and grace periods, preserves original inputs and key identities, and never cascades away evidence from a live or historical run.

## 5. Lifecycle, datasets, receipts and decisions

Run progression is `requested → queued → claimed → running → finalizing → completed`, with explicit refused/failed/cancelled terminals. The existing `JobStatus` enum remains unchanged:

| Riemann domain state | Existing ledger status |
| --- | --- |
| requested during durable admission | admitting |
| queued | queued |
| claimed | claimed |
| running or finalizing | running |
| completed | succeeded |
| refused or failed after admission | failed, with the precise domain outcome |
| cancelled after confirmed termination/cleanup | stopped |

An early request refusal before any durable admission returns the typed HTTP error and no fabricated run/job IDs. Events track execution stage separately. Stopping is a display state derived from `stopRequested`, never an extra persisted status. Recovery retains the same run/attempt while observing an already launched child or reconciling its completed output. If that child died with incomplete output, settle the attempt as interrupted/failed; do not launch another execution under its identity. Explicit retry creates a new linked run and fresh attempt, may reuse verified compression checkpoints, and always starts a fresh encryption envelope. Terminal states and receipts are not reopened or edited.

Dataset revisions bind each immutable file to a family/session grouping, split (`train`, `development`, `held_out`), license/source provenance and reconstruction boundary. Changing a split or file creates a new revision. Experiment revisions bind exact candidate/baseline versions, hyperparameters, seeds, repetitions, timing boundaries, selection criteria and budgets before launch. Trial outcomes include failures and cancellations. Holdout access is an event; tuning on it cannot be hidden by editing the old revision.

Receipts bind spec, source, inner container and ciphertext identities separately; include provider pins, host/build identity, resource/timing scope, outcomes, cleanup and lineage. Verification is multidimensional:

```ts
interface VerificationEvidence {
  integrity: EvidenceState;
  envelopeAuthentication: EvidenceState;
  authorSignature: EvidenceState;
  bitExactRoundTrip: EvidenceState;
  externalProof: EvidenceState;
  localProof: EvidenceState;
}
interface Measurements {
  inputBytes: Count | null;
  innerBytes: Count | null;
  ciphertextBytes: Count | null;
  encodeNanoseconds: Count | null;
  decodeNanoseconds: Count | null;
  peakRssBytes: Count | null;
  timingScope: string | null;
}
```

A documentation-only preflight example is `{ "inputBytes": null, "innerBytes": null, "ciphertextBytes": null, "encodeNanoseconds": null, "decodeNanoseconds": null, "peakRssBytes": null, "timingScope": null }`. It records no observation. Sealed receipts require actual identities for every completed operation; an early refusal may legitimately have no output or timing measurement. A hash establishes the declared byte relationship, not author identity or truth of the measurement. A public projection omits plaintext names/hashes and personal recipient labels by default and has its own projection digest linked to the local receipt.

Operator decisions use `retain_research`, `reject_candidate`, `request_qualification`, `admit_profile` and `retire_profile`. Implemented (2026-12-01): `admit_profile` and `retire_profile` for the pinned profile `adaptive-pcm/v1` only (`POST /api/riemann/decisions`, operator-only: a browser-marked request is refused `ORIGIN_REFUSED`/`operator_only`; client `scripts/riemann/profile-decision.mjs`; state `GET /api/riemann/profiles`; records `riemann_profile_decisions` and `riemann_profile_artifacts`, schema 2026120105; format `11-profile-adaptive-pcm-v1.md`). An admission is refused unless its cited run is a completed H-CMP-2 v1 qualification whose report verifies now and whose frozen rule says supported; a pack names the current admission in `profile` and is re-checked at admission (evidence, codec, eligible PCM WAV source within `maxInputBytes`). The other three decisions are not implemented. Store the exact candidate version/data class/evidence scope. `admit_profile` requires independently defined technical prerequisites and explicit operator action; the benchmark runner cannot invoke it automatically. It can select only an already installed, pinned, code-allowlisted profile under its existing format and hardware limits. It cannot install or replace code, register a new decoder/cipher, extend v1 framing, widen resource policy or create/renew identity authorization. Operator labels are audit annotations under Studio's single-operator trust model, not authenticated human signatures. Research cipher records cannot become production providers through this endpoint.

## 6. CLI, versioning and completion checks

Provide `zre capabilities --api`, `zre pack --api`, `zre runs show`, `zre runs cancel` and `zre benchmark --api` as clients of the same contracts. Source upload streams bytes through the upload route; managed commands never mutate `data/` or bypass the worker. `--json` emits the versioned result; progress goes to stderr. Ctrl-C requests cancellation and reports whether terminal settlement was observed.

Offline `zre inspect`, `zre verify`, and `zre restore --output <new-path>` operate without Next, SQLite, network, proof sources or an LLM. Use the same pure framing/codec validators and pinned envelope helper. Inspection/verification never executes embedded code or extracts an inner tar. Restore refuses existing targets by default, writes quarantined new output, and adopts only after all required checks. The offline operator may supply a protected identity file locally; it never becomes an API path field or serialized receipt value.

CLI exit classes are fixed: 0 requested operation completed; 2 usage/schema error; 3 missing capability/key/profile; 4 integrity/authentication/format failure; 5 resource/provider/I/O failure; 6 cancellation; 7 operation unresolved and needs reconciliation. JSON carries the precise code; exit 0 never means a merely queued background job completed. `--detach` returns admission success explicitly, with state `queued` and no verification claim.

API v1 accepts only the `riemann-api/v1` protocol marker and supported schema identifiers; this does not add a `/v1` segment to the documented route paths. Additive optional response fields are allowed; mutation validators and unknown required-feature flags fail closed. Major format changes require a new decoder identity and historical-reader fixtures. A registry entry alone cannot make an unsupported provider selectable.

Contract completion requires cross-language golden fixtures; exact limit boundaries; concurrent idempotency; same-key/different-body conflict; lost upload/admission response recovery; stale-worker publication refusal; cancelled/partial benchmark truthfulness; encrypted-tail failure without adoption; origin/body handling; secret leakage checks; and offline restore proving exact original bytes. These are implementation gates, not tests run while writing this plan.
