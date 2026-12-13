import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { GIB, KIB, MIB } from "@/lib/system/hardware/facts";

/**
 * THE MEMORY A PLANNER START DRAWS FROM (DGX Spark, 2026-11-24). The
 * guardian's reader for `startPlannerThroughGuardian`
 * (lib/projects/planner-residency.ts), which reports it with each start and
 * each held start. It only reads.
 *
 * Why MemAvailable was not enough. On 2026-11-23 at 23:58 UTC both launches
 * of a guarded start died 55 ms in, at `cudaSetDevice` (NV_ERR_NO_MEMORY from
 * `kgrctxAllocMainCtxBuffer`). Four minutes later (00:02 UTC) MemAvailable
 * read 113.1 GiB: MemFree was 11.4 GiB, 89.0 GiB sat in the page cache, and
 * the largest free block in the Normal zone was 4 MiB. After the owner
 * dropped the cache and compacted memory as root, the same start came up in
 * 20 s. One start cannot say which
 * of the two the driver lacked (free pages, or a large enough free block), so
 * this module reports both and decides neither.
 *
 * What it reads, all world-readable:
 *  - /proc/meminfo: MemFree, MemAvailable, Cached;
 *  - /proc/buddyinfo: the free blocks per order in every Normal zone (the
 *    page size from /proc/self/auxv, AT_PAGESZ), and from them the kernel's
 *    unusable free space index per order (`unusableFreeIndex`);
 *  - /proc/zoneinfo: the Normal zone's free pages and min/low/high watermarks;
 *  - /proc/vmstat: the compact_* and pgmigrate_* counters, read at each launch
 *    and after it so a start's trace carries their change across it;
 *  - the PARENT of the cgroup this process runs in, only when it lies inside
 *    this user's delegated `user@<uid>.service`: on the Spark that is
 *    `app.slice` (Next runs as app.slice/zb-studio-next.service). Its
 *    memory.stat gives the page cache charged to EVERYTHING under app.slice:
 *    the studio's zb-* services and scopes and their dead predecessors (a
 *    stopped planner's or ComfyUI's cache stays charged there), and also the
 *    user's other services there (cic-proxy, cic-ui, dsh) and agents' run
 *    scopes. It is app.slice's share, never "the studio's", and is named so.
 *
 * It writes nothing. A reclaim of that page cache through app.slice's
 * memory.reclaim was built here and removed after the live cells of
 * 2026-11-24 (see `memoryAtLaunch` in planner-residency.ts for why, and for
 * what would bring it back).
 *
 * The root-only sources were checked on the Spark on 2026-11-24 and are NOT
 * read: /proc/pagetypeinfo (0400), debugfs (extfrag_index, unusable_index:
 * 0700) and tracefs. `sudo -n true` asks for a password there, and the owner
 * ruled out passwords, sudoers rules and privileged services for this. Both
 * debugfs indices are derived from /proc/buddyinfo by the kernel's formulas,
 * calibrated against one root read (see `fragmentationIndex`); nothing here
 * tells movable from unmovable pageblocks, and no compaction trace is taken
 * (it would need privileged tracing left enabled).
 *
 * Under `node --test` nothing here reads the machine unless the caller names
 * its own roots.
 */

export interface BuddySummary {
  readonly pageBytes: number;
  /** Free blocks per order (0, 1, 2, ...) in the Normal zone(s), as /proc/buddyinfo lists them. */
  readonly orders: readonly number[];
  /**
   * The kernel's unusable free space index per order, 0..1 (0 = every free
   * page sits in a block of that order or larger; 1 = none does), computed as
   * mm/vmstat.c computes it for /sys/kernel/debug/extfrag/unusable_index
   * (`fill_contig_page_info` and `unusable_free_index`): with free_pages =
   * sum(nr_free[o] << o) and suitable(j) = sum over o >= j of
   * (nr_free[o] << (o - j)), index(j) = (free_pages - (suitable(j) << j)) /
   * free_pages, and 1 when nothing is free. The debugfs file itself is root-only
   * on the Spark (debugfs 0700; `sudo -n` asks for a password), so it is derived
   * here from the world-readable /proc/buddyinfo.
   */
  readonly unusableFreeIndex: readonly number[];
  /**
   * The kernel's fragmentation index per order, as debugfs extfrag/extfrag_index
   * shows it (mm/vmstat.c `__fragmentation_index`): -1 when a free block of that
   * order or larger exists (the request would not fail); otherwise between 0
   * (it would fail for lack of memory) and 1 (it would fail because of
   * fragmentation), = 1000 - (1000 + free_pages * 1000 / 2^order) /
   * free_blocks_total, in thousandths; 0 when nothing is free.
   *
   * CALIBRATED: on 2026-11-24 at 13:29 UTC the lead read the root-only debugfs
   * extfrag_index and unusable_index once, with the owner's approval, beside
   * /proc/buddyinfo; these formulas over buddyinfo alone reproduced both to
   * within about 0.01 at every order (private development evidence of the
   * planner-memory cells, root snapshot 2026-11-24T13:29:20Z). What still needs root is
   * pagetypeinfo's split by migrate type (Unmovable 21.7% of the Normal zone's
   * pageblocks then), which nothing here reads.
   */
  readonly fragmentationIndex: readonly number[];
  /** The largest free block in the Normal zone(s), bytes; 0 when there is none. */
  readonly largestFreeBlockBytes: number;
  /** Free memory held in blocks of at least 2 MiB, bytes. */
  readonly freeBytesInBlocksAtLeast2MiB: number;
  /** Free blocks of at least 8 MiB. */
  readonly freeBlocksAtLeast8MiB: number;
}

export type MeasuredCgroupCache =
  | {
    readonly reachable: true;
    /** The measured cgroup, relative to the cgroup root: on the Spark `/user.slice/user-1000.slice/user@1000.service/app.slice`. */
    readonly cgroup: string;
    /** Page cache charged to it and everything below it, bytes (memory.stat `file`). */
    readonly fileBytes: number;
    /** Of that, on the file LRU lists and not mapped by any process: what a reclaim can take without unmapping anything. */
    readonly unmappedFileBytes: number;
  }
  | { readonly reachable: false; readonly reason: string };

export interface PlannerHostMemory {
  readonly memFreeBytes: number;
  readonly memAvailableBytes: number;
  readonly cachedBytes: number;
  /** Null when /proc/buddyinfo or the page size cannot be read. */
  readonly buddy: BuddySummary | null;
  /** The page cache charged to the parent of the Cockpit's cgroup (app.slice on the Spark) and everything below it. */
  readonly measuredCgroup: MeasuredCgroupCache;
  /**
   * Page cache charged outside that cgroup (system services, ssh sessions,
   * other users), bytes; null when the cgroup could not be read.
   */
  readonly cacheOutsideCgroupBytes: number | null;
  /** The Normal zone's free pages and watermarks (/proc/zoneinfo); null when unreadable. */
  readonly normalZone: NormalZoneWatermarks | null;
  /** /proc/vmstat's compact_* and pgmigrate_* counters at the read; null when unreadable. */
  readonly compaction: Readonly<Record<string, number>> | null;
}

export interface PlannerHostMemoryRoots {
  /** `/proc` by default. */
  readonly procRoot?: string;
  /** `/sys/fs/cgroup` by default. */
  readonly cgroupRoot?: string;
  /** This process's uid by default. */
  readonly uid?: number;
}

const AT_PAGESZ = 6;
const TWO_MIB = 2 * MIB;
const EIGHT_MIB = 8 * MIB;

/* ------------------------------------------------------------- parsers */

/** `/proc/meminfo` in bytes, by key. */
export function parseMeminfo(text: string): ReadonlyMap<string, number> {
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)(?:\s+kB)?$/.exec(line.trim());
    if (match) values.set(match[1], Number(match[2]) * (line.trim().endsWith("kB") ? KIB : 1));
  }
  return values;
}

/** `/proc/buddyinfo`: free block counts per order, for every zone named `zone`, summed over nodes. */
export function parseBuddyinfo(text: string, zone = "Normal"): readonly number[] | null {
  let sums: number[] | null = null;
  for (const line of text.split("\n")) {
    const match = /^Node\s+\d+,\s+zone\s+(\S+)\s+([\d\s]+)$/.exec(line.trim());
    if (!match || match[1] !== zone) continue;
    const counts = match[2].trim().split(/\s+/).map(Number);
    if (counts.some((count) => !Number.isSafeInteger(count))) return null;
    sums ??= [];
    counts.forEach((count, order) => {
      sums![order] = (sums![order] ?? 0) + count;
    });
  }
  return sums;
}

export function summarizeBuddy(counts: readonly number[], pageBytes: number): BuddySummary {
  let largest = 0;
  let inLarge = 0;
  let atLeast8 = 0;
  counts.forEach((count, order) => {
    const block = pageBytes * 2 ** order;
    if (count > 0) largest = Math.max(largest, block);
    if (block >= TWO_MIB) inLarge += count * block;
    if (block >= EIGHT_MIB) atLeast8 += count;
  });
  return {
    pageBytes,
    orders: [...counts],
    unusableFreeIndex: counts.map((_, order) => unusableFreeIndex(counts, order)),
    fragmentationIndex: counts.map((_, order) => fragmentationIndex(counts, order)),
    largestFreeBlockBytes: largest,
    freeBytesInBlocksAtLeast2MiB: inLarge,
    freeBlocksAtLeast8MiB: atLeast8,
  };
}

/** mm/vmstat.c `unusable_free_index`, as a fraction rounded to the kernel's three decimals. */
export function unusableFreeIndex(counts: readonly number[], order: number): number {
  let freePages = 0;
  let suitable = 0;
  counts.forEach((count, o) => {
    freePages += count * 2 ** o;
    if (o >= order) suitable += count * 2 ** (o - order);
  });
  if (freePages === 0) return 1;
  return Math.floor(((freePages - suitable * 2 ** order) * 1000) / freePages) / 1000;
}

/** mm/vmstat.c `__fragmentation_index`, as a fraction to the kernel's three decimals (-1: a suitable block exists). */
export function fragmentationIndex(counts: readonly number[], order: number): number {
  let freePages = 0;
  let blocksTotal = 0;
  let suitable = 0;
  counts.forEach((count, o) => {
    blocksTotal += count;
    freePages += count * 2 ** o;
    if (o >= order) suitable += count * 2 ** (o - order);
  });
  if (blocksTotal === 0) return 0;
  if (suitable > 0) return -1;
  return (1000 - Math.floor((1000 + Math.floor((freePages * 1000) / 2 ** order)) / blocksTotal)) / 1000;
}

/** The Normal zone's free pages and watermarks from /proc/zoneinfo, summed over nodes, in pages. */
export interface NormalZoneWatermarks {
  readonly freePages: number;
  readonly minPages: number;
  readonly lowPages: number;
  readonly highPages: number;
  readonly managedPages: number | null;
}

/** /proc/zoneinfo: every `Node N, zone Normal` section's `pages free`, `min`, `low`, `high` and `managed`. */
export function parseZoneinfoNormal(text: string): NormalZoneWatermarks | null {
  let inNormal = false;
  let found = false;
  const sum = { free: 0, min: 0, low: 0, high: 0, managed: 0 };
  let managedSeen = false;
  for (const raw of text.split("\n")) {
    const zone = /^Node\s+\d+,\s+zone\s+(\S+)/.exec(raw);
    if (zone) {
      inNormal = zone[1] === "Normal";
      found ||= inNormal;
      continue;
    }
    if (!inNormal) continue;
    const line = raw.trim();
    const free = /^pages free\s+(\d+)$/.exec(line);
    if (free) {
      sum.free += Number(free[1]);
      continue;
    }
    const mark = /^(min|low|high|managed)\s+(\d+)$/.exec(line);
    if (mark) {
      sum[mark[1] as "min" | "low" | "high" | "managed"] += Number(mark[2]);
      if (mark[1] === "managed") managedSeen = true;
    }
  }
  if (!found) return null;
  return { freePages: sum.free, minPages: sum.min, lowPages: sum.low, highPages: sum.high, managedPages: managedSeen ? sum.managed : null };
}

/** /proc/vmstat's compaction and migration counters (`compact_*`, `pgmigrate_*`), all world-readable. */
export function parseCompactionCounters(text: string): Readonly<Record<string, number>> {
  const counters: Record<string, number> = {};
  for (const line of text.split("\n")) {
    const match = /^((?:compact|pgmigrate)_\w+)\s+(\d+)$/.exec(line.trim());
    if (match) counters[match[1]] = Number(match[2]);
  }
  return counters;
}

/** after - before for every counter read both times; null when either side is missing. */
export function compactionDelta(
  before: Readonly<Record<string, number>> | null,
  after: Readonly<Record<string, number>> | null,
): Readonly<Record<string, number>> | null {
  if (before === null || after === null) return null;
  const delta: Record<string, number> = {};
  for (const key of Object.keys(after)) {
    if (typeof before[key] === "number") delta[key] = after[key] - before[key];
  }
  return delta;
}

/** AT_PAGESZ from `/proc/self/auxv` (pairs of native-endian unsigned longs, 64-bit hosts only). */
export function pageSizeFromAuxv(auxv: Buffer): number | null {
  for (let offset = 0; offset + 16 <= auxv.length; offset += 16) {
    const type = auxv.readBigUInt64LE(offset);
    if (type === BigInt(0)) return null;
    if (type === BigInt(AT_PAGESZ)) {
      const value = Number(auxv.readBigUInt64LE(offset + 8));
      return value > 0 && (value & (value - 1)) === 0 ? value : null;
    }
  }
  return null;
}

/** cgroup v2 `memory.stat`, bytes by key. */
export function parseMemoryStat(text: string): ReadonlyMap<string, number> {
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^(\S+)\s+(\d+)$/.exec(line.trim());
    if (match) values.set(match[1], Number(match[2]));
  }
  return values;
}

/**
 * The cgroup whose page cache is measured, from this process's
 * `/proc/self/cgroup` (cgroup v2, `0::<path>`): the parent of the cgroup it
 * runs in (app.slice on the Spark), accepted only inside
 * `/user.slice/user-<uid>.slice/user@<uid>.service`, the subtree systemd
 * delegates to this user. Anything else (a system service, an ssh session's
 * scope, another user's manager, cgroup v1) is not measured.
 */
export function parentCgroupFromSelf(selfCgroup: string, uid: number): { readonly cgroup: string } | { readonly reason: string } {
  const line = selfCgroup.split("\n").find((entry) => entry.startsWith("0::"));
  if (!line) return { reason: "this host does not run the Cockpit under a cgroup v2 hierarchy" };
  const own = line.slice(3).trim();
  const delegated = `/user.slice/user-${uid}.slice/user@${uid}.service`;
  if (!own.startsWith(`${delegated}/`) || own.includes("/../") || own.endsWith("/..")) {
    return { reason: `the Cockpit runs in ${own || "/"}, outside this user's delegated ${delegated}` };
  }
  const parent = path.posix.dirname(own);
  if (parent !== delegated && !parent.startsWith(`${delegated}/`)) {
    return { reason: `the Cockpit's cgroup ${own} has no parent inside ${delegated}` };
  }
  return { cgroup: parent };
}

/* -------------------------------------------------------------- reading */

function testRefusal(roots: PlannerHostMemoryRoots): string | null {
  return process.env.NODE_TEST_CONTEXT && (roots.procRoot === undefined || roots.cgroupRoot === undefined)
    ? "a test never reads this machine's own memory"
    : null;
}

function resolvedRoots(roots: PlannerHostMemoryRoots): { readonly proc: string; readonly cgroup: string; readonly uid: number | null } {
  return {
    proc: roots.procRoot ?? "/proc",
    cgroup: roots.cgroupRoot ?? "/sys/fs/cgroup",
    uid: roots.uid ?? (typeof process.getuid === "function" ? process.getuid() : null),
  };
}

async function cgroupCache(proc: string, cgroupRoot: string, uid: number | null): Promise<MeasuredCgroupCache> {
  if (uid === null) return { reachable: false, reason: "this host has no user ids" };
  let self: string;
  try {
    self = await fs.readFile(path.join(proc, "self", "cgroup"), "utf8");
  } catch {
    return { reachable: false, reason: "the Cockpit's own cgroup could not be read" };
  }
  const found = parentCgroupFromSelf(self, uid);
  if ("reason" in found) return { reachable: false, reason: found.reason };
  let stat: ReadonlyMap<string, number>;
  try {
    stat = parseMemoryStat(await fs.readFile(path.join(cgroupRoot, found.cgroup, "memory.stat"), "utf8"));
  } catch {
    return { reachable: false, reason: `the memory controller is not enabled on ${found.cgroup}` };
  }
  const file = stat.get("file");
  const active = stat.get("active_file");
  const inactive = stat.get("inactive_file");
  const mapped = stat.get("file_mapped") ?? 0;
  if (file === undefined || active === undefined || inactive === undefined) {
    return { reachable: false, reason: `${found.cgroup}'s memory.stat has no file counters` };
  }
  return { reachable: true, cgroup: found.cgroup, fileBytes: file, unmappedFileBytes: Math.max(0, active + inactive - mapped) };
}

/**
 * The host memory a start draws from, or null when /proc/meminfo cannot be
 * read (no opinion, as at the render guardian's host gate). Buddy facts and
 * the measured cgroup's cache are each absent on their own when unreadable.
 */
export async function readPlannerHostMemory(roots: PlannerHostMemoryRoots = {}): Promise<PlannerHostMemory | null> {
  if (testRefusal(roots)) return null;
  const { proc, cgroup, uid } = resolvedRoots(roots);
  let meminfo: ReadonlyMap<string, number>;
  try {
    meminfo = parseMeminfo(await fs.readFile(path.join(proc, "meminfo"), "utf8"));
  } catch {
    return null;
  }
  const memFree = meminfo.get("MemFree");
  const memAvailable = meminfo.get("MemAvailable");
  const cached = meminfo.get("Cached");
  if (memFree === undefined || memAvailable === undefined || cached === undefined) return null;

  let buddy: BuddySummary | null = null;
  try {
    const pageBytes = pageSizeFromAuxv(await fs.readFile(path.join(proc, "self", "auxv")));
    const counts = parseBuddyinfo(await fs.readFile(path.join(proc, "buddyinfo"), "utf8"));
    if (pageBytes !== null && counts !== null) buddy = summarizeBuddy(counts, pageBytes);
  } catch {
    buddy = null;
  }
  const measuredCgroup = await cgroupCache(proc, cgroup, uid);
  let normalZone: NormalZoneWatermarks | null = null;
  try {
    normalZone = parseZoneinfoNormal(await fs.readFile(path.join(proc, "zoneinfo"), "utf8"));
  } catch {
    normalZone = null;
  }
  let compaction: Readonly<Record<string, number>> | null = null;
  try {
    compaction = parseCompactionCounters(await fs.readFile(path.join(proc, "vmstat"), "utf8"));
  } catch {
    compaction = null;
  }
  return {
    memFreeBytes: memFree,
    memAvailableBytes: memAvailable,
    cachedBytes: cached,
    buddy,
    measuredCgroup,
    cacheOutsideCgroupBytes: measuredCgroup.reachable ? Math.max(0, cached - measuredCgroup.fileBytes) : null,
    normalZone,
    compaction,
  };
}

/* ------------------------------------------------------------- words */

export function gibWords(bytes: number | null): string {
  return bytes === null ? "an unreadable amount" : `${(bytes / GIB).toFixed(1)} GiB`;
}

export function blockWords(bytes: number): string {
  if (bytes <= 0) return "none";
  return bytes >= MIB ? `${Math.round(bytes / MIB)} MiB` : `${Math.round(bytes / KIB)} KiB`;
}

/**
 * One sentence of facts for a refusal or a trace: what the kernel had free,
 * and where the page cache sat. The measured cgroup is named by its own name
 * ("outside app.slice"), and the free blocks by their zone.
 */
export function hostMemoryWords(memory: PlannerHostMemory): string {
  const outside = memory.cacheOutsideCgroupBytes === null || !memory.measuredCgroup.reachable
    ? ""
    : `, ${gibWords(memory.cacheOutsideCgroupBytes)} of it charged outside ${path.posix.basename(memory.measuredCgroup.cgroup)}`;
  const buddy = memory.buddy === null
    ? ""
    : `; largest free block in the Normal zone ${blockWords(memory.buddy.largestFreeBlockBytes)}, ${memory.buddy.freeBlocksAtLeast8MiB} free blocks of 8 MiB or more`;
  return `${gibWords(memory.memFreeBytes)} free and ${gibWords(memory.memAvailableBytes)} available, ${gibWords(memory.cachedBytes)} in the page cache${outside}${buddy}`;
}
