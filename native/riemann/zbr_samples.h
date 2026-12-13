/*
 * zbr_samples — native kernel for the Riemann RESEARCH sample pipeline (P14-T02/T03).
 *
 * A byte-identical implementation of lib/riemann/benchmarks/sample-transforms.ts (forwardSamples / inverseSamples)
 * with its stages from lifting.ts (delta, LeGall 5/3) and modular.ts (per-block unit affine map over Z/2^k). The
 * TypeScript module is the REFERENCE: this kernel defines no format of its own, and every output must equal the
 * reference bit for bit (tests/riemann-native.test.mjs checks golden vectors and seeded fuzz).
 *
 * Stable ABI (version ZBR_ABI_VERSION):
 *  - Pure functions over caller-owned buffers. No global state, no threads, no I/O, no allocation except the
 *    bounded working arrays released before return (at most 3 x 4 bytes per input sample word plus one band).
 *  - The caller sizes the output with zbr_*_size, allocates exactly that many bytes and passes the capacity; the
 *    kernel writes every output byte (no uninitialized byte can leak) or returns an error and the output is
 *    unspecified. Input buffers are never written.
 *  - Errors are return codes, never aborts. Any non-zero code means "use the reference": the TypeScript caller
 *    falls back to the reference implementation, which raises the reference's own typed error when the input is
 *    invalid. The kernel therefore never decides what an error means.
 *  - Inputs are bounded (ZBR_MAX_INPUT_BYTES); a larger input is refused (ZBR_E_LIMIT) before any allocation.
 *  - Cancellation is per call: one call is bounded by its input size and runs to completion on the calling thread.
 */
#ifndef ZBR_SAMPLES_H
#define ZBR_SAMPLES_H

#include <stddef.h>
#include <stdint.h>

#define ZBR_ABI_VERSION 1u
/* The research adapter's input bound (ADAPTER_MAX_INPUT_BYTES, 64 MiB). */
#define ZBR_MAX_INPUT_BYTES (64u * 1024u * 1024u)
#define ZBR_MODULAR_BLOCK_FRAMES 4096u
#define ZBR_MODULAR_HEADER_BYTES 14u
#define ZBR_MAX_CHANNELS 8u

enum {
  ZBR_OK = 0,
  ZBR_E_ABI = 1,        /* spec->abi differs from ZBR_ABI_VERSION */
  ZBR_E_SPEC = 2,       /* width, channels, stage or levels outside the reference's checkSpec */
  ZBR_E_LIMIT = 3,      /* input larger than ZBR_MAX_INPUT_BYTES */
  ZBR_E_CAPACITY = 4,   /* output capacity differs from the required size */
  ZBR_E_STREAM = 5,     /* the stream is not one the reference would decode (header, length, non-unit map) */
  ZBR_E_NOMEM = 6       /* working memory could not be allocated */
};

enum { ZBR_INTER_NONE = 0, ZBR_INTER_MODMAT = 1 };
enum { ZBR_PRED_NONE = 0, ZBR_PRED_DELTA = 1, ZBR_PRED_LIFT53 = 2 };
enum { ZBR_LAYOUT_WORDS = 0, ZBR_LAYOUT_PLANES = 1 };

typedef struct {
  uint32_t abi;       /* must be ZBR_ABI_VERSION */
  uint32_t width;     /* bytes per sample word: 2, 3 or 4 */
  uint32_t channels;  /* 1..8 */
  uint32_t inter;     /* ZBR_INTER_* */
  uint32_t predictor; /* ZBR_PRED_* */
  uint32_t levels;    /* 1..16 (lifting levels; ignored otherwise but still checked, as the reference does) */
  uint32_t layout;    /* ZBR_LAYOUT_* */
} zbr_spec;

uint32_t zbr_abi_version(void);

/* Output size of zbr_forward for in_len input bytes; returns an error code, size in *out_len. */
int zbr_forward_size(const zbr_spec *spec, size_t in_len, size_t *out_len);
int zbr_forward(const zbr_spec *spec, const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap);

/* Output size of zbr_inverse for a stream (reads the modular header when inter is modmat). */
int zbr_inverse_size(const zbr_spec *spec, const uint8_t *in, size_t in_len, size_t *out_len);
int zbr_inverse(const zbr_spec *spec, const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap);

#endif
