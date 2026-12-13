# ZRE container v1.0: normative wire specification

Status: **implementation specification, not an implemented or validated format**. This document is the authority for production v1 framing; broader research plans do not extend its codec allowlist. MUST/MUST NOT describe interoperability requirements. Byte offsets are zero-based; intervals below include both endpoints. KiB, MiB, GiB and TiB mean powers of 1024.

## 1. Scope and trust

A `.zre` represents exactly one opaque file byte sequence. A multi-file project is first exported as an existing supported archive, which ZRE wraps opaquely. ZRE MUST NOT enumerate or extract that archive, restore permissions, create symlinks, or interpret paths inside it. v1 preserves file contents, not filesystem timestamps, permissions or sparse allocation.

The protected form is an ordinary binary age v1 envelope containing the entire `.zre`, named `.zre.age`. The pinned official age implementation owns cryptography. ZRE SHA-256 values detect corruption and bind internal consistency; an attacker can rewrite an unencrypted container and all its hashes. They provide **no sender authentication or confidentiality**.

Restoration is sequential. There is no index, random-access contract, dictionary lookup, transform plugin, remote dependency, proof invocation, Next.js dependency or LLM dependency. A standalone decoder needs this specification, SHA-256, strict JSON/JCS support and a bounded conforming Zstd decoder.

## 2. Global encoding and limits

All binary integers are unsigned, fixed-width, little-endian. Digests are raw 32-byte SHA-256 values unless the JSON schema explicitly requires lowercase hexadecimal. All arithmetic MUST be checked before allocation or conversion to narrower types. No implicit padding occurs between structures.

The complete stream is:

`128-byte header || M-byte manifest || K ordered chunk records || 160-byte terminal || EOF`

| Limit | Normative bound / default |
|---|---|
| Manifest M | 1 through 1,048,576 bytes, further restricted by its schema |
| Target raw chunk size C | 1 through 16,777,216 bytes; production default 4,194,304 |
| Decoded bytes per chunk | At most 16,777,216 |
| Stored bytes per chunk | Parser hard ceiling 33,554,432; codec rules below impose stricter bounds |
| Zstd advertised window | At most 16,777,216 bytes |
| Chunk count K | 0 through 1,048,576 |
| Original length N | Format ceiling 1,099,511,627,776 bytes (1 TiB) |
| Normal job decoded-total quota | 4,294,967,296 bytes (4 GiB) |
| Larger job profile | Explicitly admitted quota above 4 GiB, never above 1 TiB |
| Default worker memory quota | 512 MiB; local policy may be stricter |
| Production dictionaries/transforms | None; no external state allowed |

Format support does not grant resource permission. Before work, the decoder MUST enforce the lesser of format limits and server-owned job limits, including output, input, elapsed time, RAM and temporary disk. A header cannot raise these limits. A larger profile requires an explicit admitted budget and sufficient scratch/output capacity; supporting 1 TiB never implies allocating or restoring it automatically. Count the archive, quarantine restoration and any source snapshot separately. Encrypted jobs also account for the pinned age provider's overhead.

For N=0, K MUST equal 0. Otherwise K MUST equal `floor(N/C) + (N mod C != 0 ? 1 : 0)`. The count cap also applies. Maximum inner file bytes are `288 + M + 96*K + N`; an input exceeding the corresponding admitted bound is invalid because every stored payload is at most its raw length.

## 3. Fixed header: 128 bytes

| Offset | Bytes | Field | Required interpretation |
|---:|---:|---|---|
| 0–7 | 8 | magic | Hex `5a 52 45 00 0d 0a 1a 0a`, literal `ZRE\0\r\n\x1a\n` |
| 8–9 | 2 | major | u16, exactly 1 |
| 10–11 | 2 | minor | u16, exactly 0 |
| 12–15 | 4 | flags | u32, exactly 0 |
| 16–19 | 4 | header_bytes | u32, exactly 128 |
| 20–23 | 4 | manifest_bytes | u32, M |
| 24–27 | 4 | raw_chunk_target | u32, C |
| 28–31 | 4 | reserved | All zero |
| 32–39 | 8 | original_bytes | u64, N |
| 40–47 | 8 | chunk_count | u64, K |
| 48–79 | 32 | original_sha256 | SHA-256 of the original N file bytes |
| 80–111 | 32 | manifest_sha256 | SHA-256 of the following exact M manifest bytes |
| 112–127 | 16 | reserved | All zero |

The encoder MUST preflight a stable source to obtain N and its digest before emitting this header. During encoding it recomputes the source length/digest and refuses completion if they differ. Use immutable asset identity or a stable snapshot; hashing a mutable file twice is not permission to ignore detected changes. Hashes are computed from actual bytes, never placeholders or guessed fixture values.

## 4. Canonical manifest

The next M bytes MUST be UTF-8 JSON in RFC 8785 JCS canonical form, without BOM, trailing newline or inter-token whitespace. Reject duplicate keys, invalid UTF-8, lone surrogates, noncanonical serialization and out-of-schema fields. Validate by a duplicate-aware parse and exact comparison with JCS serialization. Do not silently normalize Unicode. JCS defines canonical serialization; this format supplies the narrower schema [F1].

Required top-level fields are `schema`, `original`, `encoding` and `encoder`. The only optional field is `filename_advisory`. No other keys or nested fields are permitted.

| JSON location | Exact constraint |
|---|---|
| `schema` | String `zre.manifest.v1` |
| `original` | Object containing only `byte_length` and `sha256` |
| `original.byte_length` | Integer N; MUST equal header original_bytes |
| `original.sha256` | Exactly 64 lowercase hex characters encoding the header original_sha256 |
| `encoding` | Object containing only `codec`, `dictionary`, `preservation_scope`, `transform` |
| `encoding.codec` | `raw` or `zstd` |
| `encoding.dictionary` | Exactly `none` |
| `encoding.preservation_scope` | Exactly `whole_file` |
| `encoding.transform` | Exactly `none` |
| `encoder` | Object containing only `name` and `version`; informational, never executable |
| `encoder.name`, `encoder.version` | 1–64 ASCII characters each from `[A-Za-z0-9._+-]` |
| `filename_advisory` | Optional 1–255 UTF-8 bytes; no `/`, `\`, U+0000–U+001F or U+007F; not `.` or `..` |

All numeric values are within the exact integer range of binary64, but implementations still validate their permitted ranges. Maximum schema object depth is three when counting the root object as one. Arrays, nulls, URLs, source paths, arbitrary attachments and embedded dictionaries are not accepted.

The advisory name is display-only and MUST be escaped when displayed. The user or server selects a separate safe output destination; the name never determines an extraction path, replacement target or shell argument. Omitting it is preferred for privacy. Timestamps, absolute paths and runtime receipts belong outside the portable format.

A `raw` manifest allows only RAW chunk records. A `zstd` manifest allows ZSTD or RAW fallback records. It does not require at least one compressed chunk.

## 5. Chunk record: 96-byte header followed by payload

Exactly K records follow. For record i, `0 <= i < K`:

| Relative offset | Bytes | Field | Interpretation |
|---:|---:|---|---|
| 0–3 | 4 | magic | Hex `5a 52 43 4b`, ASCII `ZRCK` |
| 4–5 | 2 | header_bytes | u16, exactly 96 |
| 6 | 1 | codec | u8: 0 RAW, 1 ZSTD; all others rejected |
| 7 | 1 | flags | Exactly 0 |
| 8–15 | 8 | index | u64, exactly i |
| 16–23 | 8 | raw_offset | u64, exactly i*C |
| 24–27 | 4 | raw_bytes | u32, R |
| 28–31 | 4 | stored_bytes | u32, S |
| 32–63 | 32 | raw_sha256 | SHA-256 of this chunk's exact decoded R bytes |
| 64–95 | 32 | stored_sha256 | SHA-256 of the following exact S payload bytes |

For every nonfinal record R MUST equal C. For the final record R MUST equal `N - i*C`. R is positive. Zero-length records, gaps, overlaps, repeated indexes and out-of-order records are invalid. An empty file has no record.

For RAW, S MUST equal R and payload bytes are the original chunk bytes. Both chunk digest fields therefore MUST be equal and match the payload.

For ZSTD, `0 < S < R` is required. The payload is **exactly one** ordinary Zstandard frame as specified by RFC 8878 [F2], with a declared frame content size equal to R, content checksum present and checked, Dictionary_ID_Flag equal to zero, and decoded window at most 16 MiB. Reject skippable frames, concatenated frames, trailing payload bytes, unknown/reserved frame bits, incomplete frames and external dictionary dependence. The decoder is initialized without dictionaries or prior-chunk history and MUST consume exactly S bytes and emit exactly R bytes.

The encoder uses RAW whenever its complete Zstd frame is not strictly shorter than R; the fixed chunk-header cost is identical. This makes effective v1 stored payload size at most 16 MiB, despite the parser's preliminary 32 MiB hard ceiling. Do not enlarge a decoded buffer from a malicious Zstd declaration; enforce limits before and during decoding. No unverified extra output byte reaches the destination.

## 6. Rolling commitment and terminal: 160 bytes

Let H denote SHA-256 and `||` byte concatenation. Domain strings below are exact ASCII bytes with **one final NUL byte**, no quotes or newline:

- D0 = `ZREv1-chain-start\0`
- D1 = `ZREv1-chain-step\0`
- DT = `ZREv1-terminal\0`

Compute `Q0 = H(D0 || full_128_byte_header || exact_manifest_bytes)`.

For each record, compute `Q(i+1) = H(D1 || Q(i) || exact_96_byte_chunk_header || exact_stored_payload)`.

Only the current 32-byte Q and streaming hash state are required. No list of chunk hashes or offsets is accumulated in memory. Independently maintain the decoded whole-file SHA-256, decoded byte count, stored payload byte count and current stream offset.

After K records, the following terminal is mandatory:

| Relative offset | Bytes | Field | Required interpretation |
|---:|---:|---|---|
| 0–7 | 8 | magic | Hex `5a 52 45 45 4e 44 00 0a`, literal `ZREEND\0\n` |
| 8–11 | 4 | terminal_bytes | u32, exactly 160 |
| 12–15 | 4 | flags | u32, exactly 0 |
| 16–23 | 8 | chunk_count | u64, exactly K and observed count |
| 24–31 | 8 | original_bytes | u64, exactly N and observed decoded total |
| 32–39 | 8 | stored_payload_bytes | u64, exactly the sum of all S values |
| 40–47 | 8 | bytes_before_terminal | u64, exactly `128 + M + 96*K + sum(S)` |
| 48–79 | 32 | original_sha256 | Equal to header digest and observed decoded whole-file digest |
| 80–111 | 32 | chain_sha256 | Exactly Q(K) |
| 112–127 | 16 | reserved | All zero |
| 128–159 | 32 | terminal_sha256 | `H(DT || terminal_bytes[0:128])` |

`[0:128]` means the first 128 terminal bytes, excluding its final digest. The rolling commitment includes the entire header, manifest, ordered chunk headers and stored payloads. The terminal checksum covers all terminal fields including that commitment. There is no self-reference and no omitted metadata byte.

The terminal MUST be followed immediately by EOF. One extra byte, whitespace, another terminal or another container is invalid. For `.zre.age`, success additionally requires the official age decoder's successful terminal authentication and complete encrypted-input consumption. A valid inner terminal alone is insufficient.

## 7. Decoder state machine and output publication

Read a bounded fixed header; validate version, constants, lengths, arithmetic and job quotas before allocating the manifest or scheduling output. Parse/verify the canonical manifest and initialize the rolling commitment. For each expected record, validate its header, read only its bounded payload, check stored digest, decode within R/window/memory limits, check raw digest, update counters/commitment and write into a private quarantine destination. A decoder may buffer one encoded and one decoded chunk; it MUST NOT buffer the full file or allocate an array proportional to K.

Check terminal fields, terminal hash, whole-file identity, strict EOF and, where applicable, outer age completion. Only then atomically publish the restored file. Until then it is not an adopted artifact, previewable asset or browser download. Failure/cancellation removes or safely quarantines incomplete output under the existing job owner; it never replaces an original. Do not guarantee recoverability of an incomplete `.zre`.

Required failures include unsupported version/codec, invalid or noncanonical manifest, nonzero reserved data, invalid counts/lengths, overflow, resource refusal, truncation, frame mismatch, digest mismatch, unexpected EOF/trailing data, source mutation, cancellation and outer authentication failure. Distinguish `unsupported` from corrupted where determinable; neither silently falls back. Restoring a ZIP payload creates the exact ZIP file and ends there.

Internal encoding checkpoints may retain fully verified chunks through the existing job system, but are not a portable resume protocol. Before reuse, revalidate source/spec identity and chunk contents. Final output must satisfy this complete specification. A failed encrypted attempt starts a fresh age envelope; it never appends to an old encrypted stream.

## 8. Versioning and research extensions

A v1.0 decoder accepts only major=1, minor=0 and zero flags/reserved bytes. It MUST reject future minors rather than guess how they work. New decoders retain golden v1.0 fixtures; released IDs and inverse semantics are never reassigned. Encoder library versions may change compression bytes while preserving the frame contract; a decoder does not require the original encoder version.

The export profile `adaptive-pcm/v1` (`11-profile-adaptive-pcm-v1.md`) is not a v1 extension: its file starts with its own 34-byte prefix and carries an unchanged v1.0 container of its stream, so a v1.0 reader refuses it at the magic (`FORMAT_UNSUPPORTED` / `magic`) and no v1 rule, codec id or golden vector changed. LZ4, typed payloads, per-chunk transforms, zeta tables, dictionary-trained Zstd and experimental model parameters remain benchmark/research outputs. They MUST NOT be encoded under v1 production codec IDs. A future extension requires a new reviewed format version, capability rules and independent restoration fixtures. The research dictionary budget remains 8 MiB per admitted experiment; this is **not** permission to embed or load a dictionary in v1.0.

## 9. Golden fixture recipes and rejection corpus

These are logical recipes, not fabricated computed hashes. Implementation must generate their exact digests and canonical bytes using an independent small reference encoder, retain the binaries and expected values, and validate the production decoder against them.

1. **Empty RAW:** source has zero bytes; C=4 MiB; K=0; manifest codec=`raw`, encoder name=`fixture`, version=`1`, advisory name omitted. Compute the empty source digest, canonical manifest and header. Q(K)=Q0. Terminal stored payload bytes=0 and bytes_before_terminal=`128+M`. Complete file length is `288+M`.
2. **Three-byte RAW:** source bytes hex `00 61 ff`; same settings; K=1; chunk index/offset=0, R=S=3, codec=0, chunk hashes computed from those three bytes. Terminal stored payload bytes=3; bytes_before_terminal=`227+M`; complete length=`387+M`.
3. **Boundary:** deterministic source of C+1 bytes and C chosen as 4 for this fixture. Source bytes hex `00 01 02 03 04`; two RAW records with lengths 4 and 1, offsets 0 and 4. Record exact independent expected bytes and rolling states.
4. **Compressed:** source is exactly 4,096 zero bytes. A separately pinned level-3 reference Zstd encoder produces one checksum-bearing, dictionary-free frame from those bytes. Verify the frame is strictly shorter, set exact sizes/digests, retain its emitted bytes. Do not require another encoder version to emit the same compressed frame; require correct decoding.

For rejection fixtures mutate each fixed field, each digest domain, metadata ordering/duplication, chunk order/count/offset, Zstd window/content-size/dictionary flags, terminal fields and EOF. Include zero-length chunks, extra frames, oversized declarations, truncated records, invalid Unicode and correct-looking but inconsistent totals. Recompute corruption hashes on selected malformed fixtures so validation must reject the semantic defect rather than stopping only at a checksum failure.

## 10. References

- **F1:** RFC 8785, JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785.html .
- **F2:** RFC 8878, Zstandard format: https://www.rfc-editor.org/rfc/rfc8878.html .

The ZRE layout, limits and checksum composition above are project-specific framing decisions. They are not an encryption primitive or a claim of mathematical compression novelty.
