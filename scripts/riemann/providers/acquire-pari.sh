#!/usr/bin/env bash
# ACQUIRE, BUILD AND PIN THE PARI/GP RESEARCH PROVIDER (Riemann Lab H-CRYPTO-2, owner authorization 2026-12-02:
# "install PARI/GP as an isolated, pinned research provider on the DGX … Record its provenance, licence and
# installation procedure").
#
# Builds the official PARI/GP 2.19.1 source release (the stable release on pari.math.u-bordeaux.fr/download.html,
# 2026-11-15) into an isolated, versioned provider directory:
#   $HOME/.local/share/zerobandwidth/riemann-providers/pari/2.19.1/
#     download/      the source archive and its detached OpenPGP signature (0400), kept for re-verification
#     trust/         the release signing key this script pins (read-only)
#     dist/          the install prefix: bin/gp-2.19 (gp statically linked against libpari; libc and libm dynamic),
#                    lib/, include/, share/pari/ (read-only)
#     logs/          Configure, build, test-all and install output (read-only)
#     provider.json  hashes, sizes, build flags, test counts, observedAt (read-only)
# No sudo, no apt, no PATH change, no GMP, no readline. Callers use the explicit path in provider.json; PARI runs as an
# EXTERNAL PROGRAM (lib/riemann/research/numberfield/pari-server.ts), never linked into Studio.
#
# The Spark has no GitHub or general web access, so the archive is downloaded elsewhere (from the URL below) and handed
# over with --from. Order of trust (any failure aborts before anything is built):
#   1. byte size and SHA-256 of the archive and the signature against the pins below (the archive pin equals the
#      sha256sum published on the download page);
#   2. the detached OpenPGP signature, verified by gpgv against ONLY the pinned key (fingerprint below), with the
#      VALIDSIG fingerprint checked;
#   3. the member list: exactly 2,460 entries (73 directories, 2,387 regular files) under pari-2.19.1/, no link, device,
#      absolute or .. name, and the sorted name list hashes to its pin;
#   4. Configure must report the native kernel (no GMP) on aarch64, and gcc 13.
# A second run finds provider.json and only re-verifies; it builds and writes nothing.
#
# Usage: acquire-pari.sh --from <archive> [--sig <signature>] [--jobs N]   verify, build, test, install
#        acquire-pari.sh --verify                                          verify an existing install (no writes)
#        acquire-pari.sh --emit-trust <dir>                                write the pinned key into <dir> and exit
# --sig defaults to <archive>.asc. --jobs defaults to 8 and may not exceed 8.
set -euo pipefail
umask 077

readonly VERSION=2.19.1
readonly ARCHIVE=pari-${VERSION}.tar.gz
readonly SIG=${ARCHIVE}.asc
readonly URL_BASE=https://pari.math.u-bordeaux.fr/pub/pari/unix
readonly ARCHIVE_SHA256=419553b11ff8c3ecb8e9031b7d91d7cee003a5d721e685fcb499565c96fe2943
readonly ARCHIVE_SIZE=5513213
readonly SIG_SHA256=6048cf650e4dc2639c36a93542019d255a2b2f343e9833d7cf9286de884a13e4
readonly SIG_SIZE=833
readonly SIGNER_FPR=42028EA404A2E9D80AC453148F0E7C2B4522E387
readonly KEY_FILE=pari-signing-key-${SIGNER_FPR}.asc
readonly KEY_SHA256=e64d5215a6a4179e85bb0c2b20d3e4f5daa8ac335f6a57316090555aaa5a5ed4
readonly MEMBER_COUNT=2460
readonly MEMBER_TYPES=" 2387 -; 73 d;"
readonly MEMBER_NAMES_SHA256=56a9a3d86f7c1d301b7ea4905b693f7383b77c8aaf67df3c751cf9b35eb708f9
readonly TOP=pari-${VERSION}
readonly COPYING_SHA256=8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643
readonly GP_NAME=gp-2.19
readonly CONFIGURE_FLAGS="--without-gmp --without-readline --graphic=none --static"
readonly CC_BIN=/usr/bin/gcc
readonly BUILD_PATH=/usr/bin:/bin

die() { echo "acquire-pari: REFUSED: $*" >&2; exit 1; }
sha() { sha256sum -- "$1" | cut -c1-64; }
size() { stat -c %s -- "$1"; }

# The trust input, verbatim: Bill Allombert's release key as `gpg --export-options export-minimal,export-clean --armor`
# exports it (sources and fingerprint in scripts/riemann/dependency-lock.json).
emit_trust() {
  local dir=$1
  cat > "$dir/$KEY_FILE" <<'EOF'
-----BEGIN PGP PUBLIC KEY BLOCK-----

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
=nYdi
-----END PGP PUBLIC KEY BLOCK-----
EOF
  [ "$(sha "$dir/$KEY_FILE")" = "$KEY_SHA256" ] || die "signing key text does not match its pin"
}

if [ "${1:-}" = "--emit-trust" ]; then
  [ $# -eq 2 ] && [ -d "$2" ] || { echo "usage: acquire-pari.sh --emit-trust <existing dir>" >&2; exit 2; }
  emit_trust "$2"
  exit 0
fi

MODE=acquire FROM= SIGIN= JOBS=8
while [ $# -gt 0 ]; do
  case $1 in
    --verify) MODE=verify; shift;;
    --from) [ $# -ge 2 ] || { echo "--from needs a path" >&2; exit 2; }; FROM=$2; shift 2;;
    --sig) [ $# -ge 2 ] || { echo "--sig needs a path" >&2; exit 2; }; SIGIN=$2; shift 2;;
    --jobs) [ $# -ge 2 ] || { echo "--jobs needs a number" >&2; exit 2; }; JOBS=$2; shift 2;;
    *) echo "usage: acquire-pari.sh --from <archive> [--sig <signature>] [--jobs N] | --verify | --emit-trust <dir>" >&2; exit 2;;
  esac
done
case $JOBS in ''|*[!0-9]*) die "--jobs must be a number from 1 to 8";; esac
[ "$JOBS" -ge 1 ] && [ "$JOBS" -le 8 ] || die "--jobs must be a number from 1 to 8"
[ "$(id -u)" != 0 ] || die "do not run as root"
[ "$(uname -s)-$(uname -m)" = "Linux-aarch64" ] || die "this provider is built and qualified on linux-aarch64 only (host is $(uname -s)-$(uname -m))"
command -v gpgv > /dev/null && command -v gpg > /dev/null || die "gpg and gpgv are required to verify the signature"

readonly HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
readonly NODE=${ZB_NODE:-$HOME/.nvm/versions/node/v22.22.2/bin/node}
[ -x "$NODE" ] || die "node not found at $NODE (set ZB_NODE to an explicit path)"
readonly ROOT=${RIEMANN_PROVIDER_ROOT:-$HOME/.local/share/zerobandwidth/riemann-providers}
case $ROOT in /*) ;; *) die "RIEMANN_PROVIDER_ROOT must be absolute";; esac
readonly PDIR=$ROOT/pari/$VERSION
readonly DL=$PDIR/download TRUST=$PDIR/trust DIST=$PDIR/dist LOGS=$PDIR/logs BUILD=$PDIR/build MANIFEST=$PDIR/provider.json

check_downloads() {
  [ -f "$DL/$ARCHIVE" ] && [ ! -L "$DL/$ARCHIVE" ] || die "archive missing: $DL/$ARCHIVE"
  [ -f "$DL/$SIG" ] && [ ! -L "$DL/$SIG" ] || die "signature missing: $DL/$SIG"
  [ "$(size "$DL/$ARCHIVE")" = "$ARCHIVE_SIZE" ] || die "archive size $(size "$DL/$ARCHIVE") != $ARCHIVE_SIZE"
  [ "$(sha "$DL/$ARCHIVE")" = "$ARCHIVE_SHA256" ] || die "archive SHA-256 does not match the pin"
  [ "$(size "$DL/$SIG")" = "$SIG_SIZE" ] || die "signature size $(size "$DL/$SIG") != $SIG_SIZE"
  [ "$(sha "$DL/$SIG")" = "$SIG_SHA256" ] || die "signature SHA-256 does not match the pin"
}

# gpgv against a keyring holding ONLY the pinned key; the VALIDSIG fingerprint must be the pinned one. Prints the
# VALIDSIG line to $1.
check_signature() {
  local out=$1 gh status
  gh=$(mktemp -d)
  GNUPGHOME=$gh gpg --batch --quiet --dearmor < "$TRUST/$KEY_FILE" > "$gh/keyring.gpg" || { rm -rf "$gh"; die "could not dearmor the pinned key"; }
  set +e
  status=$(GNUPGHOME=$gh gpgv --status-fd 1 --keyring "$gh/keyring.gpg" "$DL/$SIG" "$DL/$ARCHIVE" 2>/dev/null)
  local rc=$?
  set -e
  rm -rf "$gh"
  [ $rc -eq 0 ] || die "OpenPGP signature did not verify (gpgv exit $rc)"
  echo "$status" | grep -q "^\[GNUPG:\] VALIDSIG $SIGNER_FPR " || die "signature is not by $SIGNER_FPR"
  echo "$status" | grep "^\[GNUPG:\] VALIDSIG " > "$out"
}

check_members() {
  local names types
  names=$(tar -tzf "$DL/$ARCHIVE" | LC_ALL=C sort)
  [ "$(printf '%s\n' "$names" | wc -l)" = "$MEMBER_COUNT" ] || die "archive does not hold $MEMBER_COUNT entries"
  [ "$(printf '%s\n' "$names" | sha256sum | cut -c1-64)" = "$MEMBER_NAMES_SHA256" ] || die "archive member names differ from the pin"
  printf '%s\n' "$names" | grep -q -v -E "^$TOP/" && die "an entry lies outside $TOP/"
  printf '%s\n' "$names" | grep -q -E '(^|/)\.\.(/|$)' && die "an entry name holds .."
  types=$(tar -tvzf "$DL/$ARCHIVE" | cut -c1 | LC_ALL=C sort | uniq -c | tr -s ' ' | tr '\n' ';')
  [ "$types" = "$MEMBER_TYPES" ] || die "archive holds a non-regular member (type counts: $types)"
}

gp_exe() { echo "$DIST/bin/$GP_NAME"; }

check_dist() {
  local gp
  gp=$(gp_exe)
  [ -d "$DIST" ] && [ ! -L "$DIST" ] || die "dist missing"
  [ -f "$gp" ] && [ ! -L "$gp" ] || die "$gp missing or a symlink"
  [ "$(env -i "$gp" --version-short)" = "$VERSION" ] || die "$GP_NAME --version-short is not $VERSION"
}

if [ ! -d "$PDIR" ]; then
  [ "$MODE" != verify ] || die "not installed (no $PDIR)"
  for d in "$ROOT" "$ROOT/pari" "$PDIR"; do mkdir -p -m 0700 "$d"; done
fi
exec {LOCK}>>"$PDIR/.lock"
flock -n "$LOCK" || die "another acquire-pari.sh holds $PDIR/.lock"

if [ -f "$MANIFEST" ] || [ "$MODE" = verify ]; then
  # ── verify only: no build, no write ──
  [ -f "$MANIFEST" ] || die "not installed (no $MANIFEST)"
  [ "$(sha "$TRUST/$KEY_FILE")" = "$KEY_SHA256" ] || die "trust key differs from its pin"
  check_downloads
  VS=$(mktemp); trap 'rm -f "$VS"' EXIT
  check_signature "$VS"
  check_members
  check_dist
  [ ! -e "$BUILD" ] || die "a leftover $BUILD exists"
  # Symlinks (dist/bin/gp -> gp-2.19) always show mode 0777; only real files and directories are checked.
  [ -z "$(find "$DIST" "$LOGS" "$MANIFEST" "$TRUST" ! -type l -perm /222 -print -quit)" ] || die "dist, logs, trust or provider.json is writable"
  "$NODE" -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const crypto = require("crypto"), fs = require("fs");
    const gp = m.executables.gp;
    if (m.archive.sha256 !== process.argv[2] || m.signature.sha256 !== process.argv[3]) { console.error("provider.json disagrees on archive/signature"); process.exit(1); }
    const bytes = fs.readFileSync(gp.path);
    if (bytes.length !== gp.size || crypto.createHash("sha256").update(bytes).digest("hex") !== gp.sha256) { console.error("gp differs from provider.json"); process.exit(1); }
  ' "$MANIFEST" "$ARCHIVE_SHA256" "$SIG_SHA256" || die "provider.json disagrees with the pins or the installed gp"
  echo "acquire-pari: VERIFIED (no changes): $PDIR"
  echo "  $(cat "$VS")"
  exit 0
fi

# ── acquire ──
[ -n "$FROM" ] || die "--from <archive> is required (the Spark downloads nothing; fetch $URL_BASE/$ARCHIVE and $URL_BASE/$SIG elsewhere)"
[ -n "$SIGIN" ] || SIGIN=$FROM.asc
[ ! -e "$DIST" ] || die "$DIST exists without provider.json; inspect it by hand (nothing was changed)"
[ ! -e "$LOGS" ] || die "$LOGS exists without provider.json; inspect it by hand (nothing was changed)"
mkdir -p -m 0700 "$DL"

take() { # src name size sha — copy to a temp name, check, then rename into place
  local src=$1 name=$2 want_size=$3 want_sha=$4 part
  if [ -f "$DL/$name" ]; then return 0; fi
  [ -f "$src" ] && [ ! -L "$src" ] || die "$src is not a regular file"
  part=$(mktemp -p "$DL" ".in.XXXXXX")
  cp -- "$src" "$part"
  [ "$(size "$part")" = "$want_size" ] || { rm -f "$part"; die "$name: size differs from the pin"; }
  [ "$(sha "$part")" = "$want_sha" ] || { rm -f "$part"; die "$name: SHA-256 differs from the pin"; }
  chmod 0400 "$part"; mv -T -- "$part" "$DL/$name"
}
take "$FROM" "$ARCHIVE" "$ARCHIVE_SIZE" "$ARCHIVE_SHA256"
take "$SIGIN" "$SIG" "$SIG_SIZE" "$SIG_SHA256"
check_downloads

if [ ! -d "$TRUST" ]; then
  TT=$(mktemp -d -p "$PDIR" .trust.XXXXXX)
  emit_trust "$TT"; chmod 0444 "$TT"/*; chmod 0555 "$TT"; mv -T -- "$TT" "$TRUST"
fi
[ "$(sha "$TRUST/$KEY_FILE")" = "$KEY_SHA256" ] || die "trust key differs from its pin"
VALIDSIG=$(mktemp); trap 'rm -f "$VALIDSIG"' EXIT
check_signature "$VALIDSIG"
check_members

mkdir -m 0700 -- "$LOGS"
rm -rf -- "$BUILD"
mkdir -m 0700 -- "$BUILD"
trap 'rm -f "$VALIDSIG"; rm -rf -- "$BUILD"' EXIT
tar -xzf "$DL/$ARCHIVE" -C "$BUILD" --no-same-owner --no-same-permissions
[ "$(sha "$BUILD/$TOP/COPYING")" = "$COPYING_SHA256" ] || die "COPYING differs from its pin"
SRC=$BUILD/$TOP
BENV=(env -i PATH="$BUILD_PATH" HOME="$BUILD" LC_ALL=C CC="$CC_BIN")
GCC_VERSION=$("$CC_BIN" -dumpfullversion)
case $GCC_VERSION in 13.*) ;; *) die "gcc 13 is required (found $GCC_VERSION)";; esac

t0=$(date +%s)
# shellcheck disable=SC2086
(cd "$SRC" && "${BENV[@]}" ./Configure --prefix="$DIST" $CONFIGURE_FLAGS) > "$LOGS/configure.log" 2>&1 || { tail -20 "$LOGS/configure.log" >&2; die "Configure failed"; }
grep -q "^Building for: arm64 running linux (aarch64 kernel) 64-bit version" "$LOGS/configure.log" || die "Configure did not select the native aarch64 kernel"
grep -q -i "gmp" "$LOGS/configure.log" && grep -E -i "gmp" "$LOGS/configure.log" | grep -q -v -i "without" && die "Configure mentions GMP beyond --without-gmp: $(grep -i gmp "$LOGS/configure.log" | head -3)"
OBJDIR=$(cd "$SRC" && ls -d Olinux-aarch64) || die "no Olinux-aarch64 build directory"
t1=$(date +%s)
(cd "$SRC" && "${BENV[@]}" make -j"$JOBS" gp) > "$LOGS/build.log" 2>&1 || { tail -20 "$LOGS/build.log" >&2; die "make gp failed"; }
t2=$(date +%s)
# PARI's own suite: gp-sta and gp-dyn on every test; optional-package tests (elldata, galdata, seadata, galpol) are
# skipped by the suite itself because those packages are not installed. Any "BUG" or error line fails the acquire.
(cd "$SRC" && "${BENV[@]}" make -j"$JOBS" test-all) > "$LOGS/test-all.log" 2>&1 || { tail -40 "$LOGS/test-all.log" >&2; die "make test-all failed"; }
t3=$(date +%s)
TESTED=$(grep -c '^\* Testing ' "$LOGS/test-all.log" || true)
SKIPPED=$(grep -c '^! Skipping ' "$LOGS/test-all.log" || true)
BUGS=$(grep -c -E 'BUG|FAILED' "$LOGS/test-all.log" || true)
[ "$BUGS" = 0 ] || die "test-all reported $BUGS failing lines (see $LOGS/test-all.log)"
[ "$TESTED" -gt 0 ] || die "test-all ran no test"
grep '^! Skipping ' "$LOGS/test-all.log" | grep -q -v -E ': optional package [a-z]+ not installed\.$' && die "test-all skipped a test for a reason other than a missing optional package"
BENCH_STA=$(sed -n -E 's/^\+\+\+ Total bench for gp-sta is ([0-9]+)$/\1/p' "$LOGS/test-all.log")
BENCH_DYN=$(sed -n -E 's/^\+\+\+ Total bench for gp-dyn is ([0-9]+)$/\1/p' "$LOGS/test-all.log")
[ -n "$BENCH_STA" ] && [ -n "$BENCH_DYN" ] || die "test-all printed no bench total"
(cd "$SRC" && "${BENV[@]}" make install) > "$LOGS/install.log" 2>&1 || { tail -20 "$LOGS/install.log" >&2; die "make install failed"; }
t4=$(date +%s)
check_dist
chmod -R a-w "$DIST" "$LOGS"
GP=$(gp_exe)

MTMP=$(mktemp -p "$PDIR" .provider.XXXXXX)
env VERSION="$VERSION" ARCHIVE="$ARCHIVE" SIG="$SIG" URL_BASE="$URL_BASE" ARCHIVE_SHA256="$ARCHIVE_SHA256" ARCHIVE_SIZE="$ARCHIVE_SIZE" \
  SIG_SHA256="$SIG_SHA256" SIG_SIZE="$SIG_SIZE" SIGNER_FPR="$SIGNER_FPR" KEY_FILE="$KEY_FILE" KEY_SHA256="$KEY_SHA256" \
  CONFIGURE_FLAGS="$CONFIGURE_FLAGS" GCC_VERSION="$GCC_VERSION" JOBS="$JOBS" OBJDIR="$OBJDIR" GP_NAME="$GP_NAME" \
  TESTED="$TESTED" SKIPPED="$SKIPPED" BENCH_STA="$BENCH_STA" BENCH_DYN="$BENCH_DYN" SECS_CONFIGURE=$((t1 - t0)) SECS_BUILD=$((t2 - t1)) SECS_TEST=$((t3 - t2)) SECS_INSTALL=$((t4 - t3)) \
  COPYING_SHA256="$COPYING_SHA256" \
"$NODE" -e '
  const fs = require("fs"), crypto = require("crypto");
  const [out, pdir, root, gp, validsig, versionLine, skippedList] = process.argv.slice(1);
  const env = process.env;
  const bytes = fs.readFileSync(gp);
  const m = {
    schema: "zerobandwidth.riemann.provider/1",
    provider: "pari/" + env.VERSION,
    platform: "linux-aarch64",
    upstream: { project: "https://pari.math.u-bordeaux.fr/", download: "https://pari.math.u-bordeaux.fr/download.html", release: env.VERSION + " (STABLE)" },
    providerRoot: root,
    providerDir: pdir,
    providerDirRelative: "pari/" + env.VERSION,
    archive: { name: env.ARCHIVE, url: env.URL_BASE + "/" + env.ARCHIVE, path: pdir + "/download/" + env.ARCHIVE, sha256: env.ARCHIVE_SHA256, size: Number(env.ARCHIVE_SIZE) },
    signature: { name: env.SIG, url: env.URL_BASE + "/" + env.SIG, path: pdir + "/download/" + env.SIG, sha256: env.SIG_SHA256, size: Number(env.SIG_SIZE), signerFingerprint: env.SIGNER_FPR, gpgvStatus: validsig.trim() },
    trust: { key: { path: pdir + "/trust/" + env.KEY_FILE, sha256: env.KEY_SHA256, fingerprint: env.SIGNER_FPR } },
    build: {
      compiler: "/usr/bin/gcc " + env.GCC_VERSION,
      configure: "./Configure --prefix=" + pdir + "/dist " + env.CONFIGURE_FLAGS,
      kernel: "native PARI kernel for aarch64 (no GMP)",
      objdir: env.OBJDIR,
      make: "make -j" + env.JOBS + " gp; make -j" + env.JOBS + " test-all; make install",
      environment: "env -i PATH=/usr/bin:/bin HOME=<build dir> LC_ALL=C CC=/usr/bin/gcc",
      seconds: { configure: Number(env.SECS_CONFIGURE), build: Number(env.SECS_BUILD), testAll: Number(env.SECS_TEST), install: Number(env.SECS_INSTALL) },
    },
    executables: {
      gp: { path: gp, relativePath: "pari/" + env.VERSION + "/dist/bin/" + env.GP_NAME, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length, versionOutput: versionLine.trim() },
    },
    licence: { spdx: "GPL-2.0-or-later", copyingSha256: env.COPYING_SHA256, use: "external program only; never linked into Studio" },
    verification: {
      archiveSizeAndSha256: "pass",
      signatureSizeAndSha256: "pass",
      openpgpSignature: "pass (gpgv, keyring = the pinned key only, VALIDSIG " + env.SIGNER_FPR + ")",
      memberList: "pass",
      testAll: {
        result: "pass",
        command: "make -j" + env.JOBS + " test-all",
        testLines: Number(env.TESTED),
        each: "every test runs on gp-sta and gp-dyn and is compared with its expected output",
        skippedOptionalPackage: Number(env.SKIPPED),
        skipped: skippedList.split("\n").filter(Boolean),
        benchTotalMs: { "gp-sta": Number(env.BENCH_STA), "gp-dyn": Number(env.BENCH_DYN) },
      },
    },
    observedAt: new Date().toISOString(),
  };
  fs.writeFileSync(out, JSON.stringify(m, null, 2) + "\n");
' "$MTMP" "$PDIR" "$ROOT" "$GP" "$(cat "$VALIDSIG")" "$(env -i "$GP" --version-short)" "$(grep '^! Skipping ' "$LOGS/test-all.log" | sed -E 's/^! Skipping //')" < /dev/null
chmod 0444 "$MTMP"
mv -T -- "$MTMP" "$MANIFEST"
chmod 0555 "$TRUST"
rm -rf -- "$BUILD"
echo "acquire-pari: INSTALLED $PDIR"
echo "  gp  $GP  $(sha "$GP")"
echo "  test-all: $TESTED test lines passed, $SKIPPED skipped (optional packages not installed), $((t3 - t2)) s"
