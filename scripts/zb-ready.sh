#!/usr/bin/env bash
# Is this system ready to install ZeroBandwidth Studio? (2026-12-02)
#
#   bash scripts/zb-ready.sh                      interactive: asks how you work, sets up SSH if needed, checks the DGX
#   bash scripts/zb-ready.sh --check              check only, no questions, no changes (on the DGX itself, or with --host)
#   bash scripts/zb-ready.sh --mode split --host ALIAS [--user U --address A --port P] [--yes]
#                                                 non-interactive split setup: key, SSH alias, then the DGX check
#
# Two ways of working:
#   dgx    everything (editing, Git, tests, builds, the Studio) on the DGX Spark itself;
#   split  editing and Git on this machine (WSL or another dev box); every build, test and the Studio run on the DGX.
#          Then this script creates a dedicated SSH key, installs it on the DGX (you type the DGX password ONCE, to
#          ssh-copy-id; it is never stored), writes a Host entry with connection reuse, and proves a password-free
#          login, so tools and agents never need the password.
# It changes nothing else: every DGX check is read-only. It installs no packages, drivers or models; the report says
# what is missing and the installation guide (docs/CLEAN_INSTALL_AND_RECOVERY.md) says how to add it.
set -uo pipefail

MODE=""; HOST_ALIAS=""; USER_NAME=""; ADDRESS=""; PORT=22; ASSUME_YES=0; CHECK_ONLY=0; REMOTE_CHECK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --mode) MODE=$2; shift 2 ;; --host) HOST_ALIAS=$2; shift 2 ;; --user) USER_NAME=$2; shift 2 ;;
    --address) ADDRESS=$2; shift 2 ;; --port) PORT=$2; shift 2 ;; --yes) ASSUME_YES=1; shift ;;
    --check) CHECK_ONLY=1; shift ;; --remote-check) REMOTE_CHECK=1; shift ;;
    -h|--help) sed -n 2,17p "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

PASS=0; WARN=0; FAIL=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$*"; PASS=$((PASS + 1)); }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; WARN=$((WARN + 1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
ask()  { local prompt=$1 default=${2:-} reply; read -r -p "$prompt${default:+ [$default]}: " reply; echo "${reply:-$default}"; }
yes_no() { [ "$ASSUME_YES" = 1 ] && return 0; local r; read -r -p "$1 [y/N]: " r; [[ "$r" =~ ^[Yy] ]]; }

# ------------------------------------------------------------------------------------------- the DGX's own checks
dgx_checks() {
  echo "== DGX Spark: is it ready to install ZeroBandwidth Studio?"
  [ "$(uname -m)" = aarch64 ] && ok "architecture aarch64" || bad "architecture $(uname -m) (this release installs only on a DGX Spark, aarch64)"
  if [ -r /etc/os-release ]; then . /etc/os-release; [ "${VERSION_ID:-}" = 24.04 ] && ok "$PRETTY_NAME" || warn "$PRETTY_NAME (qualified on Ubuntu 24.04 / DGX OS)"; fi
  if command -v nvidia-smi >/dev/null; then
    local gpu driver; gpu="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -1)"; driver="$(nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -1)"
    [[ "$gpu" == *GB10* ]] && ok "GPU $gpu" || warn "GPU '$gpu' (the dgx-spark profile is qualified on GB10)"
    [[ "$driver" == 580.* ]] && ok "driver $driver" || warn "driver $driver (qualified on the 580 family)"
  else bad "nvidia-smi missing: install NVIDIA's DGX OS driver stack (Studio installs no driver)"; fi
  [ -x /usr/local/cuda/bin/ptxas ] && ok "CUDA ptxas present" || bad "/usr/local/cuda/bin/ptxas missing (CUDA 13 toolkit)"
  [ -x /usr/local/cuda/bin/nvcc ] && ok "CUDA nvcc present (the planner's GPU build)" || warn "nvcc missing: the Director's planner falls back to its CPU build"
  local py; py="$(python3.12 --version 2>/dev/null | awk '{print $2}')"
  [ "$py" = 3.12.3 ] && ok "Python 3.12.3" || bad "Python 3.12.3 required (found ${py:-none})"
  python3.12 -c 'import venv, ensurepip' 2>/dev/null && ok "python3.12-venv" || bad "python3.12-venv missing"
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # shellcheck source=/dev/null
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 && nvm use 22.22.2 >/dev/null 2>&1
  [ "$(node --version 2>/dev/null)" = v22.22.2 ] && ok "Node 22.22.2" || bad "Node 22.22.2 required (found $(node --version 2>/dev/null || echo none)); install it with nvm"
  [ "$(npm --version 2>/dev/null)" = 10.9.7 ] && ok "npm 10.9.7" || bad "npm 10.9.7 required (found $(npm --version 2>/dev/null || echo none))"
  local missing=() tool
  for tool in git curl tar cmake pkg-config make g++ ffmpeg ffprobe perl unzip zstd rsync; do command -v "$tool" >/dev/null || missing+=("$tool"); done
  [ ${#missing[@]} = 0 ] && ok "build and media tools present" || bad "missing tools: ${missing[*]} (sudo apt-get install them; see the installation guide)"
  local optional=()
  for tool in espeak-ng ninja; do command -v "$tool" >/dev/null || optional+=("$tool"); done
  [ ${#optional[@]} = 0 ] || warn "optional tools missing: ${optional[*]} (espeak-ng: the optional Voice designer; ninja: faster native builds)"
  # ldconfig lives in /usr/sbin, which an ordinary account's PATH lacks: the bare name reported an installed
  # libsndfile1 as missing (2026-12-12).
  # Read the whole cache first: under pipefail, `grep -q` closing the pipe early made ldconfig die of SIGPIPE, and an
  # installed libsndfile1 was reported missing in about 2 runs of 5 (2026-12-12).
  local libcache
  libcache="$(ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null)"
  grep -q libsndfile.so.1 <<<"$libcache" && ok "libsndfile1" || warn "libsndfile1 not found (sudo apt-get install libsndfile1)"
  local free_gb mem_gb
  free_gb="$(df -BG --output=avail "$HOME" | tail -1 | tr -dc 0-9)"
  [ "${free_gb:-0}" -ge 500 ] && ok "${free_gb} GB free in $HOME" || { [ "${free_gb:-0}" -ge 150 ] && warn "${free_gb} GB free: models alone need several hundred GB" || bad "${free_gb} GB free: not enough for the models"; }
  mem_gb="$(awk '/MemTotal/ {printf "%d", $2/1048576}' /proc/meminfo)"
  [ "$mem_gb" -ge 100 ] && ok "${mem_gb} GB unified memory" || warn "${mem_gb} GB memory (the Spark has 121 GB)"
  local port busy=()
  for port in 3000 8188 8090 8091 8092 8095; do ss -ltn "sport = :$port" 2>/dev/null | grep -q LISTEN && busy+=("$port"); done
  [ ${#busy[@]} = 0 ] && ok "Studio ports free (3000 8188 8090 8091 8092 8095)" || warn "ports in use: ${busy[*]} (fine if they are this Studio's own services)"
  systemctl --user show-environment >/dev/null 2>&1 && ok "systemd user manager" || bad "no systemd user manager for $USER"
  [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ] && ok "linger on (services survive logout)" || warn "linger off: sudo loginctl enable-linger $USER, if services should run while you are logged out"
  if [ -s "${HF_TOKEN_PATH:-${HF_HOME:-$HOME/.cache/huggingface}/token}" ] || [ -n "${HF_TOKEN:-}" ]; then ok "Hugging Face credential configured (value not read)"
  else warn "no Hugging Face credential: run 'hf auth login' and accept each gated model's terms before --models"; fi
  # The repository this checkout came from, or the official one when run from a downloaded copy.
  local source_url="${ZB_SOURCE_URL:-https://github.com/Nimdy/zerobandwidth-studio.git}"
  if timeout 15 git ls-remote "$source_url" HEAD >/dev/null 2>&1; then ok "source repository reachable ($source_url)"
  else warn "the source repository ($source_url) is not reachable from here: clone it where it is, and bring it as a Git bundle (installation guide)"; fi
  [ -e "$HOME/work/zb-studio/zerobandwidth-studio/.zb-next-slot" ] && ok "ZeroBandwidth Studio is already installed here (serving $(head -1 "$HOME/work/zb-studio/zerobandwidth-studio/.zb-next-slot"))" || true
  echo "== DGX: $PASS pass, $WARN warn, $FAIL fail"
  [ "$FAIL" = 0 ]
}

if [ "$REMOTE_CHECK" = 1 ]; then dgx_checks; exit $?; fi

# ------------------------------------------------------------------------------------------- how do you work?
echo "ZeroBandwidth Studio: is this system ready to install?"
if [ -z "$MODE" ]; then
  if [ "$CHECK_ONLY" = 1 ]; then MODE=$([ -n "$HOST_ALIAS" ] && echo split || echo dgx)
  else
    echo "  1) everything on the DGX Spark (edit, Git, tests, builds and the Studio)"
    echo "  2) split: edit and Git on THIS machine (WSL or a dev box); build, test and run on the DGX"
    case "$(ask 'Which one' 2)" in 1) MODE=dgx ;; *) MODE=split ;; esac
  fi
fi
case "$MODE" in dgx|split) ;; *) echo "--mode must be dgx or split" >&2; exit 2 ;; esac

if [ "$MODE" = dgx ]; then dgx_checks; exit $?; fi

# ------------------------------------------------------------------------------------------- split: this machine
echo "== this machine ($(uname -sm))"
for tool in git ssh scp ssh-keygen; do command -v "$tool" >/dev/null && ok "$tool" || bad "$tool missing"; done
command -v ssh-copy-id >/dev/null && ok "ssh-copy-id" || warn "ssh-copy-id missing (the key is then installed by hand)"
command -v gh >/dev/null && ok "GitHub CLI (gh)" || warn "gh missing: optional, used for pull requests"

key_login() { ssh -o BatchMode=yes -o ConnectTimeout=10 -o ControlPath=none "$1" true 2>/dev/null; }
HOST_ALIAS="${HOST_ALIAS:-$( [ "$ASSUME_YES" = 1 ] || [ "$CHECK_ONLY" = 1 ] && echo spark-dgx || ask 'A short name for the DGX in your SSH config' spark-dgx)}"
if [ "$CHECK_ONLY" = 0 ] && ! key_login "$HOST_ALIAS"; then
  KEY="$HOME/.ssh/zerobandwidth_${HOST_ALIAS//[^A-Za-z0-9_]/_}_ed25519"
  mkdir -p -m 700 "$HOME/.ssh"; touch "$HOME/.ssh/config"; chmod 600 "$HOME/.ssh/config"
  if ! grep -qE "^Host[[:space:]]+$HOST_ALIAS([[:space:]]|$)" "$HOME/.ssh/config"; then
    ADDRESS="${ADDRESS:-$( [ "$ASSUME_YES" = 1 ] && echo "" || ask 'The DGX address (IP or hostname)')}"
    USER_NAME="${USER_NAME:-$( [ "$ASSUME_YES" = 1 ] && echo "" || ask 'Your user name on the DGX' "$USER")}"
    [ -n "$ADDRESS" ] && [ -n "$USER_NAME" ] || { echo "the DGX address and user name are needed (--address, --user)" >&2; exit 2; }
    yes_no "Add Host $HOST_ALIAS ($USER_NAME@$ADDRESS:$PORT) to ~/.ssh/config?" || { echo "stopped"; exit 1; }
    printf '\n# ZeroBandwidth Studio DGX (scripts/zb-ready.sh)\nHost %s\n  HostName %s\n  User %s\n  Port %s\n  IdentityFile %s\n  ServerAliveInterval 30\n  ControlMaster auto\n  ControlPath ~/.ssh/cm-%%r@%%h:%%p\n  ControlPersist 8h\n' \
      "$HOST_ALIAS" "$ADDRESS" "$USER_NAME" "$PORT" "$KEY" >> "$HOME/.ssh/config"
    ok "Host $HOST_ALIAS written to ~/.ssh/config"
  elif ! ssh -G "$HOST_ALIAS" 2>/dev/null | grep -qxF "identityfile $KEY" || ssh -G "$HOST_ALIAS" 2>/dev/null | grep -qxE "pubkeyauthentication (no|false)|preferredauthentications [^p].*"; then
    yes_no "Put a key block for the existing Host $HOST_ALIAS at the top of ~/.ssh/config?" || { echo "stopped"; exit 1; }
    # The first value ssh reads for an option wins, so a block placed FIRST enables this key even where the existing
    # entry says PubkeyAuthentication no, without editing that entry. The old file is kept as ~/.ssh/config.zb-ready.bak.
    cp "$HOME/.ssh/config" "$HOME/.ssh/config.zb-ready.bak"
    { printf '# ZeroBandwidth Studio key (scripts/zb-ready.sh)\nHost %s\n  PubkeyAuthentication yes\n  PreferredAuthentications publickey,password\n  IdentitiesOnly yes\n  IdentityFile %s\n\n' "$HOST_ALIAS" "$KEY"; cat "$HOME/.ssh/config.zb-ready.bak"; } > "$HOME/.ssh/config.zb-ready.new"
    chmod 600 "$HOME/.ssh/config.zb-ready.new"; mv "$HOME/.ssh/config.zb-ready.new" "$HOME/.ssh/config"
    ok "key block for $HOST_ALIAS placed first in ~/.ssh/config (previous file: ~/.ssh/config.zb-ready.bak)"
  fi
  if [ ! -f "$KEY" ]; then
    yes_no "Create the SSH key $KEY (no passphrase, so tools can use it unattended)?" || { echo "stopped"; exit 1; }
    ssh-keygen -q -t ed25519 -N "" -C "zerobandwidth-studio $(hostname) -> $HOST_ALIAS" -f "$KEY" && ok "created $KEY"
  else ok "key $KEY exists"; fi
  echo "  Installing the public key on the DGX. If asked, type your DGX password once (it is not stored)."
  ssh-copy-id -i "$KEY.pub" "$HOST_ALIAS" >/dev/null 2>&1 || { bad "ssh-copy-id failed"; exit 1; }
fi
if key_login "$HOST_ALIAS"; then
  ok "password-free login to $HOST_ALIAS (key only, no shared connection)"
elif ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST_ALIAS" true 2>/dev/null; then
  warn "$HOST_ALIAS answers only through an open shared connection; a key login would survive it closing (run without --check)"
else
  bad "cannot reach $HOST_ALIAS without a password"; echo "== $PASS pass, $WARN warn, $FAIL fail"; exit 1
fi
echo "  Tools that run on the DGX use this alias (the default is spark-dgx): ZB_DGX_SSH=$HOST_ALIAS (scripts/deploy-dgx.sh, scripts/studio-dgx.sh)."
# The same checks, run on the DGX itself.
ssh -o BatchMode=yes "$HOST_ALIAS" 'bash -s -- --remote-check' < "$0"
rc=$?
echo "== this machine: $PASS pass, $WARN warn, $FAIL fail"
[ "$FAIL" = 0 ] && [ "$rc" = 0 ] && echo "READY: follow docs/CLEAN_INSTALL_AND_RECOVERY.md (§1–2) on the DGX." || echo "NOT READY: fix the FAIL lines above, then run this again."
[ "$FAIL" = 0 ] && [ "$rc" = 0 ]
