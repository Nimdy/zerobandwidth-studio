/*
 * H-CRYPTO-2: a small driver over mlkem-native's PUBLIC API, the independent native baseline for the research ML-KEM
 * (lib/riemann/research/pqc/mlkem.ts). Owner authorization 2026-12-02 ("use an established native ARM64
 * implementation such as mlkem-native as an independent correctness and performance baseline").
 *
 * Built ONLY by scripts/riemann/providers/acquire-mlkem-native.sh, once per parameter set and backend, as one program
 * with mlkem-native's monolithic sources (mlkem/mlkem_native.c, and mlkem/mlkem_native_asm.S for the native backend):
 *   -DMLK_CONFIG_PARAMETER_SET=512|768|1024 -DMLK_CONFIG_NAMESPACE_PREFIX=zbmlk -DMLK_CONFIG_NO_RANDOMIZED_API
 *   native backend: -DMLK_CONFIG_USE_NATIVE_BACKEND_ARITH -DMLK_CONFIG_USE_NATIVE_BACKEND_FIPS202 (+ the host flags)
 *   ZB_BACKEND names the backend in the output ("aarch64-native" or "c").
 * Only the derandomized API is used, so no randombytes() is linked: every byte of randomness comes from stdin (kat) or
 * from a fixed counter-based generator (bench). This driver is a test instrument, not a KEM for real keys.
 *
 * Modes (argv[1]):
 *   info                one JSON line: driver, parameter set, backend, sizes.
 *   kat                 reads requests from stdin, one per line, answers one line each, in order:
 *                         K <d||z: 64 bytes hex>        -> K <rc> <pk hex> <sk hex>       keypair_derand(coins = d||z)
 *                         E <pk hex> <m: 32 bytes hex>  -> E <rc> <ct hex> <ss hex>       enc_derand(coins = m)
 *                         D <sk hex> <ct hex>           -> D <rc> <ss hex>                dec
 *                         P <pk hex>                    -> P <rc>                         check_pk (FIPS 203 7.2)
 *                         S <sk hex>                    -> S <rc>                         check_sk (FIPS 203 7.3)
 *                       <rc> is the API's return value (0, or MLK_ERR_INVALID_PK -4 / MLK_ERR_INVALID_SK -5 ...); on
 *                       rc != 0 the outputs print as "-". mlkem-native's API takes FIXED-SIZE buffers and has no length
 *                       argument, so lengths are checked HERE, at the driver boundary: a key, ciphertext or seed token
 *                       that is not exactly twice its byte size in hex digits answers "ERR <reason>" (the API is not
 *                       called) and the driver goes on with the next line. A line longer than the longest valid
 *                       request ends the run with "ERR line too long" and exit 2.
 *   bench <N> [W]       W warm-up rounds (default min(10, N)), then N rounds of keypair, encaps, decaps, each call timed
 *                       on its own with clock_gettime(CLOCK_MONOTONIC); every round checks the shared secrets agree.
 *                       One JSON line: per-op median, q1, q3, IQR, min, max (ns; quantiles by linear interpolation,
 *                       Hyndman-Fan type 7, as lib/riemann/research/pqc/measure.ts), sizes, and peak RSS
 *                       (getrusage RUSAGE_SELF ru_maxrss, KiB).
 * Exit: 0 success, 1 an API or consistency failure, 2 a usage or input error.
 */
#define _XOPEN_SOURCE 700

#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <time.h>

#include "mlkem_native.h"

#ifndef ZB_BACKEND
#error "ZB_BACKEND must name the backend this driver is built with"
#endif

#define ZB_STR_(x) #x
#define ZB_STR(x) ZB_STR_(x)

#define PK_BYTES MLKEM_PUBLICKEYBYTES(MLK_CONFIG_PARAMETER_SET)
#define SK_BYTES MLKEM_SECRETKEYBYTES(MLK_CONFIG_PARAMETER_SET)
#define CT_BYTES MLKEM_CIPHERTEXTBYTES(MLK_CONFIG_PARAMETER_SET)
#define SS_BYTES MLKEM_BYTES
#define SEED_BYTES MLKEM_SYMBYTES

#define ZB_KEYPAIR zbmlk_keypair_derand
#define ZB_ENC zbmlk_enc_derand
#define ZB_DEC zbmlk_dec
#define ZB_CHECK_PK zbmlk_check_pk
#define ZB_CHECK_SK zbmlk_check_sk

/* The longest request line: "D " + 2*SK + " " + 2*CT + newline, with room to spare. */
#define LINE_MAX_BYTES (2 * (SK_BYTES + CT_BYTES) + 64)
#define BENCH_MAX_ITERATIONS 1000000L

static const char *const DRIVER_ID = "zb-mlkem-native-driver/1";

static int hex_value(int c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

/* Decodes exactly `len` bytes from a token of exactly 2*len hex digits; 0 on success. */
static int decode_hex(const char *token, uint8_t *out, size_t len) {
  size_t i;
  if (token == NULL || strlen(token) != 2 * len) return -1;
  for (i = 0; i < len; i++) {
    int hi = hex_value((unsigned char)token[2 * i]);
    int lo = hex_value((unsigned char)token[2 * i + 1]);
    if (hi < 0 || lo < 0) return -1;
    out[i] = (uint8_t)((hi << 4) | lo);
  }
  return 0;
}

static void print_hex(const uint8_t *in, size_t len) {
  static const char digits[] = "0123456789abcdef";
  size_t i;
  for (i = 0; i < len; i++) {
    putchar(digits[in[i] >> 4]);
    putchar(digits[in[i] & 15]);
  }
}

static const char *parameter_set_name(void) {
#if MLK_CONFIG_PARAMETER_SET == 512
  return "ML-KEM-512";
#elif MLK_CONFIG_PARAMETER_SET == 768
  return "ML-KEM-768";
#elif MLK_CONFIG_PARAMETER_SET == 1024
  return "ML-KEM-1024";
#else
#error "unsupported MLK_CONFIG_PARAMETER_SET"
#endif
}

static void print_identity(void) {
  printf("\"driver\":\"%s\",\"parameterSet\":\"%s\",\"backend\":\"%s\"", DRIVER_ID, parameter_set_name(),
         ZB_STR(ZB_BACKEND));
}

static void print_sizes(void) {
  printf("\"sizes\":{\"encapsulationKeyBytes\":%d,\"decapsulationKeyBytes\":%d,\"ciphertextBytes\":%d,"
         "\"sharedSecretBytes\":%d}",
         PK_BYTES, SK_BYTES, CT_BYTES, SS_BYTES);
}

static int mode_info(void) {
  putchar('{');
  print_identity();
  putchar(',');
  print_sizes();
  printf("}\n");
  return 0;
}

static int input_error(const char *reason) {
  printf("ERR %s\n", reason);
  fflush(stdout);
  return 2;
}

/* A per-request refusal: answered on its own line; the run continues. */
static void refuse(const char *reason) { printf("ERR %s\n", reason); }

static int mode_kat(void) {
  static char line[LINE_MAX_BYTES];
  static uint8_t pk[PK_BYTES], sk[SK_BYTES], ct[CT_BYTES], ss[SS_BYTES], coins[2 * SEED_BYTES];
  while (fgets(line, (int)sizeof line, stdin) != NULL) {
    size_t n = strlen(line);
    char *op, *a, *b, *extra;
    int rc;
    if (n > 0 && line[n - 1] != '\n' && !feof(stdin)) return input_error("line too long");
    while (n > 0 && (line[n - 1] == '\n' || line[n - 1] == '\r')) line[--n] = '\0';
    if (n == 0) continue;
    op = strtok(line, " ");
    a = strtok(NULL, " ");
    b = strtok(NULL, " ");
    extra = strtok(NULL, " ");
    if (op == NULL || extra != NULL || strlen(op) != 1) { refuse("malformed request"); continue; }
    if (op[0] == 'K') {
      if (b != NULL || decode_hex(a, coins, sizeof coins) != 0) { refuse("K needs 64 bytes of hex (d||z)"); continue; }
      rc = ZB_KEYPAIR(pk, sk, coins);
      printf("K %d ", rc);
      if (rc == 0) { print_hex(pk, sizeof pk); putchar(' '); print_hex(sk, sizeof sk); }
      else printf("- -");
      putchar('\n');
    } else if (op[0] == 'E') {
      if (decode_hex(a, pk, sizeof pk) != 0) { refuse("E needs a public key of the parameter set's size"); continue; }
      if (decode_hex(b, coins, SEED_BYTES) != 0) { refuse("E needs 32 bytes of hex (m)"); continue; }
      rc = ZB_ENC(ct, ss, pk, coins);
      printf("E %d ", rc);
      if (rc == 0) { print_hex(ct, sizeof ct); putchar(' '); print_hex(ss, sizeof ss); }
      else printf("- -");
      putchar('\n');
    } else if (op[0] == 'D') {
      if (decode_hex(a, sk, sizeof sk) != 0) { refuse("D needs a secret key of the parameter set's size"); continue; }
      if (decode_hex(b, ct, sizeof ct) != 0) { refuse("D needs a ciphertext of the parameter set's size"); continue; }
      rc = ZB_DEC(ss, ct, sk);
      printf("D %d ", rc);
      if (rc == 0) print_hex(ss, sizeof ss);
      else putchar('-');
      putchar('\n');
    } else if (op[0] == 'P') {
      if (b != NULL || decode_hex(a, pk, sizeof pk) != 0) { refuse("P needs a public key of the parameter set's size"); continue; }
      printf("P %d\n", ZB_CHECK_PK(pk));
    } else if (op[0] == 'S') {
      if (b != NULL || decode_hex(a, sk, sizeof sk) != 0) { refuse("S needs a secret key of the parameter set's size"); continue; }
      printf("S %d\n", ZB_CHECK_SK(sk));
    } else {
      refuse("unknown operation");
    }
  }
  if (ferror(stdin)) return input_error("read error");
  return fflush(stdout) == 0 ? 0 : 1;
}

/* SplitMix64: a fixed, seedable stream for bench coins. Not a CSPRNG; the bench measures, it protects nothing. */
static uint64_t splitmix_state = UINT64_C(0x5a42204d4c2d4b45);
static uint64_t splitmix64(void) {
  uint64_t z = (splitmix_state += UINT64_C(0x9e3779b97f4a7c15));
  z = (z ^ (z >> 30)) * UINT64_C(0xbf58476d1ce4e5b9);
  z = (z ^ (z >> 27)) * UINT64_C(0x94d049bb133111eb);
  return z ^ (z >> 31);
}
static void fill(uint8_t *out, size_t len) {
  size_t i;
  for (i = 0; i < len; i++) out[i] = (uint8_t)(splitmix64() >> 56);
}

static uint64_t now_ns(void) {
  struct timespec ts;
  if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
    perror("clock_gettime");
    exit(1);
  }
  return (uint64_t)ts.tv_sec * UINT64_C(1000000000) + (uint64_t)ts.tv_nsec;
}

static int compare_u64(const void *x, const void *y) {
  uint64_t a = *(const uint64_t *)x, b = *(const uint64_t *)y;
  return (a > b) - (a < b);
}

/* Type-7 quantile of a sorted sample. */
static double quantile(const uint64_t *sorted, size_t n, double p) {
  double position = (double)(n - 1) * p;
  size_t lower = (size_t)position;
  size_t upper = lower + 1 < n ? lower + 1 : lower;
  double fraction = position - (double)lower;
  return (double)sorted[lower] + ((double)sorted[upper] - (double)sorted[lower]) * fraction;
}

static void print_summary(const char *name, uint64_t *samples, size_t n) {
  double q1, q3;
  qsort(samples, n, sizeof *samples, compare_u64);
  q1 = quantile(samples, n, 0.25);
  q3 = quantile(samples, n, 0.75);
  printf("\"%s\":{\"samples\":%lu,\"medianNs\":%.1f,\"q1Ns\":%.1f,\"q3Ns\":%.1f,\"iqrNs\":%.1f,\"minNs\":%llu,"
         "\"maxNs\":%llu}",
         name, (unsigned long)n, quantile(samples, n, 0.5), q1, q3, q3 - q1, (unsigned long long)samples[0],
         (unsigned long long)samples[n - 1]);
}

static int parse_count(const char *text, long min, long max, long *out) {
  char *end = NULL;
  long value;
  errno = 0;
  value = strtol(text, &end, 10);
  if (errno != 0 || end == text || *end != '\0' || value < min || value > max) return -1;
  *out = value;
  return 0;
}

static int mode_bench(long iterations, long warmup) {
  static uint8_t pk[PK_BYTES], sk[SK_BYTES], ct[CT_BYTES], ss_enc[SS_BYTES], ss_dec[SS_BYTES];
  uint8_t coins[2 * SEED_BYTES], m[SEED_BYTES];
  uint64_t *t_keypair, *t_enc, *t_dec;
  struct rusage usage;
  long round;
  size_t n = (size_t)iterations;
  t_keypair = calloc(n, sizeof *t_keypair);
  t_enc = calloc(n, sizeof *t_enc);
  t_dec = calloc(n, sizeof *t_dec);
  if (t_keypair == NULL || t_enc == NULL || t_dec == NULL) {
    fprintf(stderr, "out of memory\n");
    return 1;
  }
  for (round = 0; round < warmup + iterations; round++) {
    uint64_t t0, t1, t2, t3;
    fill(coins, sizeof coins);
    fill(m, sizeof m);
    t0 = now_ns();
    if (ZB_KEYPAIR(pk, sk, coins) != 0) { fprintf(stderr, "keypair_derand failed\n"); return 1; }
    t1 = now_ns();
    if (ZB_ENC(ct, ss_enc, pk, m) != 0) { fprintf(stderr, "enc_derand failed\n"); return 1; }
    t2 = now_ns();
    if (ZB_DEC(ss_dec, ct, sk) != 0) { fprintf(stderr, "dec failed\n"); return 1; }
    t3 = now_ns();
    if (memcmp(ss_enc, ss_dec, SS_BYTES) != 0) { fprintf(stderr, "decapsulated secret differs\n"); return 1; }
    if (round < warmup) continue;
    t_keypair[round - warmup] = t1 - t0;
    t_enc[round - warmup] = t2 - t1;
    t_dec[round - warmup] = t3 - t2;
  }
  if (getrusage(RUSAGE_SELF, &usage) != 0) {
    perror("getrusage");
    return 1;
  }
  printf("{\"schema\":\"zerobandwidth-riemann-pqc-measure-native/v1\",");
  print_identity();
  printf(",\"iterations\":%ld,\"warmup\":%ld,\"quantileMethod\":\"linear-interpolation-type-7\","
         "\"clock\":\"CLOCK_MONOTONIC\",",
         iterations, warmup);
  print_summary("keyGen", t_keypair, n);
  putchar(',');
  print_summary("encaps", t_enc, n);
  putchar(',');
  print_summary("decaps", t_dec, n);
  putchar(',');
  print_sizes();
  printf(",\"peakRssKiB\":%ld}\n", usage.ru_maxrss);
  free(t_keypair);
  free(t_enc);
  free(t_dec);
  return fflush(stdout) == 0 ? 0 : 1;
}

int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "info") == 0) return mode_info();
  if (argc == 2 && strcmp(argv[1], "kat") == 0) return mode_kat();
  if ((argc == 3 || argc == 4) && strcmp(argv[1], "bench") == 0) {
    long iterations, warmup;
    if (parse_count(argv[2], 1, BENCH_MAX_ITERATIONS, &iterations) != 0) {
      fprintf(stderr, "bench: iterations must be 1..%ld\n", BENCH_MAX_ITERATIONS);
      return 2;
    }
    warmup = iterations < 10 ? iterations : 10;
    if (argc == 4 && parse_count(argv[3], 0, BENCH_MAX_ITERATIONS, &warmup) != 0) {
      fprintf(stderr, "bench: warm-up must be 0..%ld\n", BENCH_MAX_ITERATIONS);
      return 2;
    }
    return mode_bench(iterations, warmup);
  }
  fprintf(stderr, "usage: %s info | kat | bench <iterations> [warmup]\n", argv[0]);
  return 2;
}
