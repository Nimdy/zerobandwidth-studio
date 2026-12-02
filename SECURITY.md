# Security policy

## The security model

ZeroBandwidth Studio is a **local, single-operator application with no login**. It has no accounts, sessions or
access control. Whoever can reach its ports can read and change everything in it: projects, media, models, research
data and the services it controls.

- Run it on `127.0.0.1` only. Every service listens on loopback by default: 3000 Studio, 8188 ComfyUI, 8090 to 8092 the
  Director's models, 8095 Voice.
- Reach a remote machine, such as a DGX Spark, **only through an SSH tunnel** to that machine's loopback
  (`ssh -N -L 3001:127.0.0.1:3000 <alias>`).
- Never expose it to the Internet: no port forward, reverse proxy, tunnel service or public IP.
- Every account on the host can reach it. So can anything on your workstation while a tunnel is open.

The application refuses cross-site browser writes: requests must name a loopback host and come from the same origin.
That is protection against other websites, not a login. Securing the host, the network, its accounts and remote access
is your responsibility.

## Credentials and keys

| Item | How it is handled |
| --- | --- |
| Hugging Face token | Read from the standard Hugging Face token file. Never passed on a command line, logged, or written into the repository. |
| SSH | `scripts/zb-ready.sh` creates a dedicated key for the DGX. The DGX password is typed once, to `ssh-copy-id`, and never stored. |
| Riemann Lab encryption | Only public keys ever reach the server. A private recovery identity is registered on the host, never through the browser. Back it up encrypted: without it, encrypted exports cannot be opened. |
| Model downloads | Pinned revisions, size and SHA-256 checked. A file with other bytes is reported, never replaced. |
| Generated work | Stays on your machine. Nothing is uploaded. |

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately through this repository's **Security → Report a vulnerability** page (GitHub private vulnerability
reporting). Include:
- the release or commit;
- your host (DGX Spark, RTX 5090 or other);
- what an attacker can do, and the conditions it needs;
- steps to reproduce.

We aim to acknowledge reports within a week, and we will credit you in the release notes unless you ask us not to.

## Supported versions

Before the first source release, there are no supported releases. After it, security fixes go into the latest release.
