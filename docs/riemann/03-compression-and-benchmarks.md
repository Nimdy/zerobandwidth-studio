# Compression, data representation, and benchmark blueprint

Status: **proposed implementation specification; no performance result has been measured by this plan.** Read with the master blueprint and the normative v1 container contract. All source paths below are proposed implementation targets unless explicitly identified as existing. Supporting CMP work-package IDs provide detail beneath the primary P00–P17 task ledger.

## Normative v1 boundary and later research scope

[Container v1](05-container-format-v1.md) controls persisted production bytes: one opaque whole file, RAW or dictionary-free Zstd, no transform, no index, no LZ4 and no external dependency. LZ4, shuffle, lifting, prime-lag, NTT, zeta and typed-payload methods below are comparator/research providers. They may emit private experimental results but cannot be stored under v1 codec IDs. Any winning transform needs a separately reviewed format extension and historical decoder tests before production adoption. Normal v1 quota is 4 GiB expanded original bytes; a separately admitted larger profile may reach the format's 1 TiB ceiling. All resource defaults come from the architecture/format contracts.

The `store`, `fast`, `balanced` and `small` policies initially resolve to RAW or explicit dictionary-free Zstd levels only. LZ4 is a benchmark comparator; domain transforms remain research-only until a new format/eligibility contract is implemented. Plaintext and encrypted archives are restored sequentially; there is no random-access or directory-extraction promise.

## Repository binding checked during planning

The parent task inspected the private development repository at `main` commit `946e28e19a337c72ad18ef999e9b00445bbcec8e`. This section additionally read `AGENTS.md`, the hardware documents, the runtime manifest and the existing forensic storage implementation. Incorporate the following binding constraints into every work package:

- Put domain contracts and server behavior under proposed `lib/riemann/`, orchestration clients under proposed `scripts/riemann/`, and isolated mathematical reference programs under a separately governed research directory. Use TypeScript/Node for the Studio boundary; Python 3.12.3 is the identified native research runtime. `package.json` pins Node 22.22.2 and npm 10.9.7; use npm commands, not a new package-manager stack.
- `scripts/riemann/` calls Studio HTTP routes to admit or mutate runtime jobs. It never opens `data/cockpit.db` for direct writes, modifies `data/` directly, or invents another worker/claim loop. Use the existing shared heavy-job ledger and resource owners; `executionClass: cpu|cuda` describes execution, while the existing ledger's `job_class='gpu'` also serializes CPU work as specified in [architecture and ownership](02-architecture-and-ownership.md).
- Every new route inherits browser-origin checks. Any upload/raw-stream route joins `UNPROXIED_BODY_ROUTES` and calls `refuseBrowserRequest` before accepting a body, as required by current `AGENTS.md`. Input references are opaque server-resolved asset IDs, not arbitrary browser filesystem paths.
- Existing `lib/forensics/storage.ts` already contains checked descriptor hashing, symlink rejection, owner-only storage, artifact digests and same-descriptor verified streaming. Reuse its established contract where appropriate or extract a reviewed shared helper; do not casually replace its forensic behavior. Its 256 MiB upload and 512 MiB derived-object limits mean large tensor archives need a separately scoped governed streaming path, not a global increase of forensic limits.
- The known hardware policy makes Spark native validation mandatory and protects the RTX 5090 lane. Treat 5090 profiling as a later owner-run qualification requiring its existing authority; do not start services or GPU jobs on that machine. Do not change hardware profile policy or guardian behavior to make benchmarks run.
- New code files must be tracked before any authorized Spark sync, and runtime/production deployment remains a separate task. Keep private inputs, media, raw receipts and benchmark artifacts out of Git; only synthetic fixtures, schemas, manifests with nonprivate IDs and code belong in the tracked plan.
- The current documentation task runs no tests, benchmarks, hardware work or deployments. Future implementation claims require the repository's existing `npm test`, `npm run test:research` with recorded expected failures named, bare TypeScript check, five scanners, package-hash check and whitespace checks, plus focused behavior evidence for the new subsystem. Do not modify the research expected-failure list to obtain a green run.

## 1. Outcome and boundaries

Build a local, reproducible compression laboratory that can become a useful Studio archive and cache subsystem even if every Riemann-inspired experiment fails. Its first release must produce restorable archives, measure actual storage and loading costs, and identify which existing codec is appropriate for each data family. New mathematics is an independently evaluated source of candidate transforms. Neither the Riemann Hypothesis nor a formal proof supplies an automatic compression gain.

Use two workstreams with separate completion states:

- **Engineering:** byte-preserving input adapters, established codecs, bounded streaming containers, reproducible benchmark jobs, Studio integration, and verified restoration. These have implementable completion conditions.
- **Research:** prime-lag predictors, finite-field transforms, and zeta-derived models. These finish with a recorded supported, unsupported, or inconclusive hypothesis. A negative experiment is a completed research task.

The default product contract is whole-file, byte-for-byte recovery. Numeric equivalence, visually identical pictures, equal sounding audio, and equivalent model weights are weaker contracts and must not silently substitute for it. Quantization, pruning, resampling, point reordering without its inverse, and lossy codec modes are excluded from this contract. They may have their own future explicitly labeled experiments, with separate artifacts and acceptance criteria.

Never replace an original, forensic evidence file, model checkpoint, or working Studio project with an experimental representation. Read authorized inputs and create derivatives beside the existing asset workflow. A compressed artifact becomes eligible for use only after restoration verification succeeds and its required receipt is complete. Production v1 restoration is self-contained; research artifacts must explicitly account for every extra decoding dependency.

## 2. Production v1 scope and research comparisons

### 2.1 Data families and preservation boundaries

| Family | First adapter | Required preservation | Useful comparisons | Limits and traps |
|---|---|---|---|---|
| Arbitrary files | Opaque byte stream | Every byte, length, original digest | RAW, LZ4 Frame, Zstd | Extension is a hint, not a codec decision; JPEG/MP4/ZIP may still contain compressible headers but must be treated as likely low-benefit controls. |
| Structured integer arrays | Opaque file in v1; explicit dtype/shape/byte-order descriptor in research | Underlying bytes and descriptor | Shuffle/bitshuffle + LZ4/Zstd, modular delta, integer lifting | Shape product overflow, odd byte tails, noncontiguous views, signedness and overflow semantics must be specified. |
| Floating-point arrays | Opaque file in v1; raw bit-pattern view of f16/bf16/f32/f64 in supported research profiles | NaN payloads, signaling/quiet bit, signed zero, infinities, subnormals, order | Raw, byte/bitshuffle + Zstd, XOR predictor, zfp reversible where supported | Numeric `==` is not a sufficient check; conversion through a floating arithmetic path can alter representations. |
| Audio | Opaque source file first; optional explicitly identified PCM payload experiment | File mode: complete container bytes; PCM mode: sample bytes + full reconstruction side data | Raw/Zstd and FLAC for supported integer PCM | Lossless PCM is not automatically lossless WAVE restoration. Preserve RIFF chunks, ordering, padding and foreign metadata or label the result as a payload experiment. |
| Point clouds | Opaque file first; typed columns only with a reversible adapter | Point order, raw coordinates, attributes, timestamps and original container metadata | Raw/Zstd; LASzip for supported LAS inputs | Morton sorting and quantization are not file lossless unless inverse order and exact values are retained and counted. |
| Model weights/latents | Opaque file in v1; read-only tensor payload extraction under a reversible research adapter | All payload bits and original metadata; reconstruction of the original file or explicit payload-only label | Shuffle/bitshuffle + Zstd; zfp reversible where eligible | Rewriting a safetensors/NPY header can change source bytes; tied tensors, padding, shape, endian and container metadata need explicit treatment. |
| Media already encoded or encrypted | Opaque byte stream | Every byte | RAW, LZ4, Zstd | Essential negative controls; a candidate must tolerate expansion and choose RAW when appropriate. |

Opaque-file support lands before specialized research adapters. Specialized tensor, audio and point-cloud experiments are independently enabled, so their incompleteness does not block the core laboratory. Expose `preservation_scope: whole_file | typed_payload` in every runtime research result. The v1 artifact manifest permits only `whole_file`; typed-payload side information cannot be inserted into it.

Existing domain baselines matter. FLAC models audio and encodes exact residuals, but its own FAQ distinguishes audio preservation from reproducing an entire WAVE container [S4, S5]. zfp's reversible mode explicitly preserves floating-point special values; fixed-accuracy tolerance zero is not the same guarantee, and the documented reversible mode does not support CUDA [S3]. These are reasons to test eligible modes and capabilities, not assumptions about the versions installed in Studio.

### 2.2 First selectable policies

| Policy | Goal | Eligible codecs | Selection rule |
|---|---|---|---|
| `store` | Low processing overhead; reference/control path | RAW | Always stores bytes under the same inner-container/encryption policy as compared profiles; count its actual overhead. |
| `fast` | Interactive cache/archive work | Dictionary-free Zstd level 1 with RAW fallback | Use the frozen baseline profile; a later bounded selector may choose approved RAW/Zstd profiles and must count its selection time. |
| `balanced` | Smaller local archives without excessive CPU | Dictionary-free Zstd level 3 with RAW fallback | Enforce the v1 window, chunk and worker budgets; no transform is eligible. |
| `small` | Offline size optimization | Dictionary-free Zstd level 9 with RAW fallback | Explicit background job; no promise of interactive speed. |
| `research` | Compare unpromoted hypotheses | Baselines plus candidate registry | Requires experiment manifest and output labeled experimental; never becomes a normal Studio default automatically. |

The visible defaults can use friendly names, but the v1 artifact stores only the narrow manifest and frame fields specified in [the format contract](05-container-format-v1.md): its codec policy, `dictionary: none`, `transform: none`, source identity and informational encoder identity. Runtime receipts own the exact provider pin, compression level/options, policy and resource profile. Research receipts additionally own dictionary digests and transform parameters; these are not permitted v1 manifest fields. A v1 decoder reads the declared codec and self-contained frame bytes, never a friendly policy name or an external runtime receipt.

## 3. Data and plugin contracts

### 3.1 Core records

`SourceDescriptor` contains source identity, immutable snapshot or stable-open-file identity, logical bytes, preserved metadata, preservation scope, source digest, optional typed interpretation, and authorization/lineage references already used by Studio. Do not derive meaning solely from a filename extension.

`CodecDescriptor` contains:

- Stable namespaced `codec_id`, semantic implementation version, decode-format version and capability flags.
- `supported_input_kinds`, accepted dtype widths, required alignment, maximum input and decoded chunk sizes, maximum window/dictionary sizes, scratch estimate, CPU/GPU backends and thread-safety rules.
- `deterministic_decode: true`; whether identical encoder options guarantee identical compressed bytes is a separate capability.
- Dependency package versions and digests, license identifiers, supported architectures, and whether an offline portable decoder is available.
- Explicit `research_status`, `promotion_receipt`, and fallback codec. An unrecognized codec never silently falls back during decoding.

The production `EncodedChunk` represents exactly the v1 chunk fields: ordered index, raw offset, raw/stored lengths, RAW or ZSTD codec ID, raw/stored SHA-256 digests and fixed header constants. A separate research-only `ResearchEncodedChunk` may contain a versioned transform pipeline, dependency references and preserved tail-byte counts. Those research fields do not extend the production wire format. The encryption envelope is specified separately; do not implement an ad hoc cipher inside a transform.

`DecodeLimits` contains maximum total output bytes, maximum chunk output bytes, maximum metadata bytes, scratch/working-set bounds, cancellation deadline and the exact allowed format/codec revisions. Production v1 allows zero dictionary bytes, no transforms, no archive nesting and only the normative manifest schema. Research limits separately specify dictionary size, transform expansion and metadata bounds. Read length fields with checked integer arithmetic before allocation. Header claims are inputs to validate, never permission to allocate unlimited memory.

The research-only `TransformResult` contains transformed payload, versioned inverse recipe, all side information, and a derivation receipt. Parameter fitting and generation are part of encoder cost. Inverse reconstruction must depend only on the experimental payload and its explicit experimental metadata, never on a live proof repository, a remote model, a mutable cache, or an undocumented environment variable. It is not a production v1 manifest or chunk type.

### 3.2 Required methods

Use the repository's established implementation language and async job model; the logical interface is:

1. `describe()` returns immutable capabilities.
2. `estimate(input_descriptor, profile, limits)` returns conservative memory/output bounds and unsupported reasons; it does not read a giant file into memory.
3. `encode_chunk(input_bytes, parameters, context)` returns encoded bytes and exact inverse parameters, or an explicit unsupported/resource error.
4. `decode_chunk(encoded_bytes, manifest, limits, context)` returns exactly the declared number of bytes or a typed failure.
5. `self_check()` reports availability and executes fixed known-answer vectors; absence is not represented as a zero throughput measurement.
6. `cancel()` or a cancellation token bounds cooperative work at chunk boundaries; a process supervisor handles noncooperative native code.

Required error codes: `UNSUPPORTED_CODEC`, `UNSUPPORTED_VERSION`, `UNSUPPORTED_DTYPE`, `MISSING_DICTIONARY`, `DEPENDENCY_DIGEST_MISMATCH`, `INVALID_HEADER`, `LIMIT_EXCEEDED`, `TRUNCATED_INPUT`, `INVALID_PAYLOAD`, `CHECKSUM_MISMATCH`, `ROUNDTRIP_MISMATCH`, `RESOURCE_UNAVAILABLE`, `SOURCE_CHANGED`, `CANCELLED`, `WORKER_CRASH`. Crypto failures remain separate and must not leak detailed plaintext-dependent diagnostics to an unauthorized caller.

A plugin cannot execute arbitrary commands or load code described by the file being decoded. Codec registration is a local allowlist. Production v1 rejects unknown manifest fields, codec IDs, nonzero flags and every transform/dictionary request. The research error vocabulary includes unsupported dtypes and missing experimental dictionaries; a v1 dictionary-bearing frame is rejected rather than triggering a dictionary lookup. Any future optional-field compatibility rule requires a separately reviewed format version.

## 4. Inner-container requirements

The [normative v1 wire specification](05-container-format-v1.md) is frozen by this plan for implementation. The following summarizes its requirements and identifies future-format research separately.

- Use the exact fixed v1 header, zero required-feature flags, whole-file preservation and bounded manifest in the normative format. Research extensions must use a different reviewed version.
- Ordered independently reconstructible chunks for v1: every nonfinal chunk has the declared target raw size; only the last may be shorter. There is no predictor state.
- Production v1 has no dictionaries, transforms, zero tables, coefficients, side streams or external cache dependencies. Future portable research formats must embed and count every decoding dependency. An external-dependency local-cache profile would require its own reviewed format and a dependency-complete export operation; it is not part of v1.
- RAW is codec ID 0 and ZSTD is ID 1. Store RAW whenever the complete eligible Zstd frame is not strictly shorter than its raw chunk. A profile may choose RAW directly; it cannot store an expanded Zstd frame.
- The terminal record binds chunk count, raw/stored totals, original digest, ordered rolling commitment and terminal checksum, followed by strict EOF. An interrupted archive is not a completed archive.
- Empty files, one-byte files, all byte patterns and a partial final chunk have unambiguous encodings. Tensor shapes and element tails are opaque bytes in v1; specialized interpretation belongs to research adapters.
- No recursive archive extraction. A compressed ZIP is restored as the exact ZIP file; any later import uses the existing separately governed archive owner.
- v1 supports sequential restoration. A future optional chunk index may support unencrypted local random reads. Do not advertise seekable restoration through a streaming encrypted outer format until separately implemented and tested.

Use the single limits registry defined by [architecture and ownership](02-architecture-and-ownership.md), within the normative format ceilings: 4 MiB default raw chunks; 16 MiB decoded-chunk ceiling; 32 MiB preliminary encoded-chunk ceiling, tightened to at most the raw length by v1 codec rules; 16 MiB Zstd window; no v1 dictionary; 1 MiB manifest; 512 MiB default worker budget; one heavy job in the existing shared lane. The format permits at most 1,048,576 chunks and 1 TiB original bytes; the normal admitted output quota is 4 GiB. Higher quotas require explicit capacity admission. A research chunk sweep may include 64 KiB, 256 KiB, 1 MiB and 4 MiB; experimental dictionaries are capped separately at 8 MiB. Count all live buffers and provider overhead against the job budget. These are project choices, not measured optimum settings; changing policy never overrides a wire-format ceiling.

Zstd specifies frames, optional dictionaries and decoder-window requirements [S1]. LZ4 Frame does not itself promise random access [S2]. Production ZRE v1 deliberately implements bounded sequential restoration only. Any future seeking/index format must define and test its own contract rather than assuming a codec supplies one.

## 5. Candidate transform program

### 5.1 Control transforms that land first

| ID | Definition | Inverse and special cases | Research role |
|---|---|---|---|
| `identity.v1` | Unchanged bytes | Trivial; preserves tails | Baseline and universal fallback. |
| `byte_shuffle.v1` | Group equal byte positions from fixed-width elements | Exact inverse permutation; leftover bytes appended with recorded length | Establish whether ordinary data layout alone explains gains. |
| `bit_shuffle.v1` | Transpose bounded blocks of bits by element position | Exact inverse permutation; block size and tail rule fixed | Strong baseline for scientific data; do not count this as new RH mathematics. |
| `delta_mod.v1` | `r[i] = (x[i] - x[i-1]) mod 2^w` | Store first element; `x[i] = (r[i] + x[i-1]) mod 2^w`; specify little/big endian, width and reset points | Integer/sensor baseline; avoid undefined signed overflow. |
| `xor_prev.v1` | `r[i] = bits[i] XOR bits[i-1]` | Store first word; cumulative XOR; operate on raw integer word views | Floating representations without arithmetic conversion. |
| `lifting_int.v1` | Fixed triangular updates, e.g. `(a,b) -> (a, b + f(a) mod 2^w)` | Inverse subtracts identical integer function; exact rounding and overflow semantics required | Reversible multiscale control before spectral experiments. |

Blosc documents shuffle and bitshuffle as preprocessing filters before compression [S6]. Baselines must include them, or a number-theoretic candidate could appear novel merely because it was compared against an unfairly weak raw-byte baseline.

### 5.2 Prime-lag predictor

Purpose: test whether a restricted prime-spaced predictor has a useful tradeoff on a declared data family. Do not assume natural data has prime structure.

- Pre-register lag sets, for example prime lags `{2,3,5,7,11}` versus equally sized consecutive, dyadic and seeded-random lag sets.
- Define a deterministic predictor over previously decoded words only. First implementation selects one lag per chunk or uses small integer linear coefficients; compute an integer or bitwise residual with exact inverse semantics.
- Store lag IDs, coefficients and warmup words. Charge all bytes and search cost.
- The decoder replays the fixed formula. It never fits a model from future samples.
- Test fixed parameter, per-file fitted and per-chunk fitted variants separately. Every fitted parameter is serialized and counted.
- Ablate the prime choice while holding parameter count, compute budget and entropy coder fixed.
- Success means a repeatable Pareto improvement on held-out real inputs. Better results on generated prime sequences only establish that the implementation can encode its designed structure.

Deliverable: `prime_lag` candidate with a derivation, reference inverse, fixed vectors, adversarial inputs, ablation report, serialized parameter version and an explicit accept/reject/inconclusive recommendation.

### 5.3 Prime-gap / prime-index specialized experiment

This is eligible only for data that actually represents primes or prime gaps, and initially serves as a mathematical calibration set. Arbitrary binary data must not be reinterpreted as primes with an uncounted lookup table.

- Specify domain, signedness, width, prime membership validation and exact original ordering.
- Compare ordinary delta coding, variable-length integers and Zstd against any new index/gap representation.
- Count prime-table storage, generation time, maximum value, escape cases and inverse prime lookup cost.
- Define out-of-domain input handling as rejection or explicit escape payload.
- Report results under `synthetic_number_theory`, never as evidence of tensor/audio/video gains.

Deliverable: a bounded research codec, or a written rejection if inversion/representation costs dominate. No normal Studio asset route depends on it.

### 5.4 Finite-field / number-theoretic transform

Purpose: test a mathematically exact transform with a fully specified inverse, while measuring coefficient expansion and parameter cost.

- Select finite-field parameters explicitly. For an N-point transform over a prime field, verify the required root order and inverse of N before enabling the candidate.
- Define how source words map injectively into field elements. If a source word exceeds the field modulus, use a proved limb or multi-modulus mapping and count the extra elements; reduction modulo a prime alone loses information.
- Validate all roots, constants, padding and inverse formulas in a reference implementation using checked or arbitrary-precision arithmetic.
- Publish deterministic vectors for minimal lengths, maximal values, all-zero, all-one, alternating bits, random input and non-power-of-two tails.
- Benchmark transform alone and transform-plus-the-same-entropy-codec. Include identity, shuffle and integer-lifting controls.
- Record whether the transform changes the compressibility of a source family sufficiently to repay extra arithmetic and representation expansion.

Deliverable: exact candidate with reference implementation and independent inverse verification. If transformed coefficients become harder to compress, record that result and leave the candidate research-only.

### 5.5 Zeta-derived spectral predictor

This is the furthest research track and must not block useful release work.

- Freeze a small bounded table of numeric zero approximations or derived basis values. Record origin, generation code, precision, rounding, digest and license; none of these approximations constitute a proof of RH.
- Generate fixed-point or rational predictor constants offline. The production decoder uses exact specified integer operations. It must not depend on platform `sin`, `cos`, arbitrary default precision or GPU floating-point contraction for reconstruction.
- Encode source words as exact residuals relative to the deterministic prediction. The predictor can be inaccurate and the codec can still be lossless; it simply yields less compressible residuals.
- Count the basis table, coefficients, seeds, escape streams and residuals. Report portable standalone cost and, separately, explicitly amortized shared-model cost with the actual reuse count.
- Compare against equal-budget Fourier/wavelet-like or integer-lifting predictors, polynomial/local predictors and seeded-random bases. Match coefficient counts, fitting budget and entropy coder.
- Fit on training data, choose configuration on validation data, then freeze before held-out evaluation. Per-file adaptation is allowed only when all parameters and fitting latency are included.
- Do not promote a numerical pattern to a theorem or explain a win as an RH consequence without a traced mathematical derivation.

Deliverable: a falsifiable experimental report with the complete representation ledger. A result of “no advantage over ordinary predictors” closes this task legitimately.

## 6. Benchmark methodology

### 6.1 Corpus structure and leakage control

Create a versioned manifest of source assets, not a random collection of favorable chunks. Each item contains opaque ID, family, source group, license/permission, acquisition or generation method, source digest, logical bytes, preservation scope, split, and any feature metadata used for stratification. Do not put private content, access tokens, absolute personal paths or proprietary source names into public reports.

Minimum corpus strata:

1. Synthetic smooth integers and piecewise trends with adjustable noise.
2. Sparse and dense integer/floating tensors, including actual authorized Studio-generated latent and intermediate arrays where available.
3. Floating edge cases constructed by raw bit patterns: multiple NaN payloads, infinities, positive/negative zero, subnormals and arbitrary patterns.
4. Integer PCM plus noise, silence, transients, multichannel material and existing authorized audio examples.
5. Point clouds with organized scan ordering and unordered inputs; preserve separate source-group identities.
6. Text/JSON/log metadata to measure small-object and dictionary behavior.
7. Existing compressed media/archives and encrypted or cryptographically random bytes as negative controls.
8. Constant, repetitive, tiny, empty, adversarial alternating and maximum-value inputs as correctness and size-expansion controls.

Split by originating project, recording, model, capture session or generation seed family before chunking. Neighboring video frames, chunks from one model checkpoint, or adjacent audio windows must stay in the same split. Deduplicate exact hashes and flag near-duplicate source groups. Freeze train/validation/test manifests and publish their digests with the experiment. Dictionary training and parameter fitting use train only. Validation selects settings. The held-out test set is opened only for final preregistered comparisons; subsequent tuning creates a new experiment/version and needs another untouched holdout.

Real private Studio assets can be tested locally with a private manifest. Publish synthetic fixtures and aggregate results where permitted. No upload is required for the benchmark system to function.

### 6.2 Baseline matrix

Every research comparison includes RAW, LZ4 Frame, Zstd at preregistered fast/balanced/size settings, and the best eligible approved preprocessing baseline. Pin exact versions and options. Benchmark at equal thread counts, memory caps, input boundaries and encryption policy. Do not compare single-thread candidate throughput against a deliberately slow baseline setting without labeling it.

Add domain comparators where the preservation scope matches:

- Integer PCM: FLAC and its required metadata preservation overhead, or label both outputs payload-only.
- Eligible numeric arrays: zfp reversible, tested in the execution mode supported by the installed version.
- LAS: LASzip preserving the full supported input contract.
- GPU resident buffers: available nvCOMP codecs, with exact format and capability checks.

A missing optional baseline yields `not_run: unavailable_dependency`, never “0 MB/s” or an automatic win. A candidate cannot receive a broad superiority claim when a relevant baseline was unavailable.

### 6.3 Metrics and formulas

Let `N` be the preserved source bytes and `A` the complete portable artifact bytes, including container and outer encryption overhead. For a research or future-format artifact, additionally count every dictionary/model, index, padding and side-data byte that its restoration requires. Production v1 has none of those optional structures.

- `size_fraction = A / N` for nonempty inputs; lower is better.
- `compression_ratio = N / A`; higher is better.
- `bytes_saved = N - A`; negative means expansion.
- `encode_throughput = N / encode_wall_seconds`; decode throughput also uses uncompressed N.
- Report encoder preprocessing, model fit, transform, entropy coding, integrity calculation, container writing, encryption, transfer and verification timings separately, and their measured total.
- For the production `age-x25519/v1` export profile, the measured total includes its mandatory local decrypt, inner decode and byte-identity verification before encrypted export publication. Include that pass's quarantine and working-set requirements in peak storage/memory accounting; codec-only microbenchmarks remain separately labeled.
- Record peak RSS, worker memory, GPU memory, temporary disk, output size, CPU utilization, GPU utilization, energy only if a calibrated supported measurement path exists, and failure/cancellation counts.
- Keep empty-input handling explicit; do not divide by zero or omit its framing overhead.
- Distinguish achieved output length from estimated entropy; only complete written bytes count as a compression result.

For an illustrative sequential transfer/load model with bandwidth `B`, the compressed path beats the raw transfer path only when:

`T_encode + T_decode + T_other + A/B < N/B`.

For a cached artifact read many times, encoder cost may be amortized. State the actual reuse count `k`, measure `T_encode/k + T_decode + T_other + A/B`, and retain the one-use result. For a pipelined implementation, measure the actual overlapped wall time; do not add overlapped stages or present kernel-only throughput as application throughput.

End-to-end Studio measurements include first preview latency, project open/load time, model/latent load time if integration is enabled, render throughput under contention, UI responsiveness, and total job duration. A smaller file that increases project load latency can still be useful for archival, but it is not a faster cache.

### 6.4 Measurement protocol

1. Capture repository SHA and dirty state, OS/kernel/architecture, CPU, RAM, GPU and capability identifiers, driver/toolkit, package locks, power/thermal policy, available disk, filesystem and storage medium.
2. Use the native DGX Spark execution environment for release evidence, subject to current repository instructions. WSL is for editing only under the known project policy. A local syntax check is not a DGX benchmark. RTX 5090 profiling is a separate optional device profile after the Spark baseline exists.
3. Run correctness before timing. Do not put post-run verification inside a codec-only timing window, but always include it in the user-facing archive-job metric.
4. Use cold-start and warmed repeated measurements as distinct profiles. Record how cache state was controlled; if cold cache cannot be established safely, label it uncontrolled.
5. Use at least three warmups and ten paired timed repetitions for exploratory throughput runs. Extend durations or repetitions when noise remains material. Pre-register repeat count for promotion runs.
6. Randomize baseline/candidate order within repeat blocks and capture throttling/contention. Use the same input bytes and equal budgets.
7. Treat original assets as independent observations. Bootstrap or otherwise estimate uncertainty at the source-asset/group level, not by pretending adjacent chunks are independent samples.
8. Use at least 30 independent assets per claimed real-data target stratum when feasible. A smaller available corpus is exploratory and reports its limitation. A long repetitive file is not 30 assets.
9. Publish per-asset results, family totals and geometric mean paired ratios where valid; never hide regressions behind one favorable aggregate. Aggregate workload throughput is total bytes divided by total time for the stated mix.
10. Report p50/p95 request latency only with enough independent request measurements for meaningful quantiles; collect at least 100 requests for an exploratory p95 and publish count/method. Do not derive robust tails from ten samples.
11. Store raw timing observations, not only a final chart. Failing, unsupported and cancelled trials remain in the report.
12. Pre-register the primary candidate/profile/family comparisons and use an appropriate multiplicity adjustment when making simultaneous statistical claims. Exploring many candidates on one held-out set and reporting only the best unadjusted 95% interval is not valid promotion evidence. The report records how many hypotheses were evaluated.

### 6.5 Promotion gates

These numbers are **proposed project acceptance thresholds**, not predictions or existing measurements. Freeze them before each promotion study. The result is scoped to codec version, input family, profile, hardware and corpus revision.

- **Correctness gate:** all known-answer, property, mutation, cross-backend and cross-architecture tests applicable to the profile pass; every evaluated artifact restores exact bytes. One reproducible mismatch blocks promotion.
- **Portable restoration gate:** a clean decoder with only the artifact and declared pinned dependencies reconstructs the source without network access, training data, hidden tables or the encoder's cache.
- **Resource gate:** input/output/scratch quotas hold on hostile and valid worst-case inputs; cancellation and failure recovery preserve originals; no release-path unbounded allocation.
- **Size-oriented candidate:** at least 5% smaller complete artifacts than the strongest eligible frozen baseline on the claimed held-out family, with a paired source-level 95% interval excluding no improvement; no more than 10% worse median decode time or peak memory than that baseline unless the product profile explicitly accepts the tradeoff.
- **Speed-oriented candidate:** at least 10% faster measured end-to-end operation with a paired source-level 95% interval excluding no improvement, at no more than 2% artifact-size regression against the matched baseline; declare the memory budget separately.
- **Small-file gate:** total headers, dependencies and parameter overhead count. Do not promote a codec on large files and silently apply it to tiny files.
- **Negative-control gate:** RAW fallback prevents algorithmic size expansion beyond the documented container/encryption overhead. Neither incompressible input nor already encoded media must trigger unbounded fitting work.
- **Integration gate:** background compression does not exceed the predeclared Studio render/interactive latency budget; initial budget is a proposed ≤5% median render-duration regression under the specified coexistence scenario, subject to actual product acceptance.

A candidate that misses a threshold remains visible in research results and is excluded from normal automatic selection. Do not lower thresholds after seeing held-out results. If a metric or independent asset count is inadequate, record `inconclusive`, not `pass`.

## 7. GPU and resource architecture

Start with CPU codecs and bounded chunks. GPU work is optional and justified by observed input size, data residency, transfer cost and a measured bottleneck.

- Obtain a scheduler/guardian lease before allocation, using the Studio's existing resource control. Compression is lower priority than active media generation and the resident Director under the product's chosen policies.
- Record available unified/device memory and reserve only a bounded job budget. Do not infer Spark or 5090 capabilities solely from a marketing architecture name. Probe exact supported nvCOMP operations, alignment, types, scratch estimates and decoder safety requirements.
- Separate host-input/host-output, host-input/device-output, device-input/device-output and persisted-file paths. CPU and GPU throughput numbers refer to the same residency scenario only when explicitly matched.
- Synchronize the appropriate stream/event before stopping a timer or validating bytes. Enqueue latency is not completed GPU throughput.
- Count allocation, staging, pageable/pinned copies, chunk packing, launch, synchronization, return copies and write I/O in end-to-end results.
- Keep native workers isolated from the web process. A GPU fault fails the research job and returns structured diagnostics; it does not destabilize the Studio server.
- Leave validation options enabled for untrusted inputs. The current nvCOMP Python documentation explicitly states that skipping certain checks permits undefined behavior on malformed input [S8]. Check the pinned implementation's contract for every selected codec.
- CUDA capability absence yields a CPU fallback for approved format-compatible codecs or an explicit unsupported result. It never rewrites an archive into a different undocumented format.
- Job cancellation waits for or safely terminates the worker and releases buffers/leases. Do not label an operation cancelled while a worker keeps consuming GPU memory.
- Coexistence scenarios include Director loaded, render idle; still generation; video generation; model swap; sustained render; and low-memory condition. Run only scenarios authorized by repository runtime policy.

NVIDIA exposes GPU compression capabilities through nvCOMP, but backend availability, format metadata and threading behavior are documented per API/version [S7, S8]. Measure the installed configuration; do not promise speedups because the machine has a GPU.

## 8. Failure, recovery, and restoration

Use the canonical RunState and lease lifecycle from [architecture and ownership](02-architecture-and-ownership.md) and [API contracts](06-api-and-data-contracts.md). `validating`, `reading`, `encoding` and `verifying` are progress stages inside that lifecycle, not new persisted run-state enums. Cancellation is the canonical stop request/display mapping, and interruption is an attempt-recovery condition rather than a second terminal-state system. Restoration uses the same run owner with its own operation kind. Store monotonic progress in source bytes and completed chunks; an encoder ratio estimate must not make progress jump backwards or above 100%.

Write into a private temporary/quarantine location. Finalize the complete archive, restore to a second temporary location under limits, and verify length and source digest before publishing a completed archive receipt. The production `age-x25519/v1` export profile requires an owner-selected recovery recipient and fresh scoped identity authorization, then complete local decryption of the real encrypted output, inner decode and byte-identity verification before the encrypted export is published. This is the product policy in [security and encryption](04-security-and-encryption.md); an external-recipient-only profile is future work. For encrypted restoration, terminal authentication must also succeed before the restored file is promoted. Authenticating some chunks is not successful restoration of the complete file.

On interruption, preserve a bounded diagnostic receipt. The existing job owner may retain fully verified chunks as private checkpoints; before reuse it must revalidate stable source identity, frozen spec/provider identity and each chunk's bytes, then reconstruct the ordered commitment and counters. If that validation is unavailable or fails, restart from the stable source. Such checkpoints are not a portable partial-file recovery protocol: a published `.zre` still requires the complete terminal and strict EOF. Every failed encryption attempt starts a fresh age envelope and never appends to old ciphertext. Clean abandoned files by explicit job identity and age policy, never by broad directory deletion.

If the source changes during a job, fail or retry from a stable snapshot. A captured digest describes the bytes actually read; it does not establish that a concurrently edited source file was stable. Integrate with existing immutable asset handling where available.

V1 restoration creates one opaque file at a separately selected safe destination; it has no entry list, archive extraction, directory restoration or permission-restoration step. The advisory filename never chooses that destination. The storage owner rejects destination escape, symlink/hardlink substitution and overwrites, using exclusive creation and existing descriptor checks. Original data is never deleted automatically after compression. Every output promotion uses a same-filesystem atomic operation where supported and checks existing destination policy. Any later ZIP/tar import is a separate operation under its existing owner.

The portable offline restore command writes only to an explicit standalone destination and never mutates the Studio database or runtime `data/` tree. Importing a restored artifact back into Studio uses the existing authorized HTTP ingestion path and creates a new lineage entry.

## 9. Detailed implementation work packages

The repository master plan should map these work-package IDs into its phase numbering. Every task must record implementation SHA, validation command, environment, evidence path, result and unresolved limitation.

| ID | Depends on | Implementation deliverables | Acceptance evidence |
|---|---|---|---|
| CMP-001 | Repository inventory | Inventory source asset types, storage/load paths, integrity receipts and job/resource services. Document exact integration points. | Read-only path map reviewed against current code; no invented endpoints. |
| CMP-002 | CMP-001 | Versioned `SourceDescriptor`, codec/transform descriptors, decode limits, errors and result schemas. | Schema validation and fixtures for every error/unsupported state; integer overflow cases specified. |
| CMP-003 | CMP-002 | RAW codec, stable chunk iterator, bounded I/O and original digest integration. | Empty/tiny/large-file byte round trips; peak-memory bound. |
| CMP-004 | CMP-003 | Pinned dictionary-free Zstd production adapter and separate LZ4 Frame benchmark adapter with explicit caps/options. | Known-answer interoperability, malformed/truncated frames and window-limit cases; v1 dictionary-bearing frames reject without lookup. |
| CMP-005 | CMP-004 | Implement the normative inner-container v1 specification and decoder compatibility fixtures. | Independent reader restores golden artifacts and rejects unsupported revisions; archive size ledger is complete. |
| CMP-006 | CMP-005 | Atomic write, quarantine restoration, post-write verification and job receipts. | Interrupted write, wrong digest, full disk, source change and destination conflict leave originals intact. |
| CMP-007 | CMP-002 | Corpus manifest, deterministic synthetic generators, source-group splits, immutable fingerprints. | Split checker rejects exact leakage and inconsistent family/group assignments; all fixtures have provenance. |
| CMP-008 | CMP-004, CMP-007 | Benchmark worker, raw observations, randomized paired runs and environment capture. | Re-run manifest reproduces job configuration; fake/missing metrics cannot be marked measured. |
| CMP-009 | CMP-008 | Summary computation and comparison report with total artifact cost, uncertainty and failed trials. | Hand-calculated fixtures validate ratios/aggregation; empty input and unavailable baselines handled explicitly. |
| CMP-010 | CMP-005 | Research-only byte shuffle, bitshuffle, modular delta and XOR predictor controls. | Independent inverse/property tests across widths, tails and all floating edge patterns; no new production v1 codec IDs. |
| CMP-011 | CMP-010 | Research typed-payload adapter, exact dtype/shape/endian validation and whole-file reconstruction side data. | Original container bytes restored, including padding/unknown metadata; otherwise labeled payload-only; side data is excluded from v1 manifests. |
| CMP-012 | CMP-008, CMP-011 | Research audio/point-cloud baseline eligibility adapters with explicit dependency accounting. | FLAC and LASzip comparison scopes match; unsupported encodings do not silently convert. |
| CMP-013 | CMP-010, CMP-008 | Prime-lag candidate and matched lag controls. | Complete coefficient/lag cost and fitting time; held-out ablation report. |
| CMP-014 | CMP-008 | Prime-gap calibration experiment. | Domain validation, inverse cost and table cost; no cross-domain novelty claim. |
| CMP-015 | CMP-010, math prerequisites | Reversible finite-field/NTT reference candidate and parameter validator. | Root/inverse proofs or checks; no lossy modular reduction; CPU cross-check and coefficient expansion report. |
| CMP-016 | CMP-008, math provenance | Zeta-derived fixed-point predictor and equal-budget controls. | Frozen table digest, exact inverse, portable artifact and held-out total-description-length result. |
| CMP-017 | CMP-009 | Frozen candidate registry and promotion evaluator. | A failing/inconclusive candidate cannot enter normal selection; a research win still requires a reviewed format extension before production adoption. |
| CMP-018 | CMP-017, resource inventory | Auto-selector with sampled estimates, bounded trials, RAW fallback and explicit profile controls. | Selection overhead counted; adversarial input bounded; unsupported backend handled; v1 output selection remains RAW/Zstd only. |
| CMP-019 | CMP-004, resource scheduler | Optional nvCOMP adapters and host/device residency profiles. | Capability probe, CPU/GPU byte equivalence, complete transfer timing and memory lease release. |
| CMP-020 | CMP-019 | Spark coexistence benchmark scenarios and separate later 5090 profile. | Native hardware receipts, render/Director impact, no WSL performance claim. |
| CMP-021 | CMP-006, security envelope | Compress-then-established-encryption adapter and authenticated restore. | Wrong key, modified/truncated/reordered data and missing terminal record cannot promote plaintext/output. |
| CMP-022 | CMP-006, Studio UI inventory | Studio archive/compression job UI with preview, progress, cancel, history and restore verification. | Full user journey on existing project shell; feature flag off preserves current behavior. |
| CMP-023 | CMP-009, CMP-022 | Research comparison UI with family filters, per-asset table, Pareto plot and exportable receipts. | Measured/predicted/not-run values visually distinct; data points link to reproducible manifests. |
| CMP-024 | CMP-005, CMP-006 | Portable offline restore command and golden-format compatibility fixtures. | Fresh supported environment restores archived bytes without the Studio database, encoder or network. |
| CMP-025 | CMP-017, CMP-020, CMP-024 | Release candidate profile, documentation, rollback plan and supported-input matrix. | Declared integration/resource/correctness gates pass; novel codec wins are optional, documented honestly. |

## 10. UI details that serve the laboratory

Use the existing Studio design system. A new independent website or separate account system is unnecessary.

- **Input preview:** selected asset set, total bytes, preservation scope, likely eligibility and resource estimate; clear distinction between ordinary archive and experimental benchmark.
- **Job configuration:** profile, CPU/GPU eligibility, maximum memory, background priority, optional encryption choice owned by the security layer, and output destination. Advanced codec knobs live behind an advanced section with exact runtime-spec/receipt export; they do not add fields to the v1 artifact manifest.
- **Live job:** source bytes processed, current stage, elapsed time, measured speed, output bytes so far, resource usage, cancellation state and verification status. Ratio before finalization is provisional.
- **Completed archive:** original size, complete artifact size, actual time, verified restored digest, codec/dependency summary, encryption state, restore action and receipt export.
- **Experiment comparison:** per-family results, total artifact cost, encode/decode/end-to-end times, uncertainty, resource use and a Pareto chart. Include RAW and conventional controls visibly.
- **Decision card:** promoted/rejected/inconclusive with the exact thresholds and evidence. Do not use “breakthrough,” “quantum safe,” or “RH accelerated” labels without a separately substantiated claim.
- **Recovery:** explain the concrete failed stage and safe next action. An unsupported v1 codec or forbidden dictionary frame refuses with supported-format instructions, never a replacement lookup. A missing dependency in a separately versioned research result may offer an explicitly dependency-complete research re-export.

## 11. Sources and factual boundaries

These sources establish baseline format/capability facts. All task structure, initial limits, experiment hypotheses and numeric promotion gates above are proposed project choices.

- **S1 — Zstandard format and security considerations:** RFC 8878, https://www.rfc-editor.org/rfc/rfc8878.html . Supports lossless framing, dictionaries, window/memory bounds and compression side-channel considerations.
- **S2 — LZ4 Frame Format:** https://github.com/lz4/lz4/blob/dev/doc/lz4_Frame_format.md . Supports framing, optional checksums, bounded streaming and explicit absence of inherent random access.
- **S3 — zfp compression modes:** https://zfp.readthedocs.io/en/latest/modes.html . Reversible-mode contract and documented CPU/OpenMP versus CUDA support; pin installed version before adopting.
- **S4 — FLAC FAQ:** https://xiph.org/flac/faq.html . Explains PCM losslessness versus preserving the complete WAVE file and foreign metadata.
- **S5 — FLAC format overview:** https://xiph.org/flac/documentation_format_overview.html . Describes predictive coding and exact residuals.
- **S6 — Blosc filtering:** https://blosc.org/c-blosc2/reference/blosc1.html and https://blosc.org/python-blosc/tutorial.html . Establish shuffle/bitshuffle as existing preprocessing controls.
- **S7 — nvCOMP overview:** https://docs.nvidia.com/cuda/nvcomp/index.html . GPU compression/decompression library, supported APIs and formats subject to pinned version.
- **S8 — nvCOMP Python API:** https://docs.nvidia.com/cuda/nvcomp/py_api.html . Format metadata, thread-local codec ownership, alignment/data types, and the documented risk of disabling validation.
- **S9 — Zstd dictionary API:** https://github.com/meta/zstd/blob/dev/lib/zdict.h . Training and test sample handling; the laboratory additionally enforces independent project-level splits.
- **S10 — LASzip project:** https://github.com/LASzip/LASzip and https://laszip.org/ . Baseline for exact LAS/LAZ compression in supported formats.

## 12. Non-obvious implementation risks to resolve in repository integration

1. A model or latent loader may require memory mapping; an opaque compressed archive can improve storage while making random access or startup worse. Keep compressed archives separate from live checkpoints until loader behavior is measured.
2. Whole-file identity and content identity differ. Metadata normalization, container rewrites, audio replay gain or point sorting can defeat forensic integrity even when visible output looks unchanged.
3. Dictionary/model/zero tables are part of the representation. Hidden shared state can make an apparent compression win vanish for a standalone archive and can make future restoration impossible.
4. Fixed floating-point predictor formulas may produce different residual reconstruction across CPU/GPU compilers. Integer-defined prediction avoids this dependency; arithmetic “closeness” is insufficient.
5. Small chunks enable bounded memory and cancellation but can reduce compression ratio and add framing cost. V1 remains sequential; random restoration would require a separately reviewed index/format. Select chunk sizes by measured profile rather than a single global best ratio.
6. GPU input residency dominates many practical outcomes. A kernel throughput chart can improve while the actual Studio pipeline slows because of copies, synchronization or competition with render models.
7. Corpus leakage is easy when tensor chunks, frames or audio windows from one source are randomly split. Split source groups first and record them.
8. Archive verification and encryption add real latency. Report both codec-only and complete user operations, with names that make the distinction unmistakable.
9. Authenticated decryption does not make malformed compressed data benign. Apply parser/resource limits after authentication as well; authorized users can create invalid archives.
10. A good automated selector can be the practical result even when no novel codec wins. Publish that outcome rather than inventing an RH explanation for conventional engineering benefits.
