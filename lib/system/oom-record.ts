/**
 * THE KERNEL'S OOM RECORD AND SYSTEMD'S UNIT LINES, READ FIELD BY FIELD
 * (pure, client-safe). Visualize v2 row 22, the Eight Deaths.
 *
 * The journal import (lib/system/host-log-import.ts) keeps four kernel line
 * kinds and seven ComfyUI unit line kinds, as the kernel and systemd wrote
 * them. This module reads the numbers out of those words, one field at a
 * time, and NEVER INVENTS ONE: a field that is absent, or present in a shape
 * this reader does not know (another unit, a malformed number), reads as null,
 * and a sum of fields is null when any part of it is. Zero is a real reading
 * here (a reaped process's anon-rss is 0 kB, a unit's swap peak is 0B), so a
 * missing field must never look like one.
 *
 * The shapes, as the Spark's journal writes them (numbers here invented):
 *
 *   <comm> invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=0
 *   oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=rsyslog.service,mems_allowed=0,global_oom,task_memcg=/user.slice/.../zb-comfy.service,task=python,pid=4100001,uid=1000
 *   Out of memory: Killed process 4100001 (python) total-vm:450000000kB, anon-rss:60000000kB, file-rss:30000kB, shmem-rss:6000kB, UID:1000 pgtables:140000kB oom_score_adj:200
 *   oom_reaper: reaped process 4100001 (python), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB
 *   oom_reaper: unable to reap pid:4100002 (python)
 *
 *   Started zb-comfy.service - ZeroBandwidth Spark STUDIO ComfyUI (d0).
 *   zb-comfy.service: Main process exited, code=killed, status=9/KILL
 *   zb-comfy.service: Failed with result 'oom-kill'.
 *   zb-comfy.service: Consumed 1h 50min 40.500s CPU time, 60.5G memory peak, 2.5G memory swap peak.
 *   zb-comfy.service: Scheduled restart job, restart counter is at 1.
 *
 * What each field MEANS is the kernel's (mm/oom_kill.c): the task that
 * invoked the killer is the one whose allocation failed, and `cpuset=` in the
 * summary line is that INVOKING task's cpuset, not the victim's; the victim's
 * cgroup is `task_memcg=`. The victim's resident set is the kernel's three
 * RSS counters, anon + file + shmem, so `rssKb` is their sum, derived, and
 * null unless all three were read. `pgtables` is page-table memory, not RSS.
 * None of these counts memory the GPU driver holds outside the process's
 * page tables (the unified pool's CUDA allocations), so every autopsy built on
 * them is partial by construction.
 *
 * systemd prints sizes with base-1024 suffixes (B, K, M, G, T); `memory peak`
 * is the unit cgroup's charged peak, a different accounting from one
 * process's RSS, and the two are shown side by side, never reconciled.
 */

export interface OomInvocation {
  /** The task whose allocation invoked the killer (its comm, at most 15 characters, as written). */
  readonly invoker: string | null;
  readonly gfpMask: string | null;
  readonly gfpFlags: string | null;
  readonly order: number | null;
  readonly oomScoreAdj: number | null;
}

export interface OomKillSummary {
  readonly constraint: string | null;
  readonly nodemask: string | null;
  /** The INVOKING task's cpuset (the kernel prints current's). */
  readonly cpuset: string | null;
  readonly memsAllowed: string | null;
  /** "global_oom", or the memcg an oom_memcg= scope names. */
  readonly scope: string | null;
  /** The victim's cgroup path. */
  readonly taskMemcg: string | null;
  /** The last segment of `taskMemcg` (a systemd unit, e.g. zb-comfy.service). */
  readonly unit: string | null;
  readonly task: string | null;
  readonly pid: number | null;
  readonly uid: number | null;
}

export interface OomVictim {
  readonly pid: number | null;
  readonly comm: string | null;
  readonly totalVmKb: number | null;
  readonly anonRssKb: number | null;
  readonly fileRssKb: number | null;
  readonly shmemRssKb: number | null;
  /** anon + file + shmem, derived; null unless all three were read. */
  readonly rssKb: number | null;
  readonly uid: number | null;
  readonly pgtablesKb: number | null;
  readonly oomScoreAdj: number | null;
}

export interface OomReap {
  readonly outcome: "reaped" | "unable";
  readonly pid: number | null;
  readonly comm: string | null;
  /** After the reap (only a "reaped" line carries them). */
  readonly anonRssKb: number | null;
  readonly fileRssKb: number | null;
  readonly shmemRssKb: number | null;
}

export interface UnitConsumed {
  readonly cpuText: string | null;
  readonly cpuSeconds: number | null;
  readonly memoryPeakText: string | null;
  readonly memoryPeakBytes: number | null;
  readonly swapPeakText: string | null;
  readonly swapPeakBytes: number | null;
}

export interface UnitDescription {
  /** The unit's description as the line wrote it ("ZeroBandwidth Spark STUDIO ComfyUI (d0)"). */
  readonly description: string | null;
  /** The last parenthesised word of the description, as written ("d0", "D0", "studio"). */
  readonly label: string | null;
}

const DIGITS = /^-?\d+$/;

function integer(text: string | undefined | null): number | null {
  if (text === undefined || text === null || !DIGITS.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

/** A `key:<digits>kB` field anywhere in the text, null when it is absent or not digits-then-kB. */
function kbField(text: string, key: string): number | null {
  const match = new RegExp(`(?:^|[\\s,])${key}:(\\S*?)(?=,|\\s|$)`).exec(text);
  if (!match) return null;
  const kb = /^(\d+)kB$/.exec(match[1]);
  return kb ? integer(kb[1]) : null;
}

/** `<comm> invoked oom-killer: gfp_mask=..., order=..., oom_score_adj=...`; null when the line is not that kind. */
export function parseOomInvocation(message: string): OomInvocation | null {
  const match = /^(.+?) invoked oom-killer: (.*)$/.exec(message);
  if (!match) return null;
  const rest = match[2];
  const gfp = /(?:^|, )gfp_mask=(0x[0-9a-fA-F]+)(?:\(([^)]*)\))?(?=,|$)/.exec(rest);
  const order = /(?:^|, )order=(-?\d+)(?=,|$)/.exec(rest);
  const adj = /(?:^|, )oom_score_adj=(-?\d+)(?=,|$)/.exec(rest);
  return {
    invoker: match[1] || null,
    gfpMask: gfp?.[1] ?? null,
    gfpFlags: gfp?.[2] ?? null,
    order: integer(order?.[1]),
    oomScoreAdj: integer(adj?.[1]),
  };
}

/** The kernel's one-line summary (`oom-kill:constraint=...`); null when the line is not that kind. */
export function parseOomKillSummary(message: string): OomKillSummary | null {
  if (!message.startsWith("oom-kill:")) return null;
  const body = message.slice("oom-kill:".length);
  const between = (key: string, next: string): string | null => {
    const match = new RegExp(`(?:^|,)${key}=(.*?),${next}`).exec(body);
    return match ? match[1] : null;
  };
  const constraint = /^constraint=([^,]*)/.exec(body)?.[1] ?? null;
  const nodemask = between("nodemask", "cpuset=");
  const cpuset = between("cpuset", "mems_allowed=");
  const memsAllowed = /(?:^|,)mems_allowed=(.*?),(?=global_oom|oom_memcg=)/.exec(body)?.[1] ?? null;
  const scopeMatch = /,(global_oom|oom_memcg=[^,]*)(?=,)/.exec(body);
  const taskMemcg = between("task_memcg", "task=");
  /* The comm may hold commas and parentheses ("next-server (v1"): it runs to the pid and uid that close the line. */
  const tail = /,task=(.*),pid=(\d+),uid=(\d+)$/.exec(body);
  const unit = taskMemcg ? taskMemcg.split("/").filter(Boolean).at(-1) ?? null : null;
  return {
    constraint,
    nodemask,
    cpuset,
    memsAllowed,
    scope: scopeMatch?.[1] ?? null,
    taskMemcg,
    unit,
    task: tail?.[1] ?? null,
    pid: integer(tail?.[2]),
    uid: integer(tail?.[3]),
  };
}

/** `Out of memory: Killed process <pid> (<comm>) total-vm:...kB, anon-rss:...`; null when the line is not that kind. */
export function parseOomVictim(message: string): OomVictim | null {
  const head = /^Out of memory: Killed process (\d+) \((.*)\)(?= |$)/.exec(message);
  if (!head) return null;
  const rest = message.slice(head[0].length);
  const anon = kbField(rest, "anon-rss");
  const file = kbField(rest, "file-rss");
  const shmem = kbField(rest, "shmem-rss");
  const uid = /(?:^|[\s,])UID:(\S*?)(?=,|\s|$)/.exec(rest);
  const adj = /(?:^|[\s,])oom_score_adj:(\S*?)(?=,|\s|$)/.exec(rest);
  return {
    pid: integer(head[1]),
    comm: head[2],
    totalVmKb: kbField(rest, "total-vm"),
    anonRssKb: anon,
    fileRssKb: file,
    shmemRssKb: shmem,
    rssKb: anon !== null && file !== null && shmem !== null ? anon + file + shmem : null,
    uid: integer(uid?.[1]),
    pgtablesKb: kbField(rest, "pgtables"),
    oomScoreAdj: integer(adj?.[1]),
  };
}

/** The reaper's line; null when the line is not that kind. */
export function parseOomReap(message: string): OomReap | null {
  const reaped = /^oom_reaper: reaped process (\d+) \((.*)\), now (.*)$/.exec(message);
  if (reaped) {
    return {
      outcome: "reaped",
      pid: integer(reaped[1]),
      comm: reaped[2],
      anonRssKb: kbField(reaped[3], "anon-rss"),
      fileRssKb: kbField(reaped[3], "file-rss"),
      shmemRssKb: kbField(reaped[3], "shmem-rss"),
    };
  }
  const unable = /^oom_reaper: unable to reap pid:(\d+)(?: \((.*)\))?/.exec(message);
  if (unable) return { outcome: "unable", pid: integer(unable[1]), comm: unable[2] ?? null, anonRssKb: null, fileRssKb: null, shmemRssKb: null };
  return null;
}

const SIZE_UNITS: Readonly<Record<string, number>> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 };

/** A systemd size ("68.5G", "657.8M", "0B"), base 1024; null for any other shape. */
export function systemdBytes(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = /^(\d+(?:\.\d+)?)([BKMGTP])$/.exec(text);
  if (!match) return null;
  return Math.round(Number(match[1]) * SIZE_UNITS[match[2]]);
}

const DURATION_UNITS: Readonly<Record<string, number>> = { y: 31_557_600, month: 2_629_800, w: 604_800, d: 86_400, h: 3_600, min: 60, s: 1, ms: 0.001, us: 0.000_001 };

/** A systemd timespan ("2d 2h 19min 44.343s", "29min 268ms"), in seconds; null for any other shape. */
export function systemdSeconds(text: string | null | undefined): number | null {
  if (!text) return null;
  const parts = text.trim().split(/\s+/);
  let total = 0;
  for (const part of parts) {
    const match = /^(\d+(?:\.\d+)?)(y|month|w|d|h|min|s|ms|us)$/.exec(part);
    if (!match) return null;
    total += Number(match[1]) * DURATION_UNITS[match[2]];
  }
  return parts.length > 0 ? Math.round(total * 1000) / 1000 : null;
}

/** `<unit>: Consumed <time> CPU time[, <size> memory peak][, <size> memory swap peak].` */
export function parseUnitConsumed(message: string, unit: string): UnitConsumed | null {
  const prefix = `${unit}: Consumed `;
  if (!message.startsWith(prefix)) return null;
  const body = message.slice(prefix.length).replace(/\.$/, "");
  const cpu = /^(.+?) CPU time(?=,|$)/.exec(body);
  const peak = /, (\S+) memory peak(?=,|$)/.exec(body);
  const swap = /, (\S+) memory swap peak(?=,|$)/.exec(body);
  return {
    cpuText: cpu?.[1] ?? null,
    cpuSeconds: systemdSeconds(cpu?.[1]),
    memoryPeakText: peak?.[1] ?? null,
    memoryPeakBytes: systemdBytes(peak?.[1]),
    swapPeakText: swap?.[1] ?? null,
    swapPeakBytes: systemdBytes(swap?.[1]),
  };
}

/** `Started|Stopping|Stopped <unit> - <description>.` (the description systemd held at that moment). */
export function parseUnitDescription(message: string, unit: string): UnitDescription | null {
  const match = new RegExp(`^(?:Started|Stopping|Stopped) ${unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: - (.*?))?(?:\\.\\.\\.|\\.)?$`).exec(message);
  if (!match) return null;
  const description = match[1] ?? null;
  const label = description ? /\(([^()]+)\)$/.exec(description)?.[1] ?? null : null;
  return { description, label };
}

/** `<unit>: Main process exited, code=<code>, status=<status>`. */
export function parseUnitExit(message: string, unit: string): { readonly code: string | null; readonly status: string | null } | null {
  if (!message.startsWith(`${unit}: Main process exited, `)) return null;
  return {
    code: /code=([^,\s]+)/.exec(message)?.[1] ?? null,
    status: /status=(\S+)/.exec(message)?.[1] ?? null,
  };
}

/** `<unit>: Failed with result '<result>'.` */
export function parseUnitResult(message: string, unit: string): string | null {
  if (!message.startsWith(`${unit}: Failed with result '`)) return null;
  return /Failed with result '([^']*)'/.exec(message)?.[1] ?? null;
}

/** `<unit>: Scheduled restart job, restart counter is at <n>.` */
export function parseRestartCounter(message: string, unit: string): number | null {
  if (!message.startsWith(`${unit}: Scheduled restart job`)) return null;
  return integer(/restart counter is at (\d+)/.exec(message)?.[1]);
}

/* ------------------------------------------------------------------ selftest */

export interface OomRecordSelftestCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface OomRecordSelftest {
  readonly ok: boolean;
  readonly checks: readonly OomRecordSelftestCheck[];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * THE READER'S OWN KNOWN ANSWERS, run where the view is built so the page can
 * say the parser passed before it prints a number from it. Each fixture is a
 * line in the Spark's exact shape (its numbers invented) or one with a
 * field removed or broken, where the answer must be null and never 0.
 */
export function oomRecordSelftest(): OomRecordSelftest {
  const checks: OomRecordSelftestCheck[] = [];
  const check = (name: string, got: unknown, want: unknown) => checks.push({ name, ok: same(got, want), detail: same(got, want) ? "as expected" : `read ${JSON.stringify(got)}, expected ${JSON.stringify(want)}` });

  const full = parseOomVictim("Out of memory: Killed process 4200001 (python) total-vm:451000000kB, anon-rss:57000000kB, file-rss:24000kB, shmem-rss:17000kB, UID:1000 pgtables:138000kB oom_score_adj:500");
  check("a whole victim line reads every field", full && [full.pid, full.comm, full.totalVmKb, full.anonRssKb, full.fileRssKb, full.shmemRssKb, full.rssKb, full.uid, full.pgtablesKb, full.oomScoreAdj],
    [4200001, "python", 451000000, 57000000, 24000, 17000, 57041000, 1000, 138000, 500]);
  const missing = parseOomVictim("Out of memory: Killed process 4200001 (python) total-vm:451000000kB, anon-rss:57000000kB, file-rss:24000kB, UID:1000 pgtables:138000kB oom_score_adj:500");
  check("a missing shmem-rss reads null, and so does the RSS sum", missing && [missing.shmemRssKb, missing.rssKb, missing.anonRssKb], [null, null, 57000000]);
  const broken = parseOomVictim("Out of memory: Killed process 4200001 (python) total-vm:451000000kB, anon-rss:57000000, file-rss:24000kB, shmem-rss:17000kB, UID:1000 pgtables:kB oom_score_adj:");
  check("a number without its kB, or no number, reads null", broken && [broken.anonRssKb, broken.pgtablesKb, broken.oomScoreAdj, broken.rssKb], [null, null, null, null]);
  const zero = parseOomReap("oom_reaper: reaped process 4200002 (python), now anon-rss:0kB, file-rss:28000kB, shmem-rss:20000kB");
  check("a reaped 0 kB is a reading of 0", zero && [zero.outcome, zero.anonRssKb, zero.fileRssKb], ["reaped", 0, 28000]);
  const next = parseOomVictim("Out of memory: Killed process 4200003 (next-server (v1) total-vm:60000000kB, anon-rss:0kB, file-rss:1700kB, shmem-rss:0kB, UID:1000 pgtables:25000kB oom_score_adj:200");
  check("a comm holding a parenthesis is read whole", next && [next.comm, next.anonRssKb, next.rssKb], ["next-server (v1", 0, 1700]);
  const summary = parseOomKillSummary("oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=dgx-dashboard-admin.service,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/zb-studio-next.service,task=next-server (v1,pid=4200003,uid=1000");
  check("the summary names the invoker's cpuset and the victim's cgroup apart", summary && [summary.cpuset, summary.unit, summary.task, summary.pid, summary.scope], ["dgx-dashboard-admin.service", "zb-studio-next.service", "next-server (v1", 4200003, "global_oom"]);
  const noPid = parseOomKillSummary("oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=user.slice,mems_allowed=0,global_oom,task_memcg=/x/zb-comfy.service,task=python,uid=1000");
  check("a summary without its pid reads no pid", noPid && [noPid.pid, noPid.task, noPid.unit], [null, null, "zb-comfy.service"]);
  const invoked = parseOomInvocation("dashboard-servi invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=0");
  check("the invocation reads its task, mask, order and adj", invoked && [invoked.invoker, invoked.gfpMask, invoked.gfpFlags, invoked.order, invoked.oomScoreAdj], ["dashboard-servi", "0x140cca", "GFP_HIGHUSER_MOVABLE|__GFP_COMP", 0, 0]);
  const consumed = parseUnitConsumed("zb-comfy.service: Consumed 2d 3h 10min 20.250s CPU time, 70.5G memory peak, 2.5G memory swap peak.", "zb-comfy.service");
  check("systemd's Consumed line reads seconds and base-1024 bytes", consumed && [consumed.cpuSeconds, consumed.memoryPeakBytes, consumed.swapPeakBytes], [184_220.25, Math.round(70.5 * 1024 ** 3), Math.round(2.5 * 1024 ** 3)]);
  const bare = parseUnitConsumed("zb-comfy.service: Consumed 19min 40.500s CPU time.", "zb-comfy.service");
  check("a Consumed line with no memory figures reads them null", bare && [bare.cpuSeconds, bare.memoryPeakBytes, bare.swapPeakBytes], [1180.5, null, null]);
  return { ok: checks.every((entry) => entry.ok), checks };
}
