#!/usr/bin/env bash
# ACQUIRE AND PIN THE OFFICIAL age PROVIDER (Riemann P05-T01, owner authorization 2026-12-01).
#
# Installs the upstream age v1.3.2 linux-arm64 release into an isolated, versioned provider directory:
#   $HOME/.local/share/zerobandwidth/riemann-providers/age/v1.3.2/
#     download/      archive + .proof (0700), kept for re-verification
#     trust/         the submitter keys and Sigsum policy this script pins (read-only)
#     dist/          age, age-keygen, LICENSE only (read-only; no plugins, no age-inspect)
#     provider.json  hashes, sizes, version output, verification results, observedAt (read-only)
# No sudo, no apt, no PATH change, no plugin. Callers use the explicit paths in provider.json.
#
# Order of trust (any failure aborts and leaves nothing extracted):
#   1. byte size and SHA-256 of the archive and the proof against the pins below (GitHub release asset digests);
#   2. the Sigsum proof, verified by sigsum-verify.mjs (pure Node) against age's published submitter keys
#      (age SIGSUM.md @ v1.3.2) and the named policy sigsum-generic-2025-1 (sigsum-go v0.13.1 builtin policy);
#   3. the archive member list must be EXACTLY the nine entries below, all regular files under one directory;
#   4. only age/age, age/age-keygen and age/LICENSE are extracted (--no-same-owner --no-same-permissions) and each must
#      match its pinned SHA-256 and size; the Go build info must name filippo.io/age v1.3.2 at the release commit.
# A second run finds provider.json and only re-verifies; it downloads and writes nothing.
#
# Usage: acquire-age.sh              acquire, or verify an existing install
#        acquire-age.sh --verify     verify only; fail if not installed (no network)
#        acquire-age.sh --emit-trust <dir>   write the pinned trust files into <dir> and exit (no network)
set -euo pipefail
umask 077

readonly VERSION=v1.3.2
readonly PLATFORM=linux-arm64
readonly ARCHIVE=age-${VERSION}-${PLATFORM}.tar.gz
readonly PROOF=${ARCHIVE}.proof
readonly URL_BASE=https://github.com/FiloSottile/age/releases/download/${VERSION}
readonly ARCHIVE_SHA256=6b8dc4333c53a5a57c9e5834e3a48f92605d7154014cd07269ff3327db5d37f4
readonly ARCHIVE_SIZE=17771923
readonly PROOF_SHA256=a174de2bf22a72efedd1a779cbee8b7d5605b41a25fae085807003b4abf5688e
readonly PROOF_SIZE=1921
readonly RELEASE_COMMIT=b74dce4cdbe35b5e5f66c06d9612b72f89028758
readonly KEYS_FILE=age-sigsum-key.pub
readonly KEYS_SHA256=ca60c0504ac65cc43ef180a34579ce6ed8f909b9136afef0ca42c88280f42cdc
readonly POLICY_NAME=sigsum-generic-2025-1
readonly POLICY_FILE=${POLICY_NAME}.builtin-policy
readonly POLICY_SHA256=666d9d0b9ab2e4019769c42eaccd7d6d502a9abac45979bb9b08b7213e4f53e3
readonly EXPECTED_MEMBERS="age/
age/LICENSE
age/age
age/age-inspect
age/age-keygen
age/age-plugin-batchpass
age/age-plugin-pq
age/age-plugin-tag
age/age-plugin-tagpq"
readonly INSTALL_MEMBERS=(age/age age/age-keygen age/LICENSE)
declare -rA PIN_SHA256=(
  [age]=41b072352f4561018949623c674d16ef704019b9108a9bbdbd21292efebfc94f
  [age-keygen]=00b549cebf68302893fc489830f37e706712689ca877f84d85439d700d2997c7
  [LICENSE]=afbdb4e07a359499db587ae632815809b1fc1670a92d5449af112ce9a67833a2
)
declare -rA PIN_SIZE=([age]=6540637 [age-keygen]=3854433 [LICENSE]=2975)

die() { echo "acquire-age: REFUSED: $*" >&2; exit 1; }
sha() { sha256sum -- "$1" | cut -c1-64; }
size() { stat -c %s -- "$1"; }

# The trust inputs, verbatim from upstream (sources and commits in scripts/riemann/dependency-lock.json).
emit_trust() {
  local dir=$1
  # age SIGSUM.md @ v1.3.2 (b74dce4c): the age-sigsum-key.pub heredoc.
  cat > "$dir/$KEYS_FILE" <<'EOF'
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM1WpnEswJLPzvXJDiswowy48U+G+G1kmgwUE2eaRHZG
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAz2WM5CyPLqiNjk7CLl4roDXwKhQ0QExXLebukZEZFS
EOF
  # sigsum-go v0.13.1 (c537b12e) pkg/policy/builtin/sigsum-generic-2025-1.builtin-policy, byte for byte.
  cat > "$dir/$POLICY_FILE" <<'EOF'
# This is a Sigsum trust policy that has been vetted by the Sigsum project
# See https://git.glasklar.is/sigsum/project/documentation/-/blob/main/policy-maintenance.md

# https://git.glasklar.is/glasklar/services/sigsum-logs/-/blob/main/instances/seasalp.md (accessed 2025-12-04)
log 0ec7e16843119b120377a73913ac6acbc2d03d82432e2c36b841b09a95841f25 https://seasalp.glasklar.is

# https://ginkgo.tlog.mullvad.net/about (accessed 2025-12-04)
log f00c159663d09bbda6131ee1816863b6adcacfe80b0b288000b11aba8fe38314 https://ginkgo.tlog.mullvad.net

# https://git.glasklar.is/glasklar/services/witnessing/-/blob/main/witness.glasklar.is/about.md (accessed 2025-12-04)
witness witness.glasklar.is            b2106db9065ec97f25e09c18839216751a6e26d8ed8b41e485a563d3d1498536

# https://witness.mullvad.net/about (accessed 2025-12-04)
witness witness.mullvad.net            15d6d0141543247b74bab3c1076372d9c894f619c376d64b29aa312cc00f61ad

# https://github.com/tillitis/tillitis.se-tillitis-witness-1/blob/main/about.md (accessed 2025-12-04)
witness tillitis.se/tillitis-witness-1 076be8c9ee7ea60916f0df3608c945d7730082ecb37749dad2c9ed339fea770c

# Requiring 2 of 3 is intended to give reasonable balance between security and availability.
group quorum-rule 2 witness.glasklar.is witness.mullvad.net tillitis.se/tillitis-witness-1

quorum quorum-rule
EOF
  [ "$(sha "$dir/$KEYS_FILE")" = "$KEYS_SHA256" ] || die "submitter key text does not match its pin"
  [ "$(sha "$dir/$POLICY_FILE")" = "$POLICY_SHA256" ] || die "policy text does not match its pin"
}

if [ "${1:-}" = "--emit-trust" ]; then
  [ $# -eq 2 ] && [ -d "$2" ] || { echo "usage: acquire-age.sh --emit-trust <existing dir>" >&2; exit 2; }
  emit_trust "$2"
  exit 0
fi
MODE=auto
if [ "${1:-}" = "--verify" ]; then MODE=verify; shift; fi
[ $# -eq 0 ] || { echo "usage: acquire-age.sh [--verify | --emit-trust <dir>]" >&2; exit 2; }
[ "$(id -u)" != 0 ] || die "do not run as root"

readonly HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
readonly VERIFIER=$HERE/sigsum-verify.mjs
readonly NODE=${ZB_NODE:-$HOME/.nvm/versions/node/v22.22.2/bin/node}
[ -x "$NODE" ] || die "node not found at $NODE (set ZB_NODE to an explicit path)"
[ -f "$VERIFIER" ] || die "verifier missing: $VERIFIER"
readonly ROOT=$HOME/.local/share/zerobandwidth/riemann-providers
readonly PDIR=$ROOT/age/$VERSION
readonly DL=$PDIR/download TRUST=$PDIR/trust DIST=$PDIR/dist TMPX=$PDIR/bin-tmp MANIFEST=$PDIR/provider.json
# Archive checks are platform-independent; executing the binaries is not. Checked before anything runs them.
check_platform() { [ "$(uname -s)-$(uname -m)" = "Linux-aarch64" ] || die "this provider is linux-arm64 only (host is $(uname -s)-$(uname -m))"; }

# Checks the archive and proof against their pins; never modifies them.
check_downloads() {
  [ -f "$DL/$ARCHIVE" ] && [ ! -L "$DL/$ARCHIVE" ] || die "archive missing: $DL/$ARCHIVE"
  [ -f "$DL/$PROOF" ] && [ ! -L "$DL/$PROOF" ] || die "proof missing: $DL/$PROOF"
  [ "$(size "$DL/$ARCHIVE")" = "$ARCHIVE_SIZE" ] || die "archive size $(size "$DL/$ARCHIVE") != $ARCHIVE_SIZE"
  [ "$(sha "$DL/$ARCHIVE")" = "$ARCHIVE_SHA256" ] || die "archive SHA-256 does not match the pin"
  [ "$(size "$DL/$PROOF")" = "$PROOF_SIZE" ] || die "proof size $(size "$DL/$PROOF") != $PROOF_SIZE"
  [ "$(sha "$DL/$PROOF")" = "$PROOF_SHA256" ] || die "proof SHA-256 does not match the pin"
}

# Runs the Sigsum verifier over the archive BYTES (it hashes the file itself); prints the JSON report to $1.
check_sigsum() {
  local out=$1
  set +e
  "$NODE" "$VERIFIER" --proof "$DL/$PROOF" --keys "$TRUST/$KEYS_FILE" --policy "$TRUST/$POLICY_FILE" \
    --file "$DL/$ARCHIVE" --policy-name "$POLICY_NAME" > "$out"
  local rc=$?
  set -e
  [ $rc -eq 0 ] || { cat "$out" >&2; die "Sigsum proof did not verify (exit $rc)"; }
}

# The archive must contain exactly the expected entries: one directory and regular files, no links or devices.
check_members() {
  local names types
  names=$(tar -tzf "$DL/$ARCHIVE" | LC_ALL=C sort)
  [ "$names" = "$EXPECTED_MEMBERS" ] || die "archive members differ from the expected list: $(echo "$names" | tr '\n' ' ')"
  types=$(tar -tvzf "$DL/$ARCHIVE" | cut -c1 | LC_ALL=C sort | uniq -c | tr -s ' ' | tr '\n' ';')
  [ "$types" = " 8 -; 1 d;" ] || die "archive holds a non-regular member (type counts: $types)"
}

# Hashes, sizes, version and build info of the installed files; dies on any difference from the pins.
check_dist() {
  local name
  [ -d "$DIST" ] && [ ! -L "$DIST" ] || die "dist missing"
  [ "$(cd "$DIST" && find . -mindepth 1 -printf '%y %P\n' | LC_ALL=C sort | tr '\n' ';')" = "f LICENSE;f age;f age-keygen;" ] \
    || die "dist holds unexpected entries"
  for name in age age-keygen LICENSE; do
    [ "$(size "$DIST/$name")" = "${PIN_SIZE[$name]}" ] || die "$name size differs from the pin"
    [ "$(sha "$DIST/$name")" = "${PIN_SHA256[$name]}" ] || die "$name SHA-256 differs from the pin"
  done
  [ "$("$DIST/age" --version)" = "$VERSION" ] || die "age --version is not $VERSION"
  [ "$("$DIST/age-keygen" --version)" = "$VERSION" ] || die "age-keygen --version is not $VERSION"
  for name in age age-keygen; do
    grep -a -q -F "$(printf 'mod\tfilippo.io/age\t%s' "$VERSION")" "$DIST/$name" || die "$name build info does not name filippo.io/age $VERSION"
    grep -a -q -F "$(printf 'build\tvcs.revision=%s' "$RELEASE_COMMIT")" "$DIST/$name" || die "$name build info does not name the release commit"
  done
}

buildinfo() { grep -a -E $'^(mod|dep|build)\t' "$1" | tr -cd '[:print:]\t\n' | awk '!seen[$0]++' || true; }

if [ ! -d "$PDIR" ]; then
  [ "$MODE" != verify ] || die "not installed (no $PDIR)"
  mkdir -p -m 0700 "$PDIR"
fi
exec {LOCK}>>"$PDIR/.lock"
flock -n "$LOCK" || die "another acquire-age.sh holds $PDIR/.lock"

if [ -f "$MANIFEST" ] || [ "$MODE" = verify ]; then
  # ── verify only: no download, no write ──
  [ -f "$MANIFEST" ] || die "not installed (no $MANIFEST)"
  check_downloads
  [ "$(sha "$TRUST/$KEYS_FILE")" = "$KEYS_SHA256" ] && [ "$(sha "$TRUST/$POLICY_FILE")" = "$POLICY_SHA256" ] || die "trust files differ from their pins"
  REPORT=$(mktemp); trap 'rm -f "$REPORT"' EXIT
  check_sigsum "$REPORT"
  check_members
  check_platform
  check_dist
  [ ! -e "$TMPX" ] || die "a leftover $TMPX exists"
  [ -z "$(find "$DIST" "$MANIFEST" "$TRUST" -perm /222 -print -quit)" ] || die "dist, trust or provider.json is writable"
  "$NODE" -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const want = { age: process.argv[2], "age-keygen": process.argv[3], LICENSE: process.argv[4] };
    for (const [k, v] of Object.entries(want)) if (m.executables[k]?.sha256 !== v && m.files?.[k]?.sha256 !== v) { console.error("provider.json disagrees on " + k); process.exit(1); }
    if (m.archive.sha256 !== process.argv[5] || m.proof.sha256 !== process.argv[6]) { console.error("provider.json disagrees on archive/proof"); process.exit(1); }
  ' "$MANIFEST" "${PIN_SHA256[age]}" "${PIN_SHA256[age-keygen]}" "${PIN_SHA256[LICENSE]}" "$ARCHIVE_SHA256" "$PROOF_SHA256" || die "provider.json disagrees with the pins"
  echo "acquire-age: VERIFIED (no changes): $PDIR"
  echo "  sigsum: $("$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(r.checks.map(c=>c.id+"="+(c.ok?"pass":"FAIL")).join(" "))' "$REPORT")"
  exit 0
fi

# ── acquire ──
[ ! -e "$DIST" ] || die "$DIST exists without provider.json; inspect it by hand (nothing was changed)"
for d in "$ROOT" "$ROOT/age" "$PDIR" "$DL"; do mkdir -p -m 0700 "$d"; chmod 0700 "$d"; done
rm -rf -- "$TMPX"

fetch() { # url name size sha — download to a temp name, check, then rename into place
  local url=$1 name=$2 want_size=$3 want_sha=$4 part
  if [ -f "$DL/$name" ]; then return 0; fi
  part=$(mktemp -p "$DL" ".dl.XXXXXX")
  curl -sSfL --proto '=https' --tlsv1.2 --max-filesize $((want_size + 1)) -o "$part" "$url" || { rm -f "$part"; die "download failed: $url"; }
  [ "$(size "$part")" = "$want_size" ] || { rm -f "$part"; die "$name: downloaded size differs from the pin"; }
  [ "$(sha "$part")" = "$want_sha" ] || { rm -f "$part"; die "$name: downloaded SHA-256 differs from the pin"; }
  chmod 0400 "$part"; mv -T -- "$part" "$DL/$name"
}
fetch "$URL_BASE/$ARCHIVE" "$ARCHIVE" "$ARCHIVE_SIZE" "$ARCHIVE_SHA256"
fetch "$URL_BASE/$PROOF" "$PROOF" "$PROOF_SIZE" "$PROOF_SHA256"
check_downloads

if [ ! -d "$TRUST" ]; then
  TT=$(mktemp -d -p "$PDIR" .trust.XXXXXX)
  emit_trust "$TT"; chmod 0444 "$TT"/*; chmod 0555 "$TT"; mv -T -- "$TT" "$TRUST"
fi
[ "$(sha "$TRUST/$KEYS_FILE")" = "$KEYS_SHA256" ] && [ "$(sha "$TRUST/$POLICY_FILE")" = "$POLICY_SHA256" ] || die "trust files differ from their pins"

SIGSUM_REPORT=$(mktemp); trap 'rm -f "$SIGSUM_REPORT"' EXIT
check_sigsum "$SIGSUM_REPORT"
check_members

check_platform
mkdir -m 0700 -- "$TMPX"
trap 'rm -f "$SIGSUM_REPORT"; rm -rf -- "$TMPX"' EXIT
tar -xzf "$DL/$ARCHIVE" -C "$TMPX" --no-same-owner --no-same-permissions -- "${INSTALL_MEMBERS[@]}"
[ "$(cd "$TMPX" && find . -mindepth 1 -printf '%y %P\n' | LC_ALL=C sort | tr '\n' ';')" = "d age;f age/LICENSE;f age/age;f age/age-keygen;" ] \
  || die "extraction produced unexpected entries"
for name in age age-keygen LICENSE; do
  [ "$(size "$TMPX/age/$name")" = "${PIN_SIZE[$name]}" ] && [ "$(sha "$TMPX/age/$name")" = "${PIN_SHA256[$name]}" ] || die "extracted $name differs from its pin"
done
chmod 0555 "$TMPX/age/age" "$TMPX/age/age-keygen"; chmod 0444 "$TMPX/age/LICENSE"
mv -T -- "$TMPX/age" "$DIST"
rmdir -- "$TMPX"
chmod 0555 "$DIST"
check_dist

# provider.json: written to a temp name, then renamed into place and made read-only.
MTMP=$(mktemp -p "$PDIR" .provider.XXXXXX)
EXCLUDED=$(for m in $EXPECTED_MEMBERS; do case $m in age/|age/age|age/age-keygen|age/LICENSE) ;; *) printf '%s %s %s\n' "$m" "$(tar -xzOf "$DL/$ARCHIVE" "$m" | sha256sum | cut -c1-64)" "$(tar -xzOf "$DL/$ARCHIVE" "$m" | wc -c)";; esac; done)
env ARCHIVE="$ARCHIVE" PROOF="$PROOF" URL_BASE="$URL_BASE" ARCHIVE_SHA256="$ARCHIVE_SHA256" ARCHIVE_SIZE="$ARCHIVE_SIZE" \
  PROOF_SHA256="$PROOF_SHA256" PROOF_SIZE="$PROOF_SIZE" RELEASE_COMMIT="$RELEASE_COMMIT" KEYS_FILE="$KEYS_FILE" \
  KEYS_SHA256="$KEYS_SHA256" POLICY_NAME="$POLICY_NAME" POLICY_FILE="$POLICY_FILE" POLICY_SHA256="$POLICY_SHA256" \
  SHA_age="${PIN_SHA256[age]}" SHA_age_keygen="${PIN_SHA256[age-keygen]}" SHA_LICENSE="${PIN_SHA256[LICENSE]}" \
  SIZE_age="${PIN_SIZE[age]}" SIZE_age_keygen="${PIN_SIZE[age-keygen]}" SIZE_LICENSE="${PIN_SIZE[LICENSE]}" \
"$NODE" -e '
  const fs = require("fs");
  const [out, sigsum, pdir, root, excluded, biAge, biKeygen, ageVer, keygenVer] = process.argv.slice(1);
  const env = process.env;
  const file = (name, extra = {}) => ({ path: pdir + "/dist/" + name, relativePath: "age/v1.3.2/dist/" + name, sha256: env["SHA_" + name.replace("-", "_")], size: Number(env["SIZE_" + name.replace("-", "_")]), ...extra });
  const m = {
    schema: "zerobandwidth.riemann.provider/1",
    provider: "age/v1.3.2",
    platform: "linux-arm64",
    upstream: { project: "https://github.com/FiloSottile/age", tag: "v1.3.2", commit: env.RELEASE_COMMIT, release: "https://github.com/FiloSottile/age/releases/tag/v1.3.2" },
    providerRoot: root,
    providerDir: pdir,
    providerDirRelative: "age/v1.3.2",
    archive: { name: env.ARCHIVE, url: env.URL_BASE + "/" + env.ARCHIVE, path: pdir + "/download/" + env.ARCHIVE, sha256: env.ARCHIVE_SHA256, size: Number(env.ARCHIVE_SIZE) },
    proof: { name: env.PROOF, url: env.URL_BASE + "/" + env.PROOF, path: pdir + "/download/" + env.PROOF, sha256: env.PROOF_SHA256, size: Number(env.PROOF_SIZE) },
    trust: { submitterKeys: { path: pdir + "/trust/" + env.KEYS_FILE, sha256: env.KEYS_SHA256 }, policy: { name: env.POLICY_NAME, path: pdir + "/trust/" + env.POLICY_FILE, sha256: env.POLICY_SHA256 } },
    executables: {
      age: file("age", { versionOutput: ageVer, buildInfo: biAge.split("\n").filter(Boolean) }),
      "age-keygen": file("age-keygen", { versionOutput: keygenVer, buildInfo: biKeygen.split("\n").filter(Boolean) }),
    },
    files: { LICENSE: file("LICENSE", { spdx: "BSD-3-Clause" }) },
    excludedArchiveMembers: excluded.split("\n").filter(Boolean).map((l) => { const [member, sha256, size] = l.split(" "); return { member, sha256, size: Number(size), installed: false, reason: "not needed; plugins are not authorized" }; }),
    verification: {
      archiveSizeAndSha256: "pass",
      proofSizeAndSha256: "pass",
      sigsum: JSON.parse(fs.readFileSync(sigsum, "utf8")),
      memberList: "pass (exactly 9 entries: 1 directory, 8 regular files)",
      extractedHashes: "pass",
      versionOutput: "pass",
      buildInfo: "pass (mod filippo.io/age v1.3.2, vcs.revision " + env.RELEASE_COMMIT + ")",
    },
    extraction: "tar -xzf --no-same-owner --no-same-permissions, members age/age age/age-keygen age/LICENSE only",
    observedAt: new Date().toISOString(),
  };
  fs.writeFileSync(out, JSON.stringify(m, null, 2) + "\n");
' "$MTMP" "$SIGSUM_REPORT" "$PDIR" "$ROOT" "$EXCLUDED" "$(buildinfo "$DIST/age")" "$(buildinfo "$DIST/age-keygen")" "$("$DIST/age" --version)" "$("$DIST/age-keygen" --version)" \
  < /dev/null
chmod 0444 "$MTMP"
mv -T -- "$MTMP" "$MANIFEST"
chmod 0555 "$TRUST"
echo "acquire-age: INSTALLED $PDIR"
echo "  age        $DIST/age        ${PIN_SHA256[age]}"
echo "  age-keygen $DIST/age-keygen ${PIN_SHA256[age-keygen]}"
