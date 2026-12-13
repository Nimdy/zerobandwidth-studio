# ZRE profile `adaptive-pcm/v1`: normative format contract

Status: **implemented, opt-in, admitted per installation by an explicit operator decision**. This document is the
authority for the profile's bytes. It does **not** extend ZRE container v1.0 (`05-container-format-v1.md`): the v1
codec allowlist (`raw/v1`, `zstd/v1`), the v1 manifest codec set (`raw`, `zstd`) and every v1 reader are unchanged.
MUST/MUST NOT are interoperability requirements. Integers are unsigned little-endian unless a field says signed.
Offsets are zero-based.

- TypeScript reference: `lib/riemann/profiles/adaptive-pcm.ts` (encoder and decoder; the candidate transforms are
  `lib/riemann/benchmarks/{adaptive,sample-transforms,lifting,modular,basic-transforms,words}.ts` and
  `lib/riemann/adapters/pcm-wav.ts`, imported unchanged).
- Independent decoder: `scripts/riemann/reference/zre_reference.py` (`profile-verify`, `profile-verify-batch`,
  `profile-decode`), written from this document and sharing no code with the TypeScript.
- Golden vectors: `tests/fixtures/riemann/zre-adaptive-pcm-v1/` (`*.zrap` + `*.json`), recipes in
  `tests/riemann-adaptive-pcm-golden.mjs`; both decoders must verify every one.
- A faster implementation (e.g. P14 native code) conforms when it reproduces the **adaptive stream** bytes of every
  golden vector exactly (`stream_sha256`) for the recorded candidate, and decodes every vector to `source_sha256`.

## 1. Identity and scope

| Field | Value |
|---|---|
| Profile identifier (API, records) | `adaptive-pcm/v1` |
| Wire identifier | the 34-byte prefix of §3 (transform id `research:adaptive.v1/pcm`) |
| File extension | `.zrap` |
| Qualified by | H-CMP-2 v1 (frozen rule `evaluateHCmp2`), candidate arm `research:adaptive.v1/pcm+zstd/v1@3` |
| Data class | `pcm-wav`: a whole file that is an in-profile PCM WAV (§5.3) |
| Source size | at most the admission's `maxInputBytes`, never above 16,777,216 bytes (16 MiB) |
| Inner codec | ZRE v1.0, manifest codec `zstd`, level 3 when encoding (RAW chunk fallback as v1 allows) |
| Encryption | not offered with this profile in this release (an export with an envelope is refused) |

Caveats every admission acknowledges: encoding costs about 12× plain zstd level 3 (development measurement); the
qualification corpus is 9 held-out real PCM WAV files on one host; FLAC is a meaningful competing baseline and is not
part of the qualification; it is **not a general codec** and the `raw/v1` / `zstd/v1` defaults are unchanged.

These caveats are part of the profile's frozen identity and stay as acknowledged. **Current evidence** comes from the
fresh held-out H-CMP-3 run `978d9206` (P16-T05), on 11 files:
- size is 0.756 of zstd level 3, smaller on all 11;
- with the native sample kernel (linux/arm64), encoding costs about 1.8× zstd L3 and decoding 1.5× (7.2× and 3.4× with
  the TypeScript reference);
- FLAC is smaller (this profile is 1.205× FLAC-5, 1.275× FLAC-8) but slower.

The Exports view shows this from `lib/riemann/profiles/adaptive-pcm-evidence.ts`.

## 2. Why the bytes are exactly the measured bytes

A profile file is byte-for-byte the artifact the H-CMP-2 harness produced for its candidate arm (research envelope +
one complete v1 container of the adaptive stream). Nothing is added, so the qualification's sizes describe these files
exactly. In particular the file carries **no digest of the restored bytes**: adding one would have changed the size the
rule measured (the worst file had 26 bytes of allowance left). Integrity holds by determinism: the inner container
proves the stream bit for bit (05 §6), and the stream determines the output through the exact inverses below. The
export record stores the source SHA-256, and a restore is published only when the restored bytes equal it.

## 3. File layout

`prefix (34 bytes) || inner (one complete ZRE v1.0 container) || EOF`

| Offset | Bytes | Field | Requirement |
|---:|---:|---|---|
| 0–7 | 8 | magic | `5a 52 52 54 76 31 0d 0a` (`ZRRTv1\r\n`) |
| 8–9 | 2 | id_length | u16, exactly 24 |
| 10–33 | 24 | transform id | ASCII `research:adaptive.v1/pcm` exactly |
| 34– | rest | inner | one ZRE v1.0 container (05), verified by every 05 rule, strict EOF |

Prefix refusals, in this order, comparing byte by byte up to `min(length, 34)`:

1. a byte in 0–7 differs → `FORMAT_UNSUPPORTED` / `profile_magic`;
2. a byte in 8–33 differs → `FORMAT_UNSUPPORTED` / `profile_identifier` (another research envelope is not this profile);
3. the file ends before byte 34 → `INTEGRITY_FAILED` / `truncated`.

Inner container: every 05 refusal applies with its own code and reason. The decoder's quota for the inner original
(the stream) is `S_max = profileStreamBound(16 MiB)` (§4) unless the job admits less. The inner manifest's codec MUST be
`zstd`, else `INTEGRITY_FAILED` / `profile_inner_codec`. The inner container's `original` is the **adaptive stream**,
not the restored file.

## 4. Size bounds

For an N-byte source the stream is at most `N + 384 + ceil(N / 256)` bytes (the 6-byte header, the 1-byte adapter mode,
12 bytes of WAV offsets, and the modular side information: 14 bytes plus at most `(C²+C)·W` bytes per 4,096 frames of
`C·W` bytes each, so less than `9N/4096 + 288` bytes). The file is at most `34 + 288 + M + 96·K + S` (05 §2 with the
stream for N). The restored file is never longer than `S − 6`, so a restore admits `S − 6` as its output bound.

## 5. The adaptive stream S (inner container's original)

| Offset | Bytes | Field | Requirement |
|---:|---:|---|---|
| 0 | 1 | version | exactly 1 |
| 1 | 1 | candidate | 0 `zstd`, 1 `shuffle`, 2 `delta`, 3 `lifting`, 4 `modular` |
| 2–5 | 4 | sampled_bytes | u32; at most 262,144; after decoding MUST equal `min(restored length, 262144)` |
| 6– | rest | body | the candidate's stream (§5.1–§5.4) |

Stream refusals (all `INTEGRITY_FAILED`), in this order: length < 6 or version ≠ 1 → `adaptive_header`; candidate ≥ 5 →
`adaptive_candidate`; sampled_bytes > 262,144 → `adaptive_budget`; the candidate's own refusals (below); after the
candidate inverse, sampled_bytes ≠ `min(restored length, 262144)` → `adaptive_sampled_bytes`.

A decoder accepts every candidate regardless of whether the selector would have chosen it. A **conforming encoder**
chooses by the frozen selector (§6) and nothing else.

### 5.1 Candidate 0 `zstd`

Body = the original bytes.

### 5.2 Candidate 1 `shuffle` (byte shuffle, element width 2)

With `n = floor(L/2)` for body length L: original byte `2i+b` = body byte `b·n + i` for `i < n`, `b ∈ {0,1}`; a final odd
byte is copied unchanged.

### 5.3 Candidates 2–4: the PCM WAV adapter

Body = `u8 mode || rest`. Empty body → `adapter_stream_empty`. Mode 0 (OPAQUE): the original is `rest` unchanged (the
encoder's path for a file that is not an in-profile WAV). Mode 1 (ADAPTED): `rest` is

`u32 data_offset || u32 data_bytes || u32 t_bytes || P (data_offset bytes) || T (t_bytes) || X (the remainder)`

and the original is `P || inverse(T) || X`. Any other mode → `adapter_stream_mode`. Refusals: `rest` shorter than 12 →
`wav_body_truncated`; `12 + data_offset + t_bytes > len(rest)` → `wav_body_bounds`; the WAV walk below of `P` with
`total = data_offset + data_bytes + len(X)` not in profile, or its data chunk not at exactly `data_offset` with size
`data_bytes` → `wav_body_header`; `len(inverse(T)) ≠ data_bytes` → `wav_body_samples`.

**WAV walk** (bytes B of a file of `total` bytes; *prefix mode* when `total ≠ len(B)`). Not in profile when any holds:
`total > 67,108,864`; `len(B) < 12`; B[0..3] ≠ `RIFF` or B[8..11] ≠ `WAVE`; `riffEnd = 8 + u32(B[4..7]) > total`. Walk
chunks from offset 12 while `o < riffEnd`: refuse at the 1,025th chunk, when `o + 8 > riffEnd` or `o + 8 > len(B)`, or
when `o + 8 + size > riffEnd`. A `fmt ` chunk: refuse a second one, size < 16, size > 1,024, or content beyond
`len(B)`; read `tag u16, channels u16, rate u32, byteRate u32, blockAlign u16, bits u16`; tag 0xFFFE requires size ≥ 40,
cbSize ≥ 22, validBits = bits and the PCM sub-format GUID `01000000-0000-1000-8000-00aa00389b71` (stored
`01 00 00 00 00 00 10 00 80 00 00 aa 00 38 9b 71`); any other tag than 1 or 0xFFFE refuses. A `data` chunk: refuse a
second one or one before `fmt `; record `(o + 8, size)`; in prefix mode stop walking. Next `o = o + 8 + size +
(size & 1)`. After the walk: refuse without `fmt ` or `data`; bits ∉ {16, 24, 32}; channels ∉ 1..8;
`blockAlign ≠ channels·bits/8`; `byteRate ≠ rate·blockAlign`.

### 5.4 The sample pipeline inverse (T → data bytes)

Width `W = bits/8` bytes, `k = 8W` bits, `C` channels, frame `F = W·C` bytes. Words are k-bit two's-complement, stored
little-endian; all arithmetic is exact integer arithmetic reduced modulo 2^k into `[−2^(k−1), 2^(k−1))` ("wrap").
Floor division is mathematical floor (toward −∞).

Stages per candidate (all with the byte-plane layout):

| Candidate | inter-channel | predictor |
|---|---|---|
| 2 `delta` | none | delta |
| 3 `lifting` | none | LeGall 5/3, 4 levels |
| 4 `modular` | unit affine map per 4,096-frame block | delta |

1. **Side information** (candidate 4 only). Header of 14 bytes: `u8 version = 1 | u8 W | u8 C | u32 frames |
   u32 block = 4096 | 3 zero bytes`. Fewer than 14 bytes → `modular_truncated`; any other version, W ∉ {2,3,4},
   C ∉ 1..8, block ≠ 4096, nonzero reserved, or W/C differing from the WAV header → `modular_header`. Side length
   `Z = 14 + ceil(frames/4096)·(C²+C)·W`. Require `Z + frames·F ≤ len(T)` and `len(T) − Z − frames·F < F`, else
   `sample_stream_length`. Without side information `frames = floor(len(T)/F)` and `Z = 0`.
2. **Planes.** The region `T[Z, Z + frames·F)` holds channel c's words at `[c·frames·W, (c+1)·frames·W)` as W byte
   planes: byte b of word i is at `c·frames·W + b·frames + i`.
3. **Predictor inverse.** delta: `x[0] = r[0]`, `x[i] = wrap(r[i] + x[i−1])`. LeGall 5/3, J = 4 levels, Mallat order
   `[s_J, d_J, …, d_1]`: band lengths `n_0 = n`, `n_{j+1} = ceil(n_j / 2)` while `j < J` and `n_j ≥ 2`; undo levels from
   the deepest: with `s` (`ns` samples) and `d` (`nd = n − ns`), first the even samples
   `x[2i] = s[i]` if `nd = 0`, else `wrap(s[i] − floor((dl + dr + 2)/4))` with `dl = d[i−1]` (`d[0]` when i = 0) and
   `dr = d[i]` (`d[nd−1]` when i = nd); then the odd samples `x[2i+1] = wrap(d[i] + floor((x[2i] + right)/2))` with
   `right = x[2i+2]` when `2i+2 < n`, else `x[2i]`. A band of length 0 or 1 is unchanged.
4. **Affine inverse** (candidate 4, after the delta inverse). Block b covers frames `[4096b, min(frames, 4096b+4096))`;
   its parameters follow the header in block order: C·C matrix entries row-major then C offsets, each a k-bit signed
   word. The map was `y = M·x + o (mod 2^k)`. `det(M)` MUST be odd (a unit of Z/2^k) else `modular_non_unit`; then
   `x = M⁻¹·(y − o) (mod 2^k)`.
5. **Interleave** frame f, channel c at byte `(f·C + c)·W`, then append `T[Z + frames·F, end)` unchanged (a partial
   final frame).

## 6. The conforming encoder (frozen selector, H-CMP-2 v1)

Read exactly `w = min(N, 262144)` bytes from the start of the source. If that window parses as an in-profile PCM WAV
in prefix mode (§5.3, total = N) and contains at least one whole frame of its data chunk, the sample is the whole
frames of data inside the window; otherwise the sample is the window itself and candidates 2–4 are ineligible. For
each eligible candidate apply its forward transform to the sample (candidate 0: none; 1: the shuffle; 2–4: the
sample pipeline of §5.4 forward, without the adapter framing) and compress the result with one dictionary-free,
checksum-bearing Zstd level-3 frame; the estimate is the frame length, or the input length when the frame is not
smaller (0 for an empty input). The lowest estimate wins; ties go to the lower index. Record `sampled_bytes = w`.
Transform the **whole** source with the winner (candidates 2–4 store a non-WAV source in mode 0), and store the stream
in a ZRE v1.0 container, codec `zstd`, level 3, at the admission's chunk target (the qualification used 4,194,304),
encoder name `zerobandwidth-zre`, version `1.0.0`.

The Zstd library version may change the compressed frames and, at a tie or a near-tie, the selection; that changes no
decoder rule. A conformance test of another implementation therefore compares the stream for the **recorded**
candidate (`apply(source, candidate)`), not the compressed bytes.

## 7. Readers that do not know the profile

A ZRE v1.0 reader (the production decoder `decodeZre`/`inspectZre`, `scripts/riemann/offline/zre.mjs`, the Python
reference `verify`) refuses a profile file at its first eight bytes with `FORMAT_UNSUPPORTED` / `magic`, before it
allocates a manifest or emits any output byte; the offline CLI exits 4 and creates no output file. No v1 rule was
changed to achieve this: the profile's magic is simply not the v1 magic.

## 8. Versioning

`adaptive-pcm/v1` is frozen: its prefix, candidate set and order, window, tie rule, transforms and refusal reasons are
never reassigned. A change is a new profile identifier with its own wire identifier, qualification, admission and
golden vectors; v1 decoding stays supported so old artifacts keep restoring after an admission is retired.

## 9. Admission (operator decision, not a format rule)

The profile is selectable for new exports only while an operator `admit_profile` decision is current on the
installation (06 §5, `POST /api/riemann/decisions`), and only for an eligible source. An admission cites a completed
H-CMP-2 v1 qualification Run whose report verifies now and whose frozen rule says `supported` on `held_out`; it records
the scope (data class, `maxInputBytes`, codec, chunk target), the acknowledged caveats, the operator label and the
rationale. `retire_profile` stops new exports; every existing profile artifact still restores.
