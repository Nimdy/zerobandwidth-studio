#!/usr/bin/env node
/**
 * Bring the WHOLE local stack down — the reverse of `npm run dev`:
 *   the Next dev server (:3000), ComfyUI (:8188), and the local brain (:8090).
 *
 * Kills primarily by PORT (definitive — whatever is listening on it dies, however
 * it was launched: orchestrator, separate terminal, or a stale detached process),
 * with a SIGTERM→SIGKILL escalation, then pattern + control-script backups for
 * anything mid-startup that isn't listening yet. Run from any terminal:
 *   npm run stop
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { endDevStackGroups, formatDevStackReport, scanDevStacks } from "./dev-stack.mjs";

const sh = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

/** PIDs currently LISTENING on a TCP port (this user's processes). */
function pidsOnPort(port) {
  const r = sh("ss", ["-H", "-ltnp", `sport = :${port}`]);
  const pids = new Set();
  for (const m of (r.stdout || "").matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]));
  return [...pids];
}

function killPort(port, label) {
  const initial = pidsOnPort(port);
  if (initial.length === 0) {
    console.log(`  · ${label} (:${port}) — not running`);
    return;
  }
  for (const pid of initial) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  // Wait up to ~3s for a clean exit, then SIGKILL whatever still holds the port.
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline && pidsOnPort(port).length) sh("sleep", ["0.3"]);
  for (const pid of pidsOnPort(port)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone between checks */
    }
  }
  console.log(`  ✓ stopped ${label} (:${port})`);
}

function pkill(pattern, label) {
  const r = sh("pkill", ["-f", pattern]);
  if (r.status === 0) console.log(`  ✓ stopped ${label}`);
}

console.log("Stopping the cockpit stack…");

// 1) Brain — a nohup'd llama-server; its control script cleans it up, port kill backs it.
const brainCtl = path.join(process.cwd(), "brain", "brain-server.sh");
if (existsSync(brainCtl)) {
  const r = sh(brainCtl, ["--stop"]);
  const out = (r.stdout || r.stderr || "").trim();
  if (out) console.log(`  ${out.split("\n").pop()}`);
}

// 2) By port — the definitive kill for each server.
killPort(8090, "brain");
killPort(8188, "ComfyUI");
killPort(3000, "Next dev server");

// 3) Pattern backups — catch anything still BOOTING (not yet on its port).
pkill("dev-with-comfy", "dev orchestrator");
pkill("main\\.py --listen", "ComfyUI (startup)");
pkill("next/dist/bin/next", "Next launcher");

// 4) The jobs a port kill cannot see (2026-09-05): a stack suspended with
//    Ctrl-Z holds no port and cannot act on SIGTERM; its children die into
//    zombies under a stopped parent. `dev-stack.mjs` groups every stack
//    process by its job and ends the groups with SIGCONT, SIGTERM, SIGKILL.
const leftover = scanDevStacks();
if (leftover.groups.length) {
  console.log("Stack jobs still in the process table:");
  console.log(formatDevStackReport(leftover));
  const results = endDevStackGroups(leftover.groups.map((g) => g.pgid));
  for (const r of results) console.log(r.ended ? `  ✓ ended job ${r.pgid}` : `  ✗ job ${r.pgid} still has pid(s) ${r.remaining.join(", ")}`);
}

console.log("Done — stack is down. Bring it back with: npm run dev");
