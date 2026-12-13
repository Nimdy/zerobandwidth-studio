#!/usr/bin/env node
/**
 * One command for the whole stack: `npm run dev` starts ComfyUI (if it isn't
 * already up) and then the Next dev server. The cockpit is useless without its
 * render server, and "the UI is up but renders 500" wastes a debugging loop.
 *
 * ComfyUI ownership: if WE started it, Ctrl-C tears it down with the dev
 * server. If it was already running (user started it separately), we leave it
 * alone on exit.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadRepoLocalEnv } from "./load-repo-env.mjs";
import { formatDevStackReport, scanDevStacks } from "./dev-stack.mjs";

loadRepoLocalEnv();

/*
 * WHERE next dev LISTENS. Next's own default, every interface, stays the
 * default: it is how a Windows browser reaches the WSL dev server (2026-07-15).
 * It also opens the app, which has no login, to the local network while dev
 * runs (SECURITY.md). ZB_DEV_HOSTNAME restricts it, from the shell or
 * .env.local: 127.0.0.1 keeps it on this machine. Anything that is not one host
 * name or address is refused before anything starts.
 */
const DEV_HOSTNAME = (process.env.ZB_DEV_HOSTNAME ?? "").trim();
if (DEV_HOSTNAME && !/^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*)$/.test(DEV_HOSTNAME)) {
  console.error(`[dev] ZB_DEV_HOSTNAME must be one host name or address, such as 127.0.0.1 (got ${JSON.stringify(DEV_HOSTNAME)}). Nothing was started.`);
  process.exit(2);
}
console.log(DEV_HOSTNAME
  ? `[dev] next dev listens on ${DEV_HOSTNAME} only (ZB_DEV_HOSTNAME).`
  : "[dev] next dev listens on every interface, Next's default; ZB_DEV_HOSTNAME=127.0.0.1 keeps it on this machine.");

// Stale stacks from earlier sessions (2026-09-05): a job suspended with Ctrl-Z
// instead of Ctrl-C survives every restart, holding no port and doing nothing
// but confusing the process table. Say so here, once, where the owner is
// looking; `npm run dev:clean -- --kill` ends them and `npm run stop` does too.
{
  const parked = scanDevStacks();
  if (parked.stale.length) {
    console.warn(`[dev] ${parked.stale.length} stale dev stack job(s) are parked beside this one (suspended with Ctrl-Z?):`);
    console.warn(formatDevStackReport({ ...parked, groups: parked.stale }));
    console.warn("[dev] end them with: npm run dev:clean -- --kill");
  }
}
const COMFY_URL = process.env.COMFY_URL ?? "http://127.0.0.1:8188";
const COMFY_DIR = process.env.COMFY_DIR ?? path.join(os.homedir(), "ComfyUI");
const COMFY_START = process.env.COMFY_START ?? path.join(COMFY_DIR, "start.sh");
const READY_TIMEOUT_MS = 120_000; // model-free boot is ~10s; cold disk can be slower

async function comfyUp() {
  try {
    const res = await fetch(`${COMFY_URL}/system_stats`, { signal: AbortSignal.timeout(2_000) });
    return res.ok;
  } catch {
    return false;
  }
}

let comfyProc = null;

if (await comfyUp()) {
  console.log(`[dev] ComfyUI already running at ${COMFY_URL} — leaving it under your control.`);
} else if (!existsSync(COMFY_START)) {
  console.warn(`[dev] ComfyUI launcher not found at ${COMFY_START} — starting the UI without a render server.`);
  console.warn(`[dev] Set COMFY_START to your launcher path, or start ComfyUI yourself.`);
} else {
  console.log(`[dev] Starting ComfyUI (${COMFY_START})…`);
  comfyProc = spawn(COMFY_START, [], { stdio: ["ignore", "inherit", "inherit"] });
  comfyProc.on("error", (err) => {
    // EACCES/ENOENT would otherwise crash the orchestrator before Next starts.
    console.error(`[dev] Failed to start ComfyUI: ${err.message} — continuing without it.`);
    comfyProc = null;
  });
  comfyProc.on("exit", (code) => {
    // If the render server dies underneath the cockpit, say so loudly instead
    // of letting every render 500 with a vague fetch error.
    if (code !== null && code !== 0) console.error(`[dev] ComfyUI exited with code ${code}.`);
  });
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (!(await comfyUp())) {
    if (Date.now() > deadline) {
      console.error(`[dev] ComfyUI did not become ready within ${READY_TIMEOUT_MS / 1000}s — continuing anyway.`);
      break;
    }
    if (!comfyProc || comfyProc.exitCode !== null) {
      console.error("[dev] ComfyUI crashed during startup — continuing without it.");
      comfyProc = null;
      break;
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  if (comfyProc && comfyProc.exitCode === null) console.log(`[dev] ComfyUI ready at ${COMFY_URL}.`);
}

// Brain (local llama-server, CPU) powers Draft storyboard, ✨ Suggest, and the
// Director chat. Start it in the BACKGROUND so the UI comes up immediately; the
// AI features light up when the model finishes loading (~1-2 min on CPU). Same
// ownership rule as ComfyUI: only tear it down if we started it. Opt out with
// START_BRAIN=0 for pure UI work.
const BRAIN_URL = process.env.BRAIN_URL ?? "http://127.0.0.1:8090";
const BRAIN_CTL = path.join(process.cwd(), "brain", "brain-server.sh");
let brainStartedByUs = false;

async function brainUp() {
  try {
    const res = await fetch(`${BRAIN_URL}/health`, { signal: AbortSignal.timeout(1_500) });
    return res.ok;
  } catch {
    return false;
  }
}

if (process.env.START_BRAIN !== "0") {
  if (await brainUp()) {
    console.log(`[dev] Brain already running at ${BRAIN_URL} — leaving it under your control.`);
  } else if (!existsSync(BRAIN_CTL)) {
    console.warn(`[dev] Brain control script not found at ${BRAIN_CTL} — AI features (Draft/Suggest/Director) will be offline.`);
  } else {
    console.log("[dev] Starting the local brain in the background — AI features warm up in ~1-2 min…");
    // --start self-detaches (nohup) and blocks until ready; run it detached so it
    // doesn't hold up Next. Killing this wrapper can't stop the nohup'd server —
    // shutdown() calls --stop for that.
    const brainProc = spawn(BRAIN_CTL, ["--start"], { stdio: ["ignore", "inherit", "inherit"], detached: true });
    brainProc.on("error", (err) => console.error(`[dev] Failed to start the brain: ${err.message}`));
    brainProc.unref();
    brainStartedByUs = true;
  }
}

// NEXT.JS TELEMETRY STAYS OFF (owner, 2026-11-23). `next dev` records anonymous
// usage and posts it to telemetry.nextjs.org unless this is set; any non-empty
// value turns it off, and every launcher in this repository sets 1. Only Next's
// environment carries it: ComfyUI, started above, keeps the one it had.
const next = spawn(
  process.execPath,
  [
    "--disable-warning=ExperimentalWarning",
    "./node_modules/next/dist/bin/next",
    "dev",
    "--webpack",
    ...(DEV_HOSTNAME ? ["--hostname", DEV_HOSTNAME] : []),
  ],
  { stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } },
);

function stopBrain() {
  // Only stop the brain if WE started it, and only via its control script (the
  // llama-server is nohup'd, so a signal to this process won't reach it).
  if (brainStartedByUs && existsSync(BRAIN_CTL)) {
    try {
      spawn(BRAIN_CTL, ["--stop"], { stdio: "inherit" });
    } catch {
      /* best-effort teardown */
    }
  }
}

function shutdown(signal) {
  next.kill(signal);
  // Only tear down ComfyUI if this process started it.
  if (comfyProc && comfyProc.exitCode === null) comfyProc.kill(signal);
  stopBrain();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
next.on("exit", (code) => {
  if (comfyProc && comfyProc.exitCode === null) comfyProc.kill("SIGTERM");
  stopBrain();
  process.exit(code ?? 0);
});
