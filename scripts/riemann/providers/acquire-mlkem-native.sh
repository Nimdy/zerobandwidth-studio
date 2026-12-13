#!/usr/bin/env bash
# ACQUIRE, BUILD, TEST AND PIN THE mlkem-native RESEARCH BASELINE (Riemann Lab H-CRYPTO-2, owner authorization
# 2026-12-02: "use an established native ARM64 implementation such as mlkem-native as an independent correctness and
# performance baseline. Passing test vectors alone does not establish implementation security.").
#
# Builds the PQ Code Package's mlkem-native v2.1.0 (tag commit 4d69d6b0, released 2026-11-26) into an isolated,
# versioned provider directory:
#   $HOME/.local/share/zerobandwidth/riemann-providers/mlkem-native/v2.1.0/
#     download/        the source archive (0400) and the pinned ACVP / Wycheproof vector files its own suite reads
#     dist/bin/        mlkem-native-driver-{512,768,1024}-{aarch64-native,c}: scripts/riemann/providers/
#                      mlkem-native-driver.c built with mlkem-native's monolithic sources, per parameter set and backend
#     dist/LICENSE     the upstream licence (Apache-2.0 OR ISC OR MIT for mlkem/*)
#     logs/            the upstream suite's output for both backends and the driver build (read-only)
#     provider.json    hashes, sizes, flags, test counts, the driver source hash, observedAt (read-only)
# No sudo, no apt, no PATH change. Nothing here is linked into Studio: the drivers are external programs a research
# test runs (tests/riemann-pqc-mlkem-native.test.mjs).
#
# The Spark has no GitHub access, so the archive and the vector files are downloaded elsewhere and handed over:
#   --from <archive>   https://github.com/pq-code-package/mlkem-native/archive/refs/tags/v2.1.0.tar.gz
#   --vectors <dir>    acvp-data/975de31e…/files/ML-KEM-*/{prompt,expectedResults}.json   (usnistgov/ACVP-Server)
#                      wycheproof-data/3fa63dd0…/mlkem_*.json                              (C2SP/wycheproof)
#                      at the exact commits mlkem-native v2.1.0's test clients pin (test/acvp/acvp_client.py
#                      ACVP_TAG_COMMITS["v1.1.0.43"], test/wycheproof/wycheproof_client.py WYCHEPROOF_COMMIT).
# Order of trust (any failure aborts before anything is built): size and SHA-256 of the archive; the git-archive
# commit id in its pax header equals the tag commit; the member list (1,919 entries: 381 directories, 1,352 regular
# files, 186 RELATIVE symlinks that all resolve inside the top directory; sorted names hash to their pin); each vector
# file's SHA-256. The upstream suite (`make test`: KAT, functional, ACVP, Wycheproof, unit, allocation, RNG-failure and
# ABI checks) must pass with the native backend (OPT=1) AND with the portable C backend (OPT=0).
# Upstream publishes no signature for releases or tags (the tag commit is unsigned); the archive digest over HTTPS
# from github.com is the only publisher identity, as for the Lean provider.
#
# Usage: acquire-mlkem-native.sh --from <archive> --vectors <dir> [--jobs N]   verify, test, build, install
#        acquire-mlkem-native.sh --verify                                     verify an existing install (no writes)
set -euo pipefail
umask 077

readonly VERSION=v2.1.0
readonly TAG_COMMIT=4d69d6b0358e678e3a694ea1bb8404a41770f68e
readonly ARCHIVE=mlkem-native-${VERSION}.tar.gz
readonly URL=https://github.com/pq-code-package/mlkem-native/archive/refs/tags/${VERSION}.tar.gz
readonly ARCHIVE_SHA256=ae8d178cc14c15721644898cbe36234a434568306e8d5e3000e36b538f41d598
readonly ARCHIVE_SIZE=1715456
readonly TOP=mlkem-native-2.1.0
readonly MEMBER_COUNT=1919
readonly MEMBER_TYPES=" 1352 -; 381 d; 186 l;"
readonly MEMBER_NAMES_SHA256=6e3653c26d29becd7b6d8ecfc0fe47a1f7613296647c8daa535130888ceefc97
readonly LICENSE_SHA256=1c730e3c2cd4f70e058519ef3e910d8bdd4ed822ae2ce689f3c63d32fc52314b
readonly ACVP_COMMIT=975de31eb83d87039ec88934fdc47d8c312b892d
readonly WYCHEPROOF_COMMIT=3fa63dd0344abb611f1fb1d77e119938603ea230
# path (relative to --vectors) → SHA-256 of the bytes fetched from raw.githubusercontent.com at the commits above
declare -rA VECTOR_SHA256=(
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-encapDecap-FIPS203-tr1/expectedResults.json]=aa846067d30bebcfe4e839b076b1df5cdeb14332912b3e02dfe8d00c614098b4
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-encapDecap-FIPS203-tr1/prompt.json]=a25430d886a8212a21ed0d4015eb91aa30d555588465d47da04ffb45236d27fd
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-encapDecap-FIPS203/expectedResults.json]=9089ec6ff2424da9f2782b89b2f831a329a3e28d6e5e24b802b78ff36ac61cdf
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-encapDecap-FIPS203/prompt.json]=998e22dfb12efb14ce9fdff911ca634b13612819a1806f25da69adba7e16db91
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-keyGen-FIPS203/expectedResults.json]=a253d0ad91c95ebea5b409673defef0aa49d65d4ed72286399e2e798ddf073a4
  [acvp-data/$ACVP_COMMIT/files/ML-KEM-keyGen-FIPS203/prompt.json]=3f9ce34f6c836c77958bad2729e837c3b213f44ac36c3065976e7acca6389523
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_1024_encaps_test.json]=da41e8daf57e40a6b334a722e3f56067817352f5583fdb2434da1a2cd611358e
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_1024_keygen_seed_test.json]=cd9241bf5d65a78e005866ea2c660615c17f50caa9afc2b96fd1573cc65617b5
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_1024_semi_expanded_decaps_test.json]=a4a7c88152df3d8d4b3f33aad584167dfaff67195cfde08aac4b981030b4d05c
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_1024_test.json]=17c5b764d78c05522f1980fcb41d82add573f11de5d13004ae0b83bf46d9c43a
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_512_encaps_test.json]=85a69664f2e8243f5085f01fb22f9635b100b16a8935cf2b2ac94c127511a20c
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_512_keygen_seed_test.json]=877ae6f5550d0e802086e5812bdbd23c16afa31cd3bff9669cd9661d3fbf2d85
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_512_semi_expanded_decaps_test.json]=bb90c7997dc3695e52882608b7c79675a012c031dd50dc08e76c4775a762ad14
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_512_test.json]=18bc5455d5bf8226b3ab1d1deb51f3ed7c44b3d90039eb25416d40fa77e76f20
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_768_encaps_test.json]=9d4381f94c40853bba430245b94968b7390d9175aacd9f1ae4e250a71c78b713
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_768_keygen_seed_test.json]=fde5abe284396f4cb3c4610b90d680f0b57782e94c3365c97aee59e24881ebe4
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_768_semi_expanded_decaps_test.json]=e4438ab7d4dd7b6ace7165e45aeed4403082f981f86300c8369f69d3d071060a
  [wycheproof-data/$WYCHEPROOF_COMMIT/mlkem_768_test.json]=c59c067ae794c343df575dd90f6f7458f51881b11a22d6e9d8677c8d9ee21e90
)
# The warning set of mlkem-native's own test/mk/config.mk, applied to the library AND our driver.
readonly CFLAGS_COMMON="-Wall -Wextra -Werror=unused-result -Wpedantic -Werror -Wmissing-prototypes -Wshadow -Wpointer-arith -Wredundant-decls -Wconversion -Wsign-conversion -Wno-long-long -Wno-unknown-pragmas -O3 -fomit-frame-pointer -std=c99 -pedantic"
readonly CFLAGS_DRIVER="-DMLK_CONFIG_NAMESPACE_PREFIX=zbmlk -DMLK_CONFIG_NO_RANDOMIZED_API"
# Native: what test/mk/auto.mk adds on this host (compiler and CPU both support SHA3) plus the two backend switches.
readonly CFLAGS_NATIVE="-DMLK_FORCE_AARCH64 -march=armv8.4-a+sha3 -DMLK_CONFIG_USE_NATIVE_BACKEND_ARITH -DMLK_CONFIG_USE_NATIVE_BACKEND_FIPS202"
# Portable C: no backend switch and no -march, so the program runs on any armv8-a.
readonly CFLAGS_C=""
readonly LEVELS="512 768 1024"
readonly BACKENDS="aarch64-native c"
readonly CC_BIN=/usr/bin/gcc
readonly BUILD_PATH=/usr/bin:/bin

die() { echo "acquire-mlkem-native: REFUSED: $*" >&2; exit 1; }
sha() { sha256sum -- "$1" | cut -c1-64; }
size() { stat -c %s -- "$1"; }

MODE=acquire FROM= VECTORS= JOBS=8
while [ $# -gt 0 ]; do
  case $1 in
    --verify) MODE=verify; shift;;
    --from) [ $# -ge 2 ] || { echo "--from needs a path" >&2; exit 2; }; FROM=$2; shift 2;;
    --vectors) [ $# -ge 2 ] || { echo "--vectors needs a directory" >&2; exit 2; }; VECTORS=$2; shift 2;;
    --jobs) [ $# -ge 2 ] || { echo "--jobs needs a number" >&2; exit 2; }; JOBS=$2; shift 2;;
    *) echo "usage: acquire-mlkem-native.sh --from <archive> --vectors <dir> [--jobs N] | --verify" >&2; exit 2;;
  esac
done
case $JOBS in ''|*[!0-9]*) die "--jobs must be a number from 1 to 8";; esac
[ "$JOBS" -ge 1 ] && [ "$JOBS" -le 8 ] || die "--jobs must be a number from 1 to 8"
[ "$(id -u)" != 0 ] || die "do not run as root"
[ "$(uname -s)-$(uname -m)" = "Linux-aarch64" ] || die "this provider is built and qualified on linux-aarch64 only (host is $(uname -s)-$(uname -m))"
grep -q -w sha3 /proc/cpuinfo || die "the native backend build needs the Armv8.4 SHA3 extension (not in /proc/cpuinfo)"

readonly HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
readonly DRIVER_SRC=$HERE/mlkem-native-driver.c
readonly NODE=${ZB_NODE:-$HOME/.nvm/versions/node/v22.22.2/bin/node}
[ -x "$NODE" ] || die "node not found at $NODE (set ZB_NODE to an explicit path)"
[ -f "$DRIVER_SRC" ] || die "driver source missing: $DRIVER_SRC"
readonly ROOT=${RIEMANN_PROVIDER_ROOT:-$HOME/.local/share/zerobandwidth/riemann-providers}
case $ROOT in /*) ;; *) die "RIEMANN_PROVIDER_ROOT must be absolute";; esac
readonly PDIR=$ROOT/mlkem-native/$VERSION
readonly DL=$PDIR/download DIST=$PDIR/dist LOGS=$PDIR/logs BUILD=$PDIR/build MANIFEST=$PDIR/provider.json

check_archive() {
  [ -f "$DL/$ARCHIVE" ] && [ ! -L "$DL/$ARCHIVE" ] || die "archive missing: $DL/$ARCHIVE"
  [ "$(size "$DL/$ARCHIVE")" = "$ARCHIVE_SIZE" ] || die "archive size $(size "$DL/$ARCHIVE") != $ARCHIVE_SIZE"
  [ "$(sha "$DL/$ARCHIVE")" = "$ARCHIVE_SHA256" ] || die "archive SHA-256 does not match the pin"
  # git archive writes the commit into the pax global header as "comment=<sha>".
  local header
  header=$( (gzip -cd -- "$DL/$ARCHIVE" || true) | head -c 1024 | tr -c '[:alnum:]=' ' ')
  case $header in *" comment=$TAG_COMMIT "*) ;; *) die "the archive's commit id is not $TAG_COMMIT";; esac
}

check_vectors() { # dir
  local dir=$1 rel
  for rel in "${!VECTOR_SHA256[@]}"; do
    [ -f "$dir/$rel" ] && [ ! -L "$dir/$rel" ] || die "vector file missing: $rel"
    [ "$(sha "$dir/$rel")" = "${VECTOR_SHA256[$rel]}" ] || die "vector file differs from its pin: $rel"
  done
  [ "$(cd "$dir" && find . -type f | wc -l)" = "${#VECTOR_SHA256[@]}" ] || die "$dir holds files beyond the ${#VECTOR_SHA256[@]} pinned vectors"
}

check_members() {
  local names types escaping
  names=$(tar -tzf "$DL/$ARCHIVE" | LC_ALL=C sort)
  [ "$(printf '%s\n' "$names" | wc -l)" = "$MEMBER_COUNT" ] || die "archive does not hold $MEMBER_COUNT entries"
  [ "$(printf '%s\n' "$names" | sha256sum | cut -c1-64)" = "$MEMBER_NAMES_SHA256" ] || die "archive member names differ from the pin"
  printf '%s\n' "$names" | grep -q -v -E "^$TOP/" && die "an entry lies outside $TOP/"
  printf '%s\n' "$names" | grep -q -E '(^|/)\.\.(/|$)' && die "an entry name holds .."
  types=$(tar -tvzf "$DL/$ARCHIVE" | cut -c1 | LC_ALL=C sort | uniq -c | tr -s ' ' | tr '\n' ';')
  [ "$types" = "$MEMBER_TYPES" ] || die "archive member types differ from the pin ($types)"
  # Every symlink target must be relative and resolve inside $TOP/.
  escaping=$(tar -tvzf "$DL/$ARCHIVE" | awk '$1 ~ /^l/ { print $(NF-2) " " $NF }' | "$NODE" -e '
    const path = require("path"); let bad = 0;
    for (const line of require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean)) {
      const [name, target] = line.split(" ");
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(name), target));
      if (target.startsWith("/") || !resolved.startsWith(process.argv[1] + "/")) bad++;
    }
    console.log(bad);' "$TOP")
  [ "$escaping" = 0 ] || die "$escaping symlink(s) point outside $TOP/"
}

driver_name() { echo "mlkem-native-driver-$1-$2"; }

check_dist() {
  local l b exe info
  [ -d "$DIST/bin" ] && [ ! -L "$DIST" ] && [ ! -L "$DIST/bin" ] || die "dist missing"
  [ "$(sha "$DIST/LICENSE")" = "$LICENSE_SHA256" ] || die "LICENSE differs from its pin"
  for l in $LEVELS; do
    for b in $BACKENDS; do
      exe=$DIST/bin/$(driver_name "$l" "$b")
      [ -f "$exe" ] && [ ! -L "$exe" ] || die "$exe missing or a symlink"
      info=$(env -i "$exe" info)
      case $info in *"\"parameterSet\":\"ML-KEM-$l\",\"backend\":\"$b\""*) ;; *) die "$exe reports $info";; esac
    done
  done
}

if [ ! -d "$PDIR" ]; then
  [ "$MODE" != verify ] || die "not installed (no $PDIR)"
  for d in "$ROOT" "$ROOT/mlkem-native" "$PDIR"; do mkdir -p -m 0700 "$d"; done
fi
exec {LOCK}>>"$PDIR/.lock"
flock -n "$LOCK" || die "another acquire-mlkem-native.sh holds $PDIR/.lock"

if [ -f "$MANIFEST" ] || [ "$MODE" = verify ]; then
  # ── verify only: no build, no write ──
  [ -f "$MANIFEST" ] || die "not installed (no $MANIFEST)"
  check_archive
  check_vectors "$DL/vectors"
  check_members
  check_dist
  [ ! -e "$BUILD" ] || die "a leftover $BUILD exists"
  [ -z "$(find "$DIST" "$LOGS" "$DL" "$MANIFEST" -perm /222 -print -quit)" ] || die "dist, logs, download or provider.json is writable"
  "$NODE" -e '
    const fs = require("fs"), crypto = require("crypto");
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (m.archive.sha256 !== process.argv[2] || m.upstream.commit !== process.argv[3]) { console.error("provider.json disagrees on the archive"); process.exit(1); }
    for (const [name, e] of Object.entries(m.executables)) {
      const bytes = fs.readFileSync(e.path);
      if (bytes.length !== e.size || crypto.createHash("sha256").update(bytes).digest("hex") !== e.sha256) { console.error(name + " differs from provider.json"); process.exit(1); }
    }
    const src = crypto.createHash("sha256").update(fs.readFileSync(process.argv[4])).digest("hex");
    if (src !== m.driverSource.sha256) console.log("  NOTE: scripts/riemann/providers/mlkem-native-driver.c (" + src + ") differs from the source these drivers were built from (" + m.driverSource.sha256 + ")");
  ' "$MANIFEST" "$ARCHIVE_SHA256" "$TAG_COMMIT" "$DRIVER_SRC" || die "provider.json disagrees with the pins or the installed drivers"
  echo "acquire-mlkem-native: VERIFIED (no changes): $PDIR"
  exit 0
fi

# ── acquire ──
[ -n "$FROM" ] || die "--from <archive> is required (the Spark downloads nothing; fetch $URL elsewhere)"
[ -n "$VECTORS" ] && [ -d "$VECTORS" ] || die "--vectors <dir> is required (see the header for its layout)"
[ ! -e "$DIST" ] || die "$DIST exists without provider.json; inspect it by hand (nothing was changed)"
[ ! -e "$LOGS" ] || die "$LOGS exists without provider.json; inspect it by hand (nothing was changed)"
check_vectors "$VECTORS"
mkdir -p -m 0700 "$DL"
if [ ! -f "$DL/$ARCHIVE" ]; then
  [ -f "$FROM" ] && [ ! -L "$FROM" ] || die "$FROM is not a regular file"
  part=$(mktemp -p "$DL" ".in.XXXXXX")
  cp -- "$FROM" "$part"
  [ "$(size "$part")" = "$ARCHIVE_SIZE" ] && [ "$(sha "$part")" = "$ARCHIVE_SHA256" ] || { rm -f "$part"; die "archive differs from the pin"; }
  chmod 0400 "$part"; mv -T -- "$part" "$DL/$ARCHIVE"
fi
check_archive
check_members
if [ ! -d "$DL/vectors" ]; then
  VT=$(mktemp -d -p "$DL" .vectors.XXXXXX)
  (cd "$VECTORS" && cp --parents -- "${!VECTOR_SHA256[@]}" "$VT/")
  check_vectors "$VT"
  find "$VT" -type f -exec chmod 0444 {} +; find "$VT" -type d -exec chmod 0555 {} +
  mv -T -- "$VT" "$DL/vectors"
fi
check_vectors "$DL/vectors"

mkdir -m 0700 "$LOGS"
rm -rf -- "$BUILD"
mkdir -m 0700 -- "$BUILD"
trap '[ ! -e "$BUILD" ] || { chmod -R u+w -- "$BUILD" || true; rm -rf -- "$BUILD"; }' EXIT
tar -xzf "$DL/$ARCHIVE" -C "$BUILD" --no-same-owner --no-same-permissions
SRC=$BUILD/$TOP
[ "$(sha "$SRC/LICENSE")" = "$LICENSE_SHA256" ] || die "LICENSE differs from its pin"
mkdir -p "$SRC/test/acvp/.acvp-data" "$SRC/test/wycheproof/.wycheproof-data"
cp -r -- "$DL/vectors/acvp-data/$ACVP_COMMIT" "$SRC/test/acvp/.acvp-data/"
cp -r -- "$DL/vectors/wycheproof-data/$WYCHEPROOF_COMMIT" "$SRC/test/wycheproof/.wycheproof-data/"
chmod -R u+w "$SRC/test/acvp/.acvp-data" "$SRC/test/wycheproof/.wycheproof-data"
GCC_VERSION=$("$CC_BIN" -dumpfullversion)
case $GCC_VERSION in 13.*) ;; *) die "gcc 13 is required (found $GCC_VERSION)";; esac
BENV=(env -i PATH="$BUILD_PATH" HOME="$BUILD" LC_ALL=C CC="$CC_BIN")

# The upstream suite, once per backend. Its ACVP and Wycheproof clients read the vectors placed above and download
# nothing (they fetch only when a file is missing). They hard-code test/build, so the two runs are sequential.
declare -A SUITE_SECS SUITE_OK_CASES SUITE_KAT_OK SUITE_ABI_OK SUITE_ACVP_SEQ SUITE_ACVP_PAR
for opt in 1 0; do
  log=$LOGS/upstream-test-opt$opt.log
  rm -rf -- "$SRC/test/build"
  t0=$(date +%s)
  (cd "$SRC" && "${BENV[@]}" make -j"$JOBS" OPT=$opt test) > "$log" 2>&1 || { tail -30 "$log" >&2; die "upstream make OPT=$opt test failed"; }
  SUITE_SECS[$opt]=$(( $(date +%s) - t0 ))
  tail -n 1 "$log" | grep -q "Everything checks fine!" || die "upstream OPT=$opt suite did not finish with 'Everything checks fine!'"
  grep -q -E -i '(FAIL|ERROR|mismatch)' <(grep -v -E 'RNG failure test for .* PASSED|test_rng_fail|RNG_FAIL ' "$log") && die "upstream OPT=$opt log reports a failure"
  grep -q "Downloading" "$log" && die "upstream OPT=$opt suite tried to download vectors"
  SUITE_OK_CASES[$opt]=$(grep -c -E 'tcId=[0-9]+ \.\.\. ok' "$log" || true)
  SUITE_KAT_OK[$opt]=$(grep -c -E 'META.yml ML-KEM-[0-9]+ kat-sha256: OK' "$log" || true)
  SUITE_ABI_OK[$opt]=$(grep -c -E 'ABI check for .* PASSED' "$log" || true)
  [ "${SUITE_KAT_OK[$opt]}" = 3 ] || die "upstream OPT=$opt: ${SUITE_KAT_OK[$opt]} of 3 KAT hashes matched"
  # ACVP: the keyGen cases run one by one ("Running keyGen test case N ... done"), the encapDecap cases in one batch
  # that ends "ALL GOOD! (N cases …)". Wycheproof: one "tcId=N ... ok" line per case.
  SUITE_ACVP_SEQ[$opt]=$(grep -c -E '^Running .* test case [0-9]+ \.\.\. done' "$log" || true)
  SUITE_ACVP_PAR[$opt]=$(sed -n -E 's/^ALL GOOD! \(([0-9]+) cases.*/\1/p' "$log")
  [ -n "${SUITE_ACVP_PAR[$opt]}" ] && [ "${SUITE_ACVP_SEQ[$opt]}" -gt 0 ] || die "upstream OPT=$opt: no ACVP summary"
  [ "${SUITE_OK_CASES[$opt]}" -gt 0 ] || die "upstream OPT=$opt: no Wycheproof case ran"
done
rm -rf -- "$SRC/test/build"

# The drivers: one program per parameter set and backend, our driver plus the monolithic library sources.
mkdir -m 0700 "$BUILD/bin"
: > "$LOGS/driver-build.log"
for l in $LEVELS; do
  for b in $BACKENDS; do
    out=$BUILD/bin/$(driver_name "$l" "$b")
    if [ "$b" = aarch64-native ]; then extra=$CFLAGS_NATIVE; asm=mlkem/mlkem_native_asm.S; else extra=$CFLAGS_C; asm=; fi
    # shellcheck disable=SC2086
    cmd=("$CC_BIN" $CFLAGS_COMMON $CFLAGS_DRIVER -DMLK_CONFIG_PARAMETER_SET="$l" $extra -DZB_BACKEND="$b" -Imlkem "$DRIVER_SRC" mlkem/mlkem_native.c $asm -o "$out")
    echo "${cmd[*]}" >> "$LOGS/driver-build.log"
    (cd "$SRC" && "${BENV[@]}" "${cmd[@]}") >> "$LOGS/driver-build.log" 2>&1 || { tail -20 "$LOGS/driver-build.log" >&2; die "driver build failed ($l, $b)"; }
  done
  # The native program must hold the AArch64 assembly; the portable one none of it.
  nm "$BUILD/bin/$(driver_name "$l" aarch64-native)" | grep -q '_aarch64_asm$' || die "the $l native driver holds no AArch64 assembly"
  nm "$BUILD/bin/$(driver_name "$l" c)" | grep -q '_aarch64_asm$' && die "the $l portable driver holds AArch64 assembly"
done

# Self-check: both backends give identical bytes for 64 fixed requests per parameter set.
for l in $LEVELS; do
  req=$(for i in $(seq 1 64); do printf 'K %s\n' "$(printf 'zb-mlkem-native-selfcheck-%d-%d' "$l" "$i" | sha512sum | cut -c1-128)"; done)
  a=$(printf '%s\n' "$req" | "$BUILD/bin/$(driver_name "$l" aarch64-native)" kat | sha256sum)
  c=$(printf '%s\n' "$req" | "$BUILD/bin/$(driver_name "$l" c)" kat | sha256sum)
  [ "$a" = "$c" ] || die "ML-KEM-$l: the native and portable drivers disagree on keypair_derand"
done

mkdir -m 0700 "$BUILD/dist"
mv -T -- "$BUILD/bin" "$BUILD/dist/bin"
cp -- "$SRC/LICENSE" "$BUILD/dist/LICENSE"
chmod 0555 "$BUILD/dist/bin"/*; chmod 0444 "$BUILD/dist/LICENSE"; chmod 0555 "$BUILD/dist/bin"
mv -T -- "$BUILD/dist" "$DIST"
chmod 0555 "$DIST"
check_dist
chmod -R a-w "$LOGS" "$DL"

MTMP=$(mktemp -p "$PDIR" .provider.XXXXXX)
env VERSION="$VERSION" TAG_COMMIT="$TAG_COMMIT" ARCHIVE="$ARCHIVE" URL="$URL" ARCHIVE_SHA256="$ARCHIVE_SHA256" \
  ARCHIVE_SIZE="$ARCHIVE_SIZE" LICENSE_SHA256="$LICENSE_SHA256" GCC_VERSION="$GCC_VERSION" JOBS="$JOBS" \
  CFLAGS_COMMON="$CFLAGS_COMMON" CFLAGS_DRIVER="$CFLAGS_DRIVER" CFLAGS_NATIVE="$CFLAGS_NATIVE" CFLAGS_C="$CFLAGS_C" \
  ACVP_COMMIT="$ACVP_COMMIT" WYCHEPROOF_COMMIT="$WYCHEPROOF_COMMIT" \
  S1="${SUITE_SECS[1]}" S0="${SUITE_SECS[0]}" C1="${SUITE_OK_CASES[1]}" C0="${SUITE_OK_CASES[0]}" \
  A1="${SUITE_ABI_OK[1]}" A0="${SUITE_ABI_OK[0]}" Q1="${SUITE_ACVP_SEQ[1]}" Q0="${SUITE_ACVP_SEQ[0]}" \
  B1="${SUITE_ACVP_PAR[1]}" B0="${SUITE_ACVP_PAR[0]}" \
"$NODE" -e '
  const fs = require("fs"), crypto = require("crypto"), path = require("path");
  const [out, pdir, root, driverSrc, vectors] = process.argv.slice(1);
  const env = process.env;
  const hash = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  const executables = {};
  for (const name of fs.readdirSync(pdir + "/dist/bin").sort()) {
    const p = pdir + "/dist/bin/" + name;
    executables[name] = { path: p, relativePath: "mlkem-native/" + env.VERSION + "/dist/bin/" + name, sha256: hash(p), size: fs.statSync(p).size };
  }
  const suite = (opt, secs, cases, abi, seq, par) => ({
    result: "pass",
    command: "make -j" + env.JOBS + " OPT=" + opt + " test",
    targets: "run_kat run_func run_acvp run_wycheproof run_unit run_alloc run_rng_fail run_abicheck",
    seconds: Number(secs),
    katSha256Ok: 3,
    acvpCases: { sequential: Number(seq), batch: Number(par) },
    wycheproofCasesOk: Number(cases),
    abiChecksPassed: Number(abi),
  });
  const m = {
    schema: "zerobandwidth.riemann.provider/1",
    provider: "mlkem-native/" + env.VERSION,
    platform: "linux-aarch64",
    upstream: { project: "https://github.com/pq-code-package/mlkem-native", tag: env.VERSION, commit: env.TAG_COMMIT, release: "https://github.com/pq-code-package/mlkem-native/releases/tag/" + env.VERSION },
    providerRoot: root,
    providerDir: pdir,
    providerDirRelative: "mlkem-native/" + env.VERSION,
    archive: { name: env.ARCHIVE, url: env.URL, path: pdir + "/download/" + env.ARCHIVE, sha256: env.ARCHIVE_SHA256, size: Number(env.ARCHIVE_SIZE) },
    signature: "none published (unsigned lightweight tag; no release assets); the archive SHA-256 is the pin",
    vectors: { acvpServerCommit: env.ACVP_COMMIT, wycheproofCommit: env.WYCHEPROOF_COMMIT, path: vectors },
    build: {
      compiler: "/usr/bin/gcc " + env.GCC_VERSION,
      cflagsCommon: env.CFLAGS_COMMON,
      cflagsDriver: env.CFLAGS_DRIVER,
      cflagsNative: env.CFLAGS_NATIVE,
      cflagsPortableC: env.CFLAGS_C || "(none)",
      driverSources: "scripts/riemann/providers/mlkem-native-driver.c mlkem/mlkem_native.c [mlkem/mlkem_native_asm.S for the native backend]",
      environment: "env -i PATH=/usr/bin:/bin HOME=<build dir> LC_ALL=C CC=/usr/bin/gcc",
    },
    driverSource: { path: "scripts/riemann/providers/mlkem-native-driver.c", sha256: hash(driverSrc) },
    executables,
    licence: { spdx: "Apache-2.0 OR ISC OR MIT", file: pdir + "/dist/LICENSE", sha256: env.LICENSE_SHA256, scope: "mlkem/* and dev/*; test-only files carry their own SPDX identifiers (upstream LICENSE)" },
    verification: {
      archiveSizeAndSha256: "pass",
      archiveCommitId: "pass (pax header comment = " + env.TAG_COMMIT + ")",
      memberList: "pass",
      vectorFiles: "pass (18 files, each SHA-256 pinned)",
      upstreamSuiteNativeOpt1: suite(1, env.S1, env.C1, env.A1, env.Q1, env.B1),
      upstreamSuitePortableOpt0: suite(0, env.S0, env.C0, env.A0, env.Q0, env.B0),
      backendSelfCheck: "pass (64 keypair_derand requests per parameter set: identical bytes from both backends)",
    },
    observedAt: new Date().toISOString(),
  };
  fs.writeFileSync(out, JSON.stringify(m, null, 2) + "\n");
' "$MTMP" "$PDIR" "$ROOT" "$DRIVER_SRC" "$DL/vectors" < /dev/null
chmod 0444 "$MTMP"
mv -T -- "$MTMP" "$MANIFEST"
rm -rf -- "$BUILD"
echo "acquire-mlkem-native: INSTALLED $PDIR"
for opt in 1 0; do
  echo "  upstream suite OPT=$opt: KAT 3/3, ACVP ${SUITE_ACVP_SEQ[$opt]}+${SUITE_ACVP_PAR[$opt]} cases, Wycheproof ${SUITE_OK_CASES[$opt]} cases, ABI ${SUITE_ABI_OK[$opt]}, ${SUITE_SECS[$opt]} s"
done
