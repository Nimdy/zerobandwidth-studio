# Forensic qualification-index canonical identity

Version: **`forensic-index-canonical/v1`**.

This format hashes the complete, validated qualification-event index: its schema,
index version, canonicalization version, required-event list, ordered event
records, observations, source references, trace identity and limitations. It is
an **index-only identity format**. It does not replace artifact byte hashes,
receipt identities, experiment specifications, generic forensic JSON, or any
scientific settings. Historical index readers retain their original contracts.

The new index schema/version records `canonicalizationVersion` with the exact
version above inside the hashed object. Its owning execution summary records
`qualificationIndexCanonicalization` and `qualificationIndexSha256`. A consumer
must use the version required by that schema; it must not accept multiple hashes
as alternatives. Adding this metadata creates a new identity, never a rewrite of
a historical failed receipt.

Specifically, the new schemas are `forensic-cuda-qualification-index/v2` and
`forensic-gsplat-qualification-index/v2`, with `indexVersion` respectively
`cuda-qualification-index/v2` and `gsplat-qualification-index/v2`. The owning
report/summary schema is `forensic-candidate-runtime-execution/v3`. The hash covers
the whole index object: `schema`, `indexVersion`, `canonicalizationVersion`,
`parserVersion`, `complete`, `requiredEvents`, `events`, `rawTrace`,
`fullTraceScanned`, and `limitations`, including every nested value. Each event
binds its name/status, timestamp, process identity, observation and provenance.
The summary's digest is outside that index; there is no self-referential hash.

## Bytes and hash

The hash input is this ASCII prefix followed immediately by one encoded value:

```text
forensic-index-canonical/v1\n
```

Here `\n` means **one LF byte (`0a`)**, not two printable characters. The encoded
value uses the rules below, without whitespace or a trailing LF. The complete
input is UTF-8 without a BOM. Its identity is lowercase hexadecimal SHA-256 over
all these bytes, including the prefix. This domain separation is mandatory.

The implementations are `forensics-server/index_canonical.py` and
`lib/forensics/index-canonical.ts`. Their entry points are respectively
`canonical_index_bytes` / `canonical_index_sha256` and
`canonicalIndexBytes` / `canonicalIndexSha256`. Both export
`INDEX_CANONICAL_VERSION`. Neither uses a default JSON serializer to encode
numbers, strings, arrays or objects.

## Value domain

The input is an already validated, in-memory index value. It contains only:

- `null`, encoded `null`; booleans encoded `true` or `false`.
- Unicode scalar strings, encoded as described below.
- Finite IEEE-754 binary64 numbers. Python additionally accepts native integers
  only from −9,007,199,254,740,991 through +9,007,199,254,740,991, exactly.
- Dense arrays/lists, whose element order is significant.
- Plain objects/dictionaries with scalar-string keys. Key insertion order is
  insignificant. Values are not dropped, coerced or replaced.

Depth begins at zero for the root. Every array element or object value increases
depth by one; depth greater than 64 is refused. Cycles are refused. Reusing an
acyclic subtree is allowed and encodes its value at each occurrence.

Python refuses tuples, bytes, sets, decimals, custom objects and subclasses of
the accepted built-ins. TypeScript refuses `undefined`, symbols, bigint, boxed
primitives, dates, maps, sets, proxies, exotic prototypes, sparse arrays, array
extra properties, symbol keys, accessors and nonenumerable data properties.
Ordinary objects with `Object.prototype` or a null prototype are accepted;
arrays must have `Array.prototype`. A getter is never invoked by this encoder.

## Exact numbers: no quantization

The numeric domain is the **actual binary64 value**, not the decimal spelling
that originally produced it. Its sign, significand and exponent determine an
exact rational value. For a nonzero finite value, render that rational as a full
base-ten decimal expansion using integer arithmetic. Powers-of-two denominators
terminate in decimal: `n / 2^k = n * 5^k / 10^k`.

- No exponent notation, rounding, significant-digit limit or quantization.
- Use `-` only for negative values. No leading `+`.
- No leading integer zeros, except the single `0` before a fractional point.
- Remove trailing fractional zeros and a now-empty decimal point.
- Integer-valued floats encode as integers, without `.0`.
- Positive integer zero and positive float zero encode `0`.
- A binary64 negative zero encodes **`-0`**, preserving its IEEE sign.
- NaN and both infinities are refused.

For example:

| In-memory value | Encoded number |
| --- | --- |
| `0`, `0.0` | `0` |
| binary64 `-0.0` | `-0` |
| `1`, `1.0` | `1` |
| `1.5` | `1.5` |
| binary64 `0.1` | `0.1000000000000000055511151231257827021181583404541015625` |
| binary64 `1e20` | `100000000000000000000` |

The smallest positive subnormal and largest finite binary64 values are accepted,
with their complete exact decimals. The corpus pins those long byte strings.
Adjacent distinct binary64 values produce distinct encodings. Zero and negative
zero remain distinct. This is option **A, exact IEEE-value decimal rendering**;
it changes no scientific value or tolerance.

### Native integers and raw JSON limitations

This API is not a raw JSON parser. JavaScript has one binary64 `number` type;
after parsing, it cannot tell an intentional large integer-valued float from an
unsafe integer token that has already been rounded. Python native integers are
arbitrary precision, so the encoder refuses unsafe native integers instead of
silently converting them to floats. For example, Python
`json.loads('100000000000000000000')` is refused, while a binary64 value explicitly
constructed from `1e20` is accepted in both languages.

Similarly, Python's default `json.loads('-0')` creates integer zero and loses a
sign before this API runs; a binary64 negative zero retains its sign. JSON
`1.0` and `1e0` lexemes are not preserved as distinct scientific values. Duplicate
object keys also cannot be recovered after an ordinary JSON parser discards
them. Callers must preserve the existing validated input domain and parser
guards. They must not use this encoder to bless already-rounded unsafe integers
or recover lost lexical information.

The existing diagnostic projection represents unsafe integer metadata, such as
nanosecond counters, as decimal **strings before hashing**. That rule remains in
place. Generic forensic JSON still rejects negative zero; this index encoder's
ability to represent it does not expand any generic protocol admission rule.

## Strings, arrays and objects

Strings begin and end with ASCII `"`. Encode `"` as `\"`, backslash as `\\`, and
U+0000 through U+001F as lowercase, four-digit escapes `\u0000` through `\u001f`.
The short control escapes (`\n`, `\t`, etc.) are never emitted. Every other scalar
is emitted directly as UTF-8, including `/`, U+2028, U+2029 and non-BMP characters.
Unpaired UTF-16 surrogates are refused in either language. Unicode normalization
is not performed: composed `é` and `e` plus U+0301 have different identities.

Arrays encode as `[` + comma-separated encoded elements + `]`. Objects encode as
`{` + comma-separated quoted-key `:` encoded-value pairs + `}`. Sort object keys
lexicographically by their **unescaped UTF-8 bytes**, comparing unsigned bytes;
a shorter equal prefix sorts first. Do not use JavaScript's UTF-16 default sort,
locale collation, numeric-key enumeration, or escaped-string ordering. Booleans,
null, numbers and quoted strings never share a representation.

## Verification and historical evidence

`tests/fixtures/forensic-index-canonical-v1.json` is one shared fixed corpus.
Float inputs carry exact binary64 bits so language parsers cannot accidentally
erase their sign or change their native type. Structural fixtures carry JSON
text only within the agreed input domain. Each successful fixture pins the full
canonical text, byte hex and SHA-256. Expected numeric decimals were generated
independently with `Decimal.from_float` and fixed-point formatting, not either
production encoder. It includes the real gsplat projection, depth, centroid,
alpha and gradient examples alongside signed zero, extrema and string controls.

`tests/forensic-index-canonical.test.mjs` runs both actual implementations,
compares every byte and digest, and checks 256 deterministic finite bit patterns
against the independent decimal oracle. It also reaches invalid-container and
precision refusals, tests adjacent-number/type collisions, and demonstrates
that signed-zero loss, default JSON number rendering and UTF-16 key sorting each
break corpus identities.

This format permits offline recomputation of an index identity from preserved
science. It does not by itself adopt outputs, change a failed receipt, qualify a
runtime, or authorize another GPU execution. Those steps belong to the existing
receipt and qualification owners, with old artifacts, hashes and rejection
evidence preserved.
