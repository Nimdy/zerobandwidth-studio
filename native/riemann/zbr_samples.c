/*
 * zbr_samples — see zbr_samples.h. Every function below mirrors one function of the TypeScript reference; the
 * reference's name is given in each comment. Arithmetic is exact integer arithmetic modulo 2^k (k = 8·width), as in
 * lib/riemann/benchmarks/words.ts: wrap() keeps the low k bits and sign-extends, and Math.imul is the low 32 bits of
 * a product. Two places use a floor of a quotient; both are computed exactly as the reference computes them.
 */
#include "zbr_samples.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

uint32_t zbr_abi_version(void) { return ZBR_ABI_VERSION; }

/* words.ts wrap(): x reduced modulo 2^k into the signed range. Only the low 32 bits of x matter (ToInt32). */
static inline int32_t wrapw(int64_t x, uint32_t w) {
  uint32_t u = (uint32_t)(uint64_t)x;
  if (w == 4) return (int32_t)u;
  if (w == 2) return (int32_t)(int16_t)(uint16_t)u;
  return (int32_t)(u << 8) >> 8;
}

/* Math.imul */
static inline int32_t imul32(int32_t a, int32_t b) { return (int32_t)((uint32_t)a * (uint32_t)b); }

static inline int32_t read_word(const uint8_t *p, uint32_t w) {
  if (w == 2) return (int32_t)(int16_t)(uint16_t)(p[0] | (p[1] << 8));
  if (w == 3) return (int32_t)((uint32_t)(p[0] | (p[1] << 8) | (p[2] << 16)) << 8) >> 8;
  return (int32_t)((uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24));
}

static inline uint32_t read_u32(const uint8_t *p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static inline void write_u32(uint8_t *p, uint32_t v) {
  p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); p[2] = (uint8_t)(v >> 16); p[3] = (uint8_t)(v >> 24);
}

static inline void write_word(uint8_t *p, int32_t v, uint32_t w) {
  uint32_t u = (uint32_t)v;
  p[0] = (uint8_t)u; p[1] = (uint8_t)(u >> 8);
  if (w >= 3) p[2] = (uint8_t)(u >> 16);
  if (w == 4) p[3] = (uint8_t)(u >> 24);
}

/* sample-transforms.ts checkSpec */
static int check_spec(const zbr_spec *s) {
  if (!s || s->abi != ZBR_ABI_VERSION) return ZBR_E_ABI;
  if ((s->width != 2 && s->width != 3 && s->width != 4) || s->channels < 1 || s->channels > ZBR_MAX_CHANNELS
      || s->inter > ZBR_INTER_MODMAT || s->predictor > ZBR_PRED_LIFT53 || s->layout > ZBR_LAYOUT_PLANES
      || s->levels < 1 || s->levels > 16) return ZBR_E_SPEC;
  return ZBR_OK;
}

/* modular.ts modularSideBytes */
static uint64_t modular_side_bytes(uint64_t frames, uint32_t c, uint32_t w) {
  uint64_t blocks = (frames + ZBR_MODULAR_BLOCK_FRAMES - 1) / ZBR_MODULAR_BLOCK_FRAMES;
  return ZBR_MODULAR_HEADER_BYTES + blocks * (uint64_t)(c * c + c) * w;
}

/* ---- predictors (lifting.ts) ---- */

/* deltaForward, in place (from the end, so every source is still unmodified when read). */
static void delta_forward(int32_t *x, size_t n, uint32_t w) {
  for (size_t i = n; i-- > 1;) x[i] = wrapw((int64_t)x[i] - x[i - 1], w);
}

static void delta_inverse(int32_t *x, size_t n, uint32_t w) {
  for (size_t i = 1; i < n; i++) x[i] = wrapw((int64_t)x[i] + x[i - 1], w);
}

/* bandLengths: [n, ceil(n/2), ...] while fewer than levels+1 entries and the last is >= 2. Returns the count. */
static size_t band_lengths(size_t n, uint32_t levels, size_t *lengths) {
  size_t count = 1;
  lengths[0] = n;
  while (count <= levels && lengths[count - 1] >= 2) { lengths[count] = (lengths[count - 1] + 1) / 2; count++; }
  return count;
}

/* predictor(): floor((left + right) / 2) of two int32 values (exact; arithmetic shift is floor division by 2). */
static inline int64_t lift_predict(const int32_t *x, size_t n, size_t i) {
  int64_t left = x[2 * i];
  int64_t right = 2 * i + 2 < n ? x[2 * i + 2] : left;
  return (left + right) >> 1;
}

/* updater(): floor((dl + dr + 2) / 4). */
static inline int64_t lift_update(const int32_t *d, size_t nd, size_t i) {
  int64_t dl = i > 0 ? d[i - 1] : d[0];
  int64_t dr = i < nd ? d[i] : d[nd - 1];
  return (dl + dr + 2) >> 2;
}

/*
 * lift53Forward in place on x (n samples), Mallat order [s_J, d_J, ..., d_1]. `cur` and `s` are scratch arrays of
 * n and ceil(n/2) samples.
 */
static void lift53_forward(int32_t *x, size_t n, uint32_t levels, uint32_t w, int32_t *cur, int32_t *s) {
  size_t lengths[18];
  size_t count = band_lengths(n, levels, lengths);
  if (count == 1) return; /* the reference returns a copy of x */
  memcpy(cur, x, n * sizeof(int32_t));
  for (size_t l = 1; l < count; l++) {
    size_t m = lengths[l - 1];
    size_t nd = m >> 1, ns = m - nd;
    int32_t *d = x + lengths[l]; /* d is written straight to its final place in the output */
    for (size_t i = 0; i < nd; i++) d[i] = wrapw((int64_t)cur[2 * i + 1] - lift_predict(cur, m, i), w);
    for (size_t i = 0; i < ns; i++) s[i] = nd == 0 ? cur[2 * i] : wrapw((int64_t)cur[2 * i] + lift_update(d, nd, i), w);
    memcpy(cur, s, ns * sizeof(int32_t));
  }
  memcpy(x, cur, lengths[count - 1] * sizeof(int32_t));
}

/* lift53Inverse in place on c (n coefficients); `cur` and `x2` are scratch arrays of n samples. */
static void lift53_inverse(int32_t *c, size_t n, uint32_t levels, uint32_t w, int32_t *cur, int32_t *x2) {
  size_t lengths[18];
  size_t count = band_lengths(n, levels, lengths);
  if (count == 1) return;
  size_t len = lengths[count - 1];
  memcpy(cur, c, len * sizeof(int32_t));
  for (size_t l = count - 1; l >= 1; l--) {
    const int32_t *d = c + lengths[l];
    size_t nd = lengths[l - 1] - lengths[l], ns = len, m = ns + nd;
    for (size_t i = 0; i < ns; i++) x2[2 * i] = nd == 0 ? cur[i] : wrapw((int64_t)cur[i] - lift_update(d, nd, i), w);
    for (size_t i = 0; i < nd; i++) x2[2 * i + 1] = wrapw((int64_t)d[i] + lift_predict(x2, m, i), w);
    memcpy(cur, x2, m * sizeof(int32_t));
    len = m;
  }
  memcpy(c, cur, n * sizeof(int32_t));
}

/* ---- the modular map (modular.ts) ---- */

typedef struct { int32_t m[ZBR_MAX_CHANNELS][ZBR_MAX_CHANNELS]; } zbr_matrix;

/* candidateMatrices(c): identity; for c >= 2 also lower (-1 below the diagonal) and upper (-1 above). */
static size_t candidate_matrices(uint32_t c, zbr_matrix *out) {
  memset(out, 0, 3 * sizeof(zbr_matrix));
  for (uint32_t i = 0; i < c; i++) for (int k = 0; k < 3; k++) out[k].m[i][i] = 1;
  if (c < 2) return 1;
  for (uint32_t i = 1; i < c; i++) out[1].m[i][i - 1] = -1;
  for (uint32_t i = 0; i + 1 < c; i++) out[2].m[i][i + 1] = -1;
  return 3;
}

/* determinantParity: det(M) mod 2 by elimination over GF(2). */
static int det_parity(const zbr_matrix *mat, uint32_t c) {
  uint8_t a[ZBR_MAX_CHANNELS][ZBR_MAX_CHANNELS];
  for (uint32_t i = 0; i < c; i++) for (uint32_t j = 0; j < c; j++) a[i][j] = (uint8_t)(mat->m[i][j] & 1);
  for (uint32_t col = 0; col < c; col++) {
    int p = -1;
    for (uint32_t r = col; r < c; r++) if (a[r][col]) { p = (int)r; break; }
    if (p < 0) return 0;
    if ((uint32_t)p != col) for (uint32_t k = 0; k < c; k++) { uint8_t t = a[p][k]; a[p][k] = a[col][k]; a[col][k] = t; }
    for (uint32_t r = col + 1; r < c; r++) if (a[r][col]) for (uint32_t k = col; k < c; k++) a[r][k] ^= a[col][k];
  }
  return 1;
}

/* inverseOdd: Newton–Hensel inverse of an odd a modulo 2^32 (then wrapped to k bits). */
static int32_t inverse_odd(int32_t a, uint32_t w) {
  int32_t t = a;
  for (int i = 0; i < 5; i++) t = imul32(t, (int32_t)(2u - (uint32_t)imul32(a, t)));
  return wrapw(t, w);
}

/* inverseMatrix over Z/2^k (Gauss–Jordan with odd pivots). The inverse of a unit matrix is unique, so any exact
 * elimination yields the reference's matrix; this one follows the reference step for step anyway. */
static int inverse_matrix(const zbr_matrix *mat, uint32_t c, uint32_t w, zbr_matrix *inv) {
  if (!det_parity(mat, c)) return ZBR_E_STREAM;
  zbr_matrix a;
  memset(inv, 0, sizeof(*inv));
  for (uint32_t i = 0; i < c; i++) { for (uint32_t j = 0; j < c; j++) a.m[i][j] = wrapw(mat->m[i][j], w); inv->m[i][i] = 1; }
  for (uint32_t col = 0; col < c; col++) {
    int p = -1;
    for (uint32_t r = col; r < c; r++) if (a.m[r][col] & 1) { p = (int)r; break; }
    if (p < 0) return ZBR_E_STREAM;
    if ((uint32_t)p != col) for (uint32_t k = 0; k < c; k++) {
      int32_t t = a.m[p][k]; a.m[p][k] = a.m[col][k]; a.m[col][k] = t;
      t = inv->m[p][k]; inv->m[p][k] = inv->m[col][k]; inv->m[col][k] = t;
    }
    int32_t piv = inverse_odd(a.m[col][col], w);
    for (uint32_t k = 0; k < c; k++) { a.m[col][k] = wrapw(imul32(a.m[col][k], piv), w); inv->m[col][k] = wrapw(imul32(inv->m[col][k], piv), w); }
    for (uint32_t r = 0; r < c; r++) {
      if (r == col || a.m[r][col] == 0) continue;
      int32_t f = a.m[r][col];
      for (uint32_t k = 0; k < c; k++) {
        a.m[r][k] = wrapw((int64_t)a.m[r][k] - imul32(f, a.m[col][k]), w);
        inv->m[r][k] = wrapw((int64_t)inv->m[r][k] - imul32(f, inv->m[col][k]), w);
      }
    }
  }
  return ZBR_OK;
}

/* applyAffine: y = M·x + b (mod 2^k) on frames [start, end) of the channel-major arrays ch[k*frames + f]. */
static void apply_affine(int32_t *ch, size_t frames, uint32_t c, size_t start, size_t end, const zbr_matrix *m, const int32_t *b, uint32_t w) {
  int32_t x[ZBR_MAX_CHANNELS];
  for (size_t f = start; f < end; f++) {
    for (uint32_t j = 0; j < c; j++) x[j] = ch[j * frames + f];
    for (uint32_t i = 0; i < c; i++) {
      int64_t s = b[i];
      for (uint32_t j = 0; j < c; j++) s += imul32(m->m[i][j], x[j]);
      ch[i * frames + f] = wrapw(s, w);
    }
  }
}

/* blockCost: Σ |wrap(M·x)| over the block (exact: at most 4096·8·2^31 < 2^53). */
static uint64_t block_cost(const int32_t *ch, size_t frames, uint32_t c, size_t start, size_t end, const zbr_matrix *m, uint32_t w) {
  uint64_t cost = 0;
  for (size_t f = start; f < end; f++) {
    for (uint32_t i = 0; i < c; i++) {
      int64_t s = 0;
      for (uint32_t j = 0; j < c; j++) s += imul32(m->m[i][j], ch[j * frames + f]);
      int64_t v = wrapw(s, w);
      cost += (uint64_t)(v < 0 ? -v : v);
    }
  }
  return cost;
}

/* modularForward: chooses and applies a unit affine map per block, in place; writes the side information. */
static void modular_forward(int32_t *ch, size_t frames, uint32_t c, uint32_t w, uint8_t *side) {
  zbr_matrix cand[3];
  size_t ncand = candidate_matrices(c, cand);
  for (size_t k = 0; k < ncand; k++) for (uint32_t i = 0; i < c; i++) for (uint32_t j = 0; j < c; j++) cand[k].m[i][j] = wrapw(cand[k].m[i][j], w);
  side[0] = 1; side[1] = (uint8_t)w; side[2] = (uint8_t)c;
  write_u32(side + 3, (uint32_t)frames); write_u32(side + 7, ZBR_MODULAR_BLOCK_FRAMES);
  side[11] = 0; side[12] = 0; side[13] = 0;
  const int32_t zero[ZBR_MAX_CHANNELS] = {0};
  size_t o = ZBR_MODULAR_HEADER_BYTES;
  for (size_t start = 0; start < frames; start += ZBR_MODULAR_BLOCK_FRAMES) {
    size_t end = start + ZBR_MODULAR_BLOCK_FRAMES < frames ? start + ZBR_MODULAR_BLOCK_FRAMES : frames;
    size_t best = 0;
    if (ncand > 1 && c == 2) {
      /* Two channels: the three candidates' costs in one pass (identity, lower, upper), compared in the same order
       * with the same strict "<", so the same candidate wins as in the generic loop below. */
      const int32_t *x0 = ch, *x1 = ch + frames;
      uint64_t ci = 0, cl = 0, cu = 0;
      for (size_t f = start; f < end; f++) {
        int64_t a = x0[f], b = x1[f];
        int64_t lo = wrapw(b - a, w), up = wrapw(a - b, w);
        uint64_t aa = (uint64_t)(a < 0 ? -a : a), ab = (uint64_t)(b < 0 ? -b : b);
        ci += aa + ab;
        cl += aa + (uint64_t)(lo < 0 ? -lo : lo);
        cu += (uint64_t)(up < 0 ? -up : up) + ab;
      }
      uint64_t costs[3] = { ci, cl, cu };
      for (size_t k = 1; k < 3; k++) if (costs[k] < costs[best]) best = k;
    } else if (ncand > 1) {
      uint64_t best_cost = 0;
      for (size_t k = 0; k < ncand; k++) {
        uint64_t cost = block_cost(ch, frames, c, start, end, &cand[k], w);
        if (k == 0 || cost < best_cost) { best_cost = cost; best = k; }
      }
    }
    int32_t offset[ZBR_MAX_CHANNELS];
    int64_t sums[ZBR_MAX_CHANNELS] = {0};
    if (c == 2) {
      /* Two channels: the chosen map and the block sums in one pass (y = M·x, b = 0, exactly as applyAffine). */
      int32_t *x0 = ch + start, *x1 = ch + frames + start;
      const int32_t m00 = cand[best].m[0][0], m01 = cand[best].m[0][1], m10 = cand[best].m[1][0], m11 = cand[best].m[1][1];
      int64_t s0 = 0, s1 = 0;
      for (size_t f = 0; f < end - start; f++) {
        int32_t a = x0[f], b = x1[f];
        int32_t y0 = wrapw((int64_t)imul32(m00, a) + imul32(m01, b), w);
        int32_t y1 = wrapw((int64_t)imul32(m10, a) + imul32(m11, b), w);
        x0[f] = y0; x1[f] = y1; s0 += y0; s1 += y1;
      }
      sums[0] = s0; sums[1] = s1;
    } else {
      apply_affine(ch, frames, c, start, end, &cand[best], zero, w);
      for (uint32_t i = 0; i < c; i++) for (size_t f = start; f < end; f++) sums[i] += ch[i * frames + f];
    }
    for (uint32_t i = 0; i < c; i++) {
      /* wrap(-Math.floor(sum / (end - start))): the same double division and floor as the reference. */
      double q = floor((double)sums[i] / (double)(end - start));
      offset[i] = wrapw((int64_t)(-q), w);
    }
    /* The identity map with offset b: x = wrap(b + x) per channel (applyAffine with M = I). */
    for (uint32_t i = 0; i < c; i++) {
      int32_t *x = ch + (size_t)i * frames;
      const int64_t b = offset[i];
      for (size_t f = start; f < end; f++) x[f] = wrapw(b + x[f], w);
    }
    for (uint32_t i = 0; i < c; i++) for (uint32_t j = 0; j < c; j++) { write_word(side + o, cand[best].m[i][j], w); o += w; }
    for (uint32_t i = 0; i < c; i++) { write_word(side + o, offset[i], w); o += w; }
  }
}

/* modularHeader + the inverseSamples length checks; returns frames and side bytes or ZBR_E_STREAM. */
static int modular_stream_layout(const zbr_spec *s, const uint8_t *in, size_t len, uint64_t *frames, uint64_t *side_bytes) {
  if (len < ZBR_MODULAR_HEADER_BYTES) return ZBR_E_STREAM;
  uint32_t hw = in[1], hc = in[2];
  if (in[0] != 1 || (hw != 2 && hw != 3 && hw != 4) || hc < 1 || hc > ZBR_MAX_CHANNELS || read_u32(in + 7) != ZBR_MODULAR_BLOCK_FRAMES
      || in[11] != 0 || in[12] != 0 || in[13] != 0) return ZBR_E_STREAM;
  if (hw != s->width || hc != s->channels) return ZBR_E_STREAM;
  uint64_t f = read_u32(in + 3);
  uint64_t sb = modular_side_bytes(f, hc, hw);
  uint64_t region = f * s->width * s->channels;
  if (sb + region > len || (uint64_t)len - sb - region >= (uint64_t)s->width * s->channels) return ZBR_E_STREAM;
  *frames = f;
  *side_bytes = sb;
  return ZBR_OK;
}

/* modularInverse: undoes modular_forward in place, refusing a non-unit stored matrix. */
static int modular_inverse(int32_t *ch, size_t frames, uint32_t c, uint32_t w, const uint8_t *side) {
  size_t o = ZBR_MODULAR_HEADER_BYTES;
  for (size_t start = 0; start < frames; start += ZBR_MODULAR_BLOCK_FRAMES) {
    size_t end = start + ZBR_MODULAR_BLOCK_FRAMES < frames ? start + ZBR_MODULAR_BLOCK_FRAMES : frames;
    zbr_matrix m, inv;
    int32_t b[ZBR_MAX_CHANNELS];
    for (uint32_t i = 0; i < c; i++) for (uint32_t j = 0; j < c; j++) { m.m[i][j] = read_word(side + o, w); o += w; }
    for (uint32_t i = 0; i < c; i++) { b[i] = read_word(side + o, w); o += w; }
    if (inverse_matrix(&m, c, w, &inv) != ZBR_OK) return ZBR_E_STREAM;
    int32_t y[ZBR_MAX_CHANNELS];
    for (size_t f = start; f < end; f++) {
      for (uint32_t j = 0; j < c; j++) y[j] = wrapw((int64_t)ch[j * frames + f] - b[j], w);
      for (uint32_t i = 0; i < c; i++) {
        int64_t s = 0;
        for (uint32_t j = 0; j < c; j++) s += imul32(inv.m[i][j], y[j]);
        ch[i * frames + f] = wrapw(s, w);
      }
    }
  }
  return ZBR_OK;
}

/* ---- layout ---- */

/* deinterleave: ch[k*frames + f] = word (f·c + k). Specialised for the common 16-bit case. */
static void deinterleave(const uint8_t *in, size_t frames, uint32_t c, uint32_t w, int32_t *ch) {
  if (w == 2 && c == 1) { for (size_t f = 0; f < frames; f++) ch[f] = (int16_t)(uint16_t)(in[2 * f] | (in[2 * f + 1] << 8)); return; }
  if (w == 2 && c == 2) {
    for (size_t f = 0; f < frames; f++) {
      ch[f] = (int16_t)(uint16_t)(in[4 * f] | (in[4 * f + 1] << 8));
      ch[frames + f] = (int16_t)(uint16_t)(in[4 * f + 2] | (in[4 * f + 3] << 8));
    }
    return;
  }
  for (size_t f = 0; f < frames; f++) for (uint32_t k = 0; k < c; k++) ch[k * frames + f] = read_word(in + (f * c + k) * w, w);
}

static void interleave(const int32_t *ch, size_t frames, uint32_t c, uint32_t w, uint8_t *out) {
  for (size_t f = 0; f < frames; f++) for (uint32_t k = 0; k < c; k++) write_word(out + (f * c + k) * w, ch[k * frames + f], w);
}

/* One channel's words into the region: byte planes (all byte 0s, then all byte 1s, ...) or little-endian words. */
static void store_channel(const int32_t *x, size_t frames, uint32_t w, uint32_t layout, uint8_t *dst) {
  if (layout == ZBR_LAYOUT_WORDS) { for (size_t f = 0; f < frames; f++) write_word(dst + f * w, x[f], w); return; }
  for (uint32_t b = 0; b < w; b++) {
    uint8_t *plane = dst + (size_t)b * frames;
    unsigned shift = 8 * b;
    for (size_t f = 0; f < frames; f++) plane[f] = (uint8_t)((uint32_t)x[f] >> shift);
  }
}

static void load_channel(const uint8_t *src, size_t frames, uint32_t w, uint32_t layout, int32_t *x) {
  if (layout == ZBR_LAYOUT_WORDS) { for (size_t f = 0; f < frames; f++) x[f] = read_word(src + f * w, w); return; }
  if (w == 2) { const uint8_t *p0 = src, *p1 = src + frames; for (size_t f = 0; f < frames; f++) x[f] = (int16_t)(uint16_t)(p0[f] | (p1[f] << 8)); return; }
  for (size_t f = 0; f < frames; f++) {
    uint8_t t[4] = {0, 0, 0, 0};
    for (uint32_t b = 0; b < w; b++) t[b] = src[(size_t)b * frames + f];
    x[f] = read_word(t, w);
  }
}

/* ---- the pipeline (sample-transforms.ts) ---- */

int zbr_forward_size(const zbr_spec *s, size_t in_len, size_t *out_len) {
  int e = check_spec(s);
  if (e) return e;
  if (in_len > ZBR_MAX_INPUT_BYTES) return ZBR_E_LIMIT;
  size_t frames = in_len / (s->width * s->channels);
  *out_len = in_len + (s->inter == ZBR_INTER_MODMAT ? (size_t)modular_side_bytes(frames, s->channels, s->width) : 0);
  return ZBR_OK;
}

/* forwardSamples */
int zbr_forward(const zbr_spec *s, const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap) {
  size_t need;
  int e = zbr_forward_size(s, in_len, &need);
  if (e) return e;
  if (out_cap != need) return ZBR_E_CAPACITY;
  const uint32_t w = s->width, c = s->channels;
  const size_t frames = in_len / (w * c), region_bytes = frames * w * c;
  const size_t side = need - in_len;
  int32_t *ch = NULL, *cur = NULL, *tmp = NULL;
  if (frames > 0) {
    ch = (int32_t *)malloc(frames * c * sizeof(int32_t));
    if (s->predictor == ZBR_PRED_LIFT53) { cur = (int32_t *)malloc(frames * sizeof(int32_t)); tmp = (int32_t *)malloc(((frames + 1) / 2) * sizeof(int32_t)); }
    if (!ch || (s->predictor == ZBR_PRED_LIFT53 && (!cur || !tmp))) { free(ch); free(cur); free(tmp); return ZBR_E_NOMEM; }
    deinterleave(in, frames, c, w, ch);
  }
  if (s->inter == ZBR_INTER_MODMAT) modular_forward(ch, frames, c, w, out);
  uint8_t *region = out + side;
  for (uint32_t k = 0; k < c && frames > 0; k++) {
    int32_t *x = ch + (size_t)k * frames;
    if (s->predictor == ZBR_PRED_DELTA) delta_forward(x, frames, w);
    else if (s->predictor == ZBR_PRED_LIFT53) lift53_forward(x, frames, s->levels, w, cur, tmp);
    store_channel(x, frames, w, s->layout, region + (size_t)k * frames * w);
  }
  memcpy(region + region_bytes, in + region_bytes, in_len - region_bytes);
  free(ch); free(cur); free(tmp);
  return ZBR_OK;
}

int zbr_inverse_size(const zbr_spec *s, const uint8_t *in, size_t in_len, size_t *out_len) {
  int e = check_spec(s);
  if (e) return e;
  if (in_len > ZBR_MAX_INPUT_BYTES + (size_t)modular_side_bytes(ZBR_MAX_INPUT_BYTES / 2, ZBR_MAX_CHANNELS, 4)) return ZBR_E_LIMIT;
  if (s->inter == ZBR_INTER_MODMAT) {
    uint64_t frames, side;
    e = modular_stream_layout(s, in, in_len, &frames, &side);
    if (e) return e;
    *out_len = in_len - (size_t)side;
  } else *out_len = in_len;
  if (*out_len > ZBR_MAX_INPUT_BYTES) return ZBR_E_LIMIT;
  return ZBR_OK;
}

/* inverseSamples */
int zbr_inverse(const zbr_spec *s, const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap) {
  size_t need;
  int e = zbr_inverse_size(s, in, in_len, &need);
  if (e) return e;
  if (out_cap != need) return ZBR_E_CAPACITY;
  const uint32_t w = s->width, c = s->channels;
  uint64_t frames64 = in_len / (w * c), side = 0;
  if (s->inter == ZBR_INTER_MODMAT) modular_stream_layout(s, in, in_len, &frames64, &side);
  const size_t frames = (size_t)frames64, region_bytes = frames * w * c;
  int32_t *ch = NULL, *cur = NULL, *tmp = NULL;
  if (frames > 0) {
    ch = (int32_t *)malloc(frames * c * sizeof(int32_t));
    if (s->predictor == ZBR_PRED_LIFT53) { cur = (int32_t *)malloc(frames * sizeof(int32_t)); tmp = (int32_t *)malloc(frames * sizeof(int32_t)); }
    if (!ch || (s->predictor == ZBR_PRED_LIFT53 && (!cur || !tmp))) { free(ch); free(cur); free(tmp); return ZBR_E_NOMEM; }
  }
  const uint8_t *region = in + side;
  for (uint32_t k = 0; k < c && frames > 0; k++) {
    int32_t *x = ch + (size_t)k * frames;
    load_channel(region + (size_t)k * frames * w, frames, w, s->layout, x);
    if (s->predictor == ZBR_PRED_DELTA) delta_inverse(x, frames, w);
    else if (s->predictor == ZBR_PRED_LIFT53) lift53_inverse(x, frames, s->levels, w, cur, tmp);
  }
  if (s->inter == ZBR_INTER_MODMAT && frames > 0 && modular_inverse(ch, frames, c, w, in) != ZBR_OK) { free(ch); free(cur); free(tmp); return ZBR_E_STREAM; }
  if (frames > 0) interleave(ch, frames, c, w, out);
  memcpy(out + region_bytes, in + side + region_bytes, in_len - (size_t)side - region_bytes);
  free(ch); free(cur); free(tmp);
  return ZBR_OK;
}
