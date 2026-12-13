#!/usr/bin/env bash
# ACQUIRE AND PIN THE OFFICIAL LEAN 4 TOOLCHAIN AND THE PUBLISHED COMPACT-GRH EXPORTS (Riemann P00-T04, owner
# authorization 2026-12-01: "Proceed with the proposed ARM64 Lean toolchain and bounded export-verification route. Pin
# and verify all acquired artifacts.").
#
#   $HOME/.local/share/zerobandwidth/riemann-providers/lean/v4.35.0/
#     download/lean-4.35.0-linux_aarch64.tar.zst   the official release asset (0600), kept for re-verification
#     dist/                                          the archive's single top directory, stripped; read-only
#     dist-manifest.sha256                           SHA-256 of every regular file in dist/ (sorted), read-only
#     provider.json                                  pins, observed hashes, version output; read-only
#   $HOME/.local/share/zerobandwidth/riemann-providers/grh-compact-exports/mit-20261125/   (--exports)
#     SHA256SUMS, exports.sha256                     the publisher's checksum files (pinned here by our own hash)
#     challenge.ndjson.zst, compact-solution.ndjson.zst, schoenfeld-bound.tar.gz
#     provider.json
#
# Lean v4.35.0 is the toolchain every pinned formal source that this route checks names in its lean-toolchain file
# (grh-lean@72fead10 grh/ and grh-compact/, schoenfeld-rh-lean@0e52d7b1). v4.33.1 (the original submission) is not
# acquired: its readable edition is not a candidate for this host (registry LOCAL_REPLAY_BLOCKERS).
#
# Trust, in order (any failure aborts; nothing is extracted or kept from a failed step):
#   1. toolchain: byte size and SHA-256 equal to the GitHub release asset digest for tag v4.35.0 (commit eb6cafb7).
#      leanprover publishes no signature or transparency proof for its release assets; the asset digest is the only
#      publisher identity, and we record that.
#   2. the member list: exactly the pinned number of entries, one top directory, no absolute or '..' path, symlinks only
#      in lib/ naming a sibling file; its sorted name list must hash to the pin.
#   3. after extraction every regular file is hashed into dist-manifest.sha256, which must equal the pin; dist/ is then
#      made read-only. `lean --version` must name 4.35.0 and the release commit.
#   4. exports: SHA256SUMS and exports.sha256 must hash to the values pinned here (read once, 2026-12-01, over HTTPS
#      from math.mit.edu; they are not signed). Each .zst must match its SHA256SUMS line AND the pin below; each
#      decompressed stream (never written to disk here) must match exports.sha256 and the publisher's byte count.
# No sudo, no apt, no PATH change, no elan, no lake, no build. Callers use explicit paths.
#
# Usage: acquire-lean.sh                 acquire the toolchain, or re-verify an existing install
#        acquire-lean.sh --exports       acquire the published exports, or re-verify them
#        acquire-lean.sh --verify        verify both installs; no network
set -euo pipefail
umask 077

readonly ROOT=${RIEMANN_PROVIDER_ROOT:-$HOME/.local/share/zerobandwidth/riemann-providers}
readonly VERSION=v4.35.0
readonly RELEASE_COMMIT=eb6cafb7290e8bd5f2937522d8d804f58f02bafc
readonly ARCHIVE=lean-4.35.0-linux_aarch64.tar.zst
readonly ARCHIVE_URL=https://github.com/leanprover/lean4/releases/download/${VERSION}/${ARCHIVE}
readonly ARCHIVE_SHA256=c8f0f8a3920e839718b1343e6781fd80a3e9b1024fbcd7078eb30f54e806b028
readonly ARCHIVE_SIZE=594868592
readonly TOP=lean-4.35.0-linux_aarch64
readonly MEMBER_COUNT=18571
readonly MEMBER_NAMES_SHA256=83a30c72883ca92af3e7338a322f3829b9b2f8d5dfab9b76257f7175b7a83562
readonly SYMLINKS_SHA256=7915e0ace4f820c4bc4618d142fed0e6223cee86d3872e550d1ee7f59a006079
readonly DIST_MANIFEST_SHA256=58030a94787b6bb7fa8bac2de7beef4b2f6c51658827fea33b85cddc6de4a258
readonly DIST_FILES=17925
readonly TDIR=$ROOT/lean/$VERSION

readonly EXPORT_BASE=https://math.mit.edu/~drew/shortgrh
readonly EDIR=$ROOT/grh-compact-exports/mit-20261125
readonly SUMS_SHA256=245c3d994f61845f4d8e5f6d63ebf40158802018e5f16d6e161e6ff1eff06917
readonly EXPORTS_SUMS_SHA256=9ba41e35d5b0857fe18d5bbb4d8b1707bd5e6336e091470f60d5c5fbeba10d79
# name | compressed sha256 (SHA256SUMS) | uncompressed sha256 (exports.sha256, "" = none) | uncompressed bytes ("" = none)
readonly EXPORT_PINS="challenge.ndjson.zst|ddc9f046c1f4f60954fad7e903075016488385fdccd3f571495a6250b7a15a05|20eb99a04b40f6afe1b44931e7ee82b15208542517dc588ace9634acffc41694|354827875
compact-solution.ndjson.zst|d558294b0c2c659b76118cc8af8aa24c42464a22e1c0180440fa46997a4518c3|ab7b4223b9bd748a1aa68bdb63afb6d6264121fc834aadba7ba3d3796c32115b|5172274528
schoenfeld-bound.tar.gz|0c1fcdea71d15fa40abfadda964e654eddb1961596f095335314a14cb1d62ee6||"

die() { echo "acquire-lean: REFUSED: $*" >&2; exit 1; }
sha() { sha256sum -- "$1" | cut -c1-64; }
size() { stat -c %s -- "$1"; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

[ "$(uname -m)" = aarch64 ] || die "this provider is pinned for linux aarch64 (the DGX Spark); this host is $(uname -m)"

verify_archive() {
  local f=$1
  [ "$(size "$f")" = "$ARCHIVE_SIZE" ] || die "archive size $(size "$f") != $ARCHIVE_SIZE"
  [ "$(sha "$f")" = "$ARCHIVE_SHA256" ] || die "archive SHA-256 differs from the release asset digest"
}

verify_members() {
  local f=$1 list
  list=$(zstd -qdc -- "$f" | tar -tv) || die "archive listing failed"
  [ "$(printf '%s\n' "$list" | wc -l)" = "$MEMBER_COUNT" ] || die "member count differs from $MEMBER_COUNT"
  [ "$(zstd -qdc -- "$f" | tar -t | LC_ALL=C sort | sha256sum | cut -c1-64)" = "$MEMBER_NAMES_SHA256" ] || die "member names differ from the pin"
  printf '%s\n' "$list" | awk '{print $6}' | grep -v "^$TOP/" >/dev/null && die "a member lies outside $TOP/"
  printf '%s\n' "$list" | awk '{print $6}' | grep -E '(^/|(^|/)\.\.(/|$))' >/dev/null && die "absolute or .. member path"
  printf '%s\n' "$list" | cut -c1 | grep -v -E '^[-dl]$' >/dev/null && die "a member is neither file, directory nor symlink"
  # Symlinks: only lib/<name> -> <sibling name without a slash>.
  printf '%s\n' "$list" | awk '$1 ~ /^l/ {print $6, $8}' | while read -r name target; do
    case $name in "$TOP"/lib/*/*) die "nested symlink $name";; "$TOP"/lib/*) ;; *) die "symlink outside lib/: $name";; esac
    case $target in */*|.*|'') die "symlink $name leaves its directory";; esac
  done
}

write_dist_manifest() {
  (cd "$TDIR/dist" && find . -type f -printf '%P\n' | LC_ALL=C sort | while IFS= read -r f; do printf '%s  %s\n' "$(sha "$f")" "$f"; done) > "$1"
}

verify_dist() {
  [ -d "$TDIR/dist" ] || die "not installed: $TDIR/dist"
  local m; m=$(mktemp); write_dist_manifest "$m"
  [ "$(wc -l < "$m")" = "$DIST_FILES" ] || { rm -f "$m"; die "installed file count differs from $DIST_FILES"; }
  [ "$(sha "$m")" = "$DIST_MANIFEST_SHA256" ] || { rm -f "$m"; die "installed files differ from the pinned manifest (drift)"; }
  cmp -s "$m" "$TDIR/dist-manifest.sha256" || { rm -f "$m"; die "dist-manifest.sha256 differs from the installed files"; }
  rm -f "$m"
  [ "$(cd "$TDIR/dist" && find . -type l -printf '%P -> %l\n' | LC_ALL=C sort | sha256sum | cut -c1-64)" = "$SYMLINKS_SHA256" ] || die "installed symlinks differ from the pin"
  local v; v=$(env -i PATH="$TDIR/dist/bin:/usr/bin:/bin" "$TDIR/dist/bin/lean" --version)
  case $v in *"version 4.35.0, aarch64-unknown-linux-gnu, commit $RELEASE_COMMIT"*) ;; *) die "lean --version: $v";; esac
  echo "$v"
}

acquire_toolchain() {
  if [ -f "$TDIR/provider.json" ]; then
    verify_archive "$TDIR/download/$ARCHIVE"; verify_dist >/dev/null
    echo "acquire-lean: toolchain $VERSION already installed and verified at $TDIR"; return
  fi
  [ -e "$TDIR" ] && die "$TDIR exists without provider.json; inspect and remove it by hand"
  local stage; stage=$(mktemp -d "$ROOT/.lean-stage.XXXXXX")
  trap 'chmod -R u+w "$stage" 2>/dev/null; rm -rf "$stage"' EXIT
  mkdir -p "$stage/download" "$stage/dist"
  curl -sSfL --proto '=https' --tlsv1.2 -o "$stage/download/$ARCHIVE" "$ARCHIVE_URL"
  verify_archive "$stage/download/$ARCHIVE"
  verify_members "$stage/download/$ARCHIVE"
  zstd -qdc -- "$stage/download/$ARCHIVE" | tar -x --no-same-owner --no-same-permissions --strip-components=1 -C "$stage/dist"
  mkdir -p "$(dirname "$TDIR")"; mv "$stage" "$TDIR"; trap - EXIT
  write_dist_manifest "$TDIR/dist-manifest.sha256"
  local v; v=$(verify_dist)
  chmod -R a-w "$TDIR/dist"; chmod a-w "$TDIR/dist-manifest.sha256"
  cat > "$TDIR/provider.json" <<EOF
{"schema":"zerobandwidth.riemann.provider-install/1","providerId":"lean/$VERSION","platform":"linux-aarch64","observedAt":"$(now)",
 "archive":{"url":"$ARCHIVE_URL","sha256":"$ARCHIVE_SHA256","size":$ARCHIVE_SIZE,"digestSource":"GitHub release asset digest","signature":"none published"},
 "releaseCommit":"$RELEASE_COMMIT","memberCount":$MEMBER_COUNT,"memberNamesSha256":"$MEMBER_NAMES_SHA256",
 "distManifestSha256":"$DIST_MANIFEST_SHA256","distFiles":$DIST_FILES,"symlinksSha256":"$SYMLINKS_SHA256","versionOutput":"$v"}
EOF
  chmod a-w "$TDIR/provider.json"
  echo "acquire-lean: installed $VERSION at $TDIR ($v)"
}

pin_field() { printf '%s\n' "$EXPORT_PINS" | awk -F'|' -v n="$1" -v k="$2" '$1 == n {print $k}'; }

verify_export() {
  local name=$1 f=$EDIR/$1 c u n line
  c=$(pin_field "$name" 2); u=$(pin_field "$name" 3); n=$(pin_field "$name" 4)
  [ -f "$f" ] || die "missing $f"
  [ "$(sha "$f")" = "$c" ] || die "$name: SHA-256 differs from the pin"
  line=$(grep -E "^[0-9a-f]{64}  $name\$" "$EDIR/SHA256SUMS") || die "$name is not listed in SHA256SUMS"
  [ "${line:0:64}" = "$c" ] || die "$name: SHA256SUMS lists a different hash"
  if [ -n "$u" ]; then
    grep -q "^$u " "$EDIR/exports.sha256" || die "$name: uncompressed pin is not in exports.sha256"
    local out; out=$(zstd -qdc -- "$f" | sha256sum | cut -c1-64)
    [ "$out" = "$u" ] || die "$name: decompressed SHA-256 $out != $u"
    [ "$(zstd -qdc -- "$f" | wc -c)" = "$n" ] || die "$name: decompressed size differs from $n"
  fi
  echo "acquire-lean: $name verified (compressed $c${u:+, decompressed $u, $n bytes})"
}

acquire_exports() {
  mkdir -p -m 700 "$EDIR"
  for f in SHA256SUMS exports.sha256; do
    if [ ! -f "$EDIR/$f" ]; then
      curl -sSfL --proto '=https' --tlsv1.2 -o "$EDIR/$f.part" "$EXPORT_BASE/$f"; mv "$EDIR/$f.part" "$EDIR/$f"
    fi
  done
  [ "$(sha "$EDIR/SHA256SUMS")" = "$SUMS_SHA256" ] || die "SHA256SUMS differs from the pinned copy"
  [ "$(sha "$EDIR/exports.sha256")" = "$EXPORTS_SUMS_SHA256" ] || die "exports.sha256 differs from the pinned copy"
  printf '%s\n' "$EXPORT_PINS" | cut -d'|' -f1 | while read -r name; do
    if [ ! -f "$EDIR/$name" ]; then
      curl -sSfL --proto '=https' --tlsv1.2 -o "$EDIR/$name.part" "$EXPORT_BASE/$name"
      [ "$(sha "$EDIR/$name.part")" = "$(pin_field "$name" 2)" ] || { rm -f "$EDIR/$name.part"; die "$name: downloaded bytes differ from the pin"; }
      mv "$EDIR/$name.part" "$EDIR/$name"
    fi
    verify_export "$name"
    chmod a-w "$EDIR/$name"
  done
  chmod a-w "$EDIR/SHA256SUMS" "$EDIR/exports.sha256"
  [ -f "$EDIR/provider.json" ] || { printf '{"schema":"zerobandwidth.riemann.provider-install/1","providerId":"grh-compact-exports/mit-20261125","observedAt":"%s","source":"%s","checksumFiles":{"SHA256SUMS":"%s","exports.sha256":"%s"},"signature":"none published; HTTPS only"}\n' "$(now)" "$EXPORT_BASE/" "$SUMS_SHA256" "$EXPORTS_SUMS_SHA256" > "$EDIR/provider.json"; chmod a-w "$EDIR/provider.json"; }
}

case "${1:-}" in
  "") acquire_toolchain ;;
  --exports) acquire_exports ;;
  --verify)
    verify_archive "$TDIR/download/$ARCHIVE"; verify_dist
    [ "$(sha "$EDIR/SHA256SUMS")" = "$SUMS_SHA256" ] || die "SHA256SUMS drift"
    [ "$(sha "$EDIR/exports.sha256")" = "$EXPORTS_SUMS_SHA256" ] || die "exports.sha256 drift"
    printf '%s\n' "$EXPORT_PINS" | cut -d'|' -f1 | while read -r name; do verify_export "$name"; done ;;
  *) echo "usage: $0 [--exports | --verify]" >&2; exit 2 ;;
esac
