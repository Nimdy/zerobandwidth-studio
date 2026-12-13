#!/usr/bin/env node
/**
 * The dev stack's process table, read honestly, and the stale jobs ended.
 *
 * WHY THIS EXISTS (2026-09-05). "when I bring the server down it should have
 * killed those processes yeah?" It should have, and it could not: the owner
 * had suspended two earlier `npm run dev` jobs with Ctrl-Z (state T, stopped),
 * not interrupted them with Ctrl-C, then started a fresh stack on top. A
 * stopped process holds no port, so `npm run stop`'s port kill never saw it,
 * and a stopped process cannot act on the SIGTERM the pattern kill sent; its
 * children exited later and sat as zombies under a parent that could not
 * reap them. Two dead jobs, 15 and 19 hours old, parked in the shell.
 *
 * So: read `ps` for every process that belongs to a dev stack (the npm job,
 * its sh, the orchestrator, ComfyUI, the Next launcher and server), group
 * them by PROCESS GROUP (one `npm run dev` = one group), and call a group
 * LIVE only when one of its members actually listens on a stack port. Every
 * other group is STALE: stopped, zombie-only, or running without a port (a
 * second `next dev` that failed to bind). Ending a stale group is
 * SIGCONT (so a stopped process can act), SIGTERM, a short wait, SIGKILL for
 * whatever is left; zombies vanish when their parent dies.
 *
 *   npm run dev:clean            report every stack job: live or stale, and why
 *   npm run dev:clean -- --kill  end the STALE jobs; the live stack is untouched
 *   npm run dev:clean -- --all --kill   end every stack job, live included
 *
 * `npm run stop` ends the live stack by port and then calls `endDevStackGroups`
 * for what is left, so bringing the server down clears the Ctrl-Z'd jobs too.
 * `npm run dev` reads the same classifier at startup and says when stale jobs
 * are parked beside it. One classifier, three readers.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sh = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

export const DEV_STACK_PORTS = Object.freeze({ dev: 3000, comfy: 8188 });

/** Does this command line belong to a dev stack job? */
export function isDevStackCommand(args) {
  return /(^|\s)npm run dev(\s|$)/.test(args)
    || /scripts\/dev-with-comfy\.mjs/.test(args)
    || /node_modules\/next\/dist\/bin\/next dev\b/.test(args)
    || /^next-server\b/.test(args)
    || /^\[next-server/.test(args)
    || /\bmain\.py --listen\b/.test(args)
    || /^\[python\]/.test(args)
    || /^\[bash\]/.test(args)
    || /^\[node\]/.test(args);
}

/** `ps -eo pid,ppid,pgid,sid,stat,etimes,args` → rows. Exported for the parser's test. */
export function parseProcessTable(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    rows.push({
      pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), sid: Number(m[4]),
      stat: m[5], elapsedSeconds: Number(m[6]), args: m[7].trim(),
    });
  }
  return rows;
}

/** `ss -H -ltnp` → { port: Set<pid> }. Exported for the parser's test. */
export function parseListeners(text) {
  const byPort = new Map();
  for (const line of text.split("\n")) {
    const port = /:(\d+)\s+\S+\s+users:/.exec(line)?.[1];
    if (!port) continue;
    const pids = new Set();
    for (const m of line.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]));
    if (pids.size) byPort.set(Number(port), pids);
  }
  return byPort;
}

export function readProcessTable() {
  return parseProcessTable(sh("ps", ["-eo", "pid,ppid,pgid,sid,stat,etimes,args"]).stdout || "");
}

export function readListeners() {
  return parseListeners(sh("ss", ["-H", "-ltnp"]).stdout || "");
}

export function readOwnPgid() {
  const out = (sh("ps", ["-o", "pgid=", "-p", String(process.pid)]).stdout || "").trim();
  return /^\d+$/.test(out) ? Number(out) : null;
}

/**
 * THE CLASSIFIER. One dev stack job = one process group. A group is LIVE when a
 * member that is neither stopped nor a zombie listens on a stack port; anything
 * else that carries stack commands is STALE, with the reason spelled out.
 */
export function classifyDevStacks(processes, listeners, options = {}) {
  const ports = { ...DEV_STACK_PORTS, ...(options.ports ?? {}) };
  const selfPgid = options.selfPgid ?? null;
  const members = processes.filter((p) => isDevStackCommand(p.args));
  const byGroup = new Map();
  for (const p of members) {
    if (!byGroup.has(p.pgid)) byGroup.set(p.pgid, []);
    byGroup.get(p.pgid).push(p);
  }
  const groups = [];
  for (const [pgid, rows] of byGroup) {
    if (selfPgid !== null && pgid === selfPgid) continue;
    const listens = [];
    for (const [name, port] of Object.entries(ports)) {
      const pids = listeners.get(port);
      if (!pids) continue;
      const holder = rows.find((r) => pids.has(r.pid) && !/^[TZ]/.test(r.stat));
      if (holder) listens.push({ name, port, pid: holder.pid });
    }
    const stopped = rows.filter((r) => /^T/.test(r.stat)).length;
    const zombies = rows.filter((r) => /^Z/.test(r.stat)).length;
    const alive = rows.length - zombies;
    const ageSeconds = Math.max(...rows.map((r) => r.elapsedSeconds));
    const live = listens.length > 0;
    const reason = live
      ? `listens on ${listens.map((l) => `:${l.port}`).join(" and ")}`
      : alive === 0
        ? "every member is a zombie"
        : stopped > 0
          ? `stopped (Ctrl-Z), ${stopped} of ${alive} member(s) in state T`
          : "running but holds no stack port";
    groups.push(Object.freeze({
      pgid, live, stopped, zombies, alive, ageSeconds, listens: Object.freeze(listens), reason,
      members: Object.freeze(rows.map((r) => Object.freeze({ ...r }))),
    }));
  }
  groups.sort((a, b) => b.ageSeconds - a.ageSeconds);
  return Object.freeze({
    groups: Object.freeze(groups),
    live: Object.freeze(groups.filter((g) => g.live)),
    stale: Object.freeze(groups.filter((g) => !g.live)),
  });
}

export function scanDevStacks(options = {}) {
  return classifyDevStacks(readProcessTable(), readListeners(), { selfPgid: readOwnPgid(), ...options });
}

const signalGroup = (pgid, signal) => { try { process.kill(-pgid, signal); return true; } catch { return false; } };

/**
 * End process groups: SIGCONT first (a stopped process cannot act on anything
 * but SIGCONT and SIGKILL), then SIGTERM, a bounded wait, then SIGKILL for the
 * members still alive. Returns what remained after the last signal.
 */
export function endDevStackGroups(pgids, options = {}) {
  const graceMs = options.graceMs ?? 3_000;
  const readTable = options.readProcessTable ?? readProcessTable;
  const remaining = (pgid) => readTable().filter((p) => p.pgid === pgid && !/^Z/.test(p.stat));
  const results = [];
  for (const pgid of pgids) {
    signalGroup(pgid, "SIGCONT");
    signalGroup(pgid, "SIGTERM");
    const deadline = Date.now() + graceMs;
    while (Date.now() < deadline && remaining(pgid).length > 0) sh("sleep", ["0.2"]);
    let left = remaining(pgid);
    if (left.length > 0) {
      signalGroup(pgid, "SIGKILL");
      sh("sleep", ["0.3"]);
      left = remaining(pgid);
    }
    results.push({ pgid, ended: left.length === 0, remaining: left.map((p) => p.pid) });
  }
  return results;
}

function age(seconds) {
  if (seconds >= 3600) return `${(seconds / 3600).toFixed(1)} h`;
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds} s`;
}

export function formatDevStackReport(scan) {
  if (scan.groups.length === 0) return "no dev stack jobs found";
  const lines = [];
  for (const g of scan.groups) {
    lines.push(`${g.live ? "LIVE " : "STALE"} pgid ${g.pgid}  ${age(g.ageSeconds).padStart(7)}  ${g.reason}`);
    for (const m of g.members) lines.push(`        ${String(m.pid).padStart(7)} ${m.stat.padEnd(4)} ${m.args.length > 96 ? `${m.args.slice(0, 93)}...` : m.args}`);
  }
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flags = new Set(process.argv.slice(2));
  const unknown = [...flags].filter((f) => !["--kill", "--all"].includes(f));
  if (unknown.length) {
    console.error(`unknown flag(s): ${unknown.join(" ")}\nusage: node scripts/dev-stack.mjs [--kill] [--all]`);
    process.exit(2);
  }
  const scan = scanDevStacks();
  console.log(formatDevStackReport(scan));
  const targets = flags.has("--all") ? scan.groups : scan.stale;
  if (!flags.has("--kill")) {
    if (targets.length) console.log(`\n${targets.length} ${flags.has("--all") ? "job(s)" : "stale job(s)"}: add --kill to end ${flags.has("--all") ? "them all" : "them (the live stack is left alone)"}`);
    process.exit(0);
  }
  if (targets.length === 0) { console.log("\nnothing to end"); process.exit(0); }
  const results = endDevStackGroups(targets.map((g) => g.pgid));
  for (const r of results) console.log(r.ended ? `ended pgid ${r.pgid}` : `pgid ${r.pgid} still has ${r.remaining.join(", ")}`);
  const after = scanDevStacks();
  console.log(`\nafter: ${after.live.length} live, ${after.stale.length} stale`);
  process.exit(results.every((r) => r.ended) ? 0 : 1);
}
