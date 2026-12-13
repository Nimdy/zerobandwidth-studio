#!/usr/bin/env bash
# The security notice the installers and start scripts print (owner, 2026-11-23: "Include a clear security warning in
# the documentation and installation process"). Sourced by scripts/spark/setup-studio.sh, scripts/spark/up-studio.sh,
# ComfyUI/setup.sh and cockpit-up.sh; run on its own, it prints the notice. SECURITY.md is the full statement.
zb_security_notice() {
  cat <<'NOTICE'
SECURITY: ZeroBandwidth Studio is for one operator on their own machine. It has no login: whoever can reach its ports can read and change everything in it.
Keep it on 127.0.0.1 and reach a DGX Spark only through an SSH tunnel. Never expose it to the Internet: no port forward, reverse proxy, tunnel service or public IP.
Every account on this host can reach it, and so can anything on your workstation while the tunnel is open; npm run dev also listens on your network unless ZB_DEV_HOSTNAME=127.0.0.1.
Securing the host, the network, its accounts and remote access is your responsibility. Read SECURITY.md.
NOTICE
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  zb_security_notice
fi
