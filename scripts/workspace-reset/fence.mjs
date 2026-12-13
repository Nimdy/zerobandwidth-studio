/**
 * The write fence: who could still be writing to an archive target.
 *
 * A queue that is empty at one instant proves nothing about the next one, so
 * the reset does not rely on it. It stops the services that write these roots,
 * removes every write bit from the targets, and only then proves that no
 * process holds a handle beneath them. After that point an unprivileged writer
 * can neither open a target for writing nor keep writing through a handle it
 * already had, and every later step re-checks the same facts.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function underAny(prefixes, candidate) {
  const target = candidate.endsWith(" (deleted)") ? candidate.slice(0, -" (deleted)".length) : candidate;
  return prefixes.some((prefix) => target === prefix || target.startsWith(`${prefix}${path.sep}`));
}

async function readlinkOrNull(file) {
  try {
    return await fs.readlink(file);
  } catch {
    return null;
  }
}

/**
 * Every process (this user can inspect) whose cwd, root, an open descriptor or
 * a mapped file lies under one of `prefixes`. Processes of other users are not
 * readable and are counted, so the report says what it could not see.
 */
export async function scanOpenHandles(prefixes, { procRoot = "/proc" } = {}) {
  const normalized = prefixes.map((prefix) => path.resolve(prefix));
  const holders = [];
  let unreadable = 0;
  let names;
  try {
    names = await fs.readdir(procRoot);
  } catch (error) {
    throw new Error(`Cannot read ${procRoot}: ${error.message}`);
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const base = path.join(procRoot, name);
    let command = "";
    try {
      command = (await fs.readFile(path.join(base, "cmdline"))).toString("utf8").replaceAll("\0", " ").trim().slice(0, 200);
    } catch {
      continue; // exited
    }
    const found = [];
    for (const via of ["cwd", "root"]) {
      const target = await readlinkOrNull(path.join(base, via));
      if (target && via === "cwd" && underAny(normalized, target)) found.push({ via, path: target });
    }
    let descriptors = null;
    try {
      descriptors = await fs.readdir(path.join(base, "fd"));
    } catch (error) {
      if (error?.code === "EACCES" || error?.code === "EPERM") unreadable += 1;
    }
    for (const fd of descriptors ?? []) {
      const target = await readlinkOrNull(path.join(base, "fd", fd));
      if (target && underAny(normalized, target)) found.push({ via: `fd ${fd}`, path: target });
    }
    if (descriptors) {
      try {
        const maps = await fs.readFile(path.join(base, "maps"), "utf8");
        for (const line of maps.split("\n")) {
          const parts = line.trim().split(/\s+/);
          if (parts.length >= 6) {
            const mapped = parts.slice(5).join(" ");
            if (mapped.startsWith("/") && underAny(normalized, mapped)) found.push({ via: "map", path: mapped });
          }
        }
      } catch {
        /* exited between reads */
      }
    }
    if (found.length) {
      const unique = [...new Map(found.map((entry) => [`${entry.via}|${entry.path}`, entry])).values()];
      holders.push({ pid: Number(name), command, handles: unique.slice(0, 8), handleCount: unique.length });
    }
  }
  return { holders, unreadableProcesses: unreadable };
}

/**
 * Ledger tables whose non-terminal rows are work a reset would strand.
 * A WHITELIST of terminal values: anything else, including a value this file
 * has never seen, is treated as live work and refuses the reset.
 */
export const ACTIVE_WORK_TABLES = Object.freeze([
  { table: "cockpit_jobs", column: "status", terminal: ["succeeded", "failed", "stopped"] },
  { table: "planning_jobs", column: "status", terminal: ["done", "failed", "cancelled"] },
  { table: "subject_training_runs", column: "status", terminal: ["succeeded", "failed", "stopped"] },
  { table: "lab_chains", column: "status", terminal: ["completed", "failed", "stopped"] },
  { table: "lab_ladders", column: "state", terminal: ["completed", "stopped", "halted", "failed"] },
  { table: "forensic_attempts", json: "$.status", terminal: ["succeeded", "failed", "cancelled", "refused", "interrupted"] },
  { table: "forensic_acquisitions", column: "state", terminal: ["available", "failed"] },
]);

function quoteIdentifier(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier ${name}`);
  return `"${name}"`;
}

/** Non-terminal rows per table, read-only. A missing table is reported as absent (older schema), not as idle. */
export function findActiveWork(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    const active = [];
    const absent = [];
    for (const spec of ACTIVE_WORK_TABLES) {
      if (!present.has(spec.table)) {
        absent.push(spec.table);
        continue;
      }
      const expression = spec.json ? `json_extract(payload_json, '${spec.json}')` : quoteIdentifier(spec.column);
      const placeholders = spec.terminal.map(() => "?").join(", ");
      const rows = db.prepare(
        `SELECT ${expression} AS value, COUNT(*) AS n FROM ${quoteIdentifier(spec.table)}
         WHERE ${expression} IS NULL OR ${expression} NOT IN (${placeholders}) GROUP BY ${expression}`,
      ).all(...spec.terminal);
      for (const row of rows) active.push({ table: spec.table, value: row.value ?? null, count: Number(row.n) });
    }
    return { active, absent };
  } finally {
    db.close();
  }
}

/**
 * ComfyUI's own view: nothing running, nothing pending, and the newest history
 * entry. Comparing the newest entry before and after shows whether a prompt ran
 * in between, which an empty queue at both instants cannot.
 */
export async function readComfyQueue(comfyUrl, { fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  const get = async (suffix) => {
    const response = await fetchImpl(`${comfyUrl}${suffix}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`ComfyUI ${suffix} answered ${response.status}`);
    return response.json();
  };
  const queue = await get("/queue");
  const history = await get("/history?max_items=1");
  const running = Array.isArray(queue?.queue_running) ? queue.queue_running.length : null;
  const pending = Array.isArray(queue?.queue_pending) ? queue.queue_pending.length : null;
  if (running === null || pending === null) throw new Error("ComfyUI /queue did not return queue_running/queue_pending arrays");
  const ids = history && typeof history === "object" ? Object.keys(history) : [];
  return { running, pending, newestPromptId: ids.length ? ids[ids.length - 1] : null };
}
