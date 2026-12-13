/**
 * Listing, hashing and freezing a set of top-level entries.
 *
 * A record names a path relative to the archive layout (`<rootId>/<name>/…`),
 * so the same record describes an entry before and after it is renamed into
 * the archive. Inode, size and nanosecond mtime survive a rename unchanged;
 * comparing them across the move is what proves nothing was written between
 * the listing and the seal.
 */
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";

const WRITE_BITS = 0o222;

function kindOf(stat) {
  if (stat.isFile()) return "file";
  if (stat.isDirectory()) return "directory";
  if (stat.isSymbolicLink()) return "symlink";
  return "other";
}

function recordFrom(relPath, stat, extra = {}) {
  return {
    path: relPath,
    type: kindOf(stat),
    size: Number(stat.size),
    mode: Number(stat.mode & 0o7777n),
    mtimeNs: String(stat.mtimeNs),
    ctimeNs: String(stat.ctimeNs),
    ino: String(stat.ino),
    dev: String(stat.dev),
    uid: Number(stat.uid),
    nlink: Number(stat.nlink),
    ...extra,
  };
}

/** Every path under `absPath` (inclusive), depth-first, names sorted. */
export async function listEntry(absPath, relPath) {
  const records = [];
  async function visit(abs, rel) {
    const stat = await fs.lstat(abs, { bigint: true });
    const extra = stat.isSymbolicLink() ? { target: await fs.readlink(abs) } : {};
    records.push(recordFrom(rel, stat, extra));
    if (!stat.isDirectory()) return;
    const names = (await fs.readdir(abs)).sort();
    for (const name of names) await visit(path.join(abs, name), `${rel}/${name}`);
  }
  await visit(absPath, relPath);
  return records;
}

/** Map an archive-relative record path back to an absolute path under `base` (a map of rootId -> dir). */
export function absoluteFor(bases, relPath) {
  const slash = relPath.indexOf("/");
  const rootId = slash < 0 ? relPath : relPath.slice(0, slash);
  const rest = slash < 0 ? "" : relPath.slice(slash + 1);
  const base = bases[rootId];
  if (!base) throw new Error(`No base directory for root ${rootId}`);
  return rest ? path.join(base, ...rest.split("/")) : base;
}

export async function hashFile(absPath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = createReadStream(absPath, { highWaterMark: 4 * 1024 * 1024 });
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex");
}

/** sha256 of every regular file, with a small worker pool. Returns a Map path -> hex. */
export async function hashRecords(records, bases, { concurrency = 4 } = {}) {
  const files = records.filter((record) => record.type === "file");
  const result = new Map();
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const record = files[next];
      next += 1;
      result.set(record.path, await hashFile(absoluteFor(bases, record.path)));
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, files.length)) }, worker));
  return result;
}

/**
 * Remove every write bit (owner, group, other) from each record. Symlinks are
 * skipped (Linux has no lchmod), and so are identity-bound records (`bound`),
 * whose ctime must never move.
 */
export async function freezeRecords(records, bases) {
  for (const record of records) {
    if (record.type === "symlink" || record.bound) continue;
    if ((record.mode & WRITE_BITS) === 0) continue;
    await fs.chmod(absoluteFor(bases, record.path), record.mode & ~WRITE_BITS);
  }
}

/** Put each record's recorded mode back. Missing paths are reported, not fatal, so a partial rollback can finish. */
export async function restoreModes(records, bases) {
  const missing = [];
  for (const record of records) {
    if (record.type === "symlink" || record.bound) continue;
    try {
      await fs.chmod(absoluteFor(bases, record.path), record.mode);
    } catch (error) {
      if (error?.code === "ENOENT") missing.push(record.path);
      else throw error;
    }
  }
  return missing;
}

/** What a rename preserves. (A rename or chmod moves ctime, and the freeze changes mode on purpose.) */
export const IDENTITY_FIELDS = Object.freeze(["type", "size", "mtimeNs", "ino", "dev", "uid", "nlink", "target"]);

/** What a record left untouched preserves: everything, ctime included, so even a chmod is visible. */
export const UNTOUCHED_FIELDS = Object.freeze([...IDENTITY_FIELDS, "mode", "ctimeNs"]);

/**
 * Differences between two listings of the same tree, on the named fields.
 * Paths present on one side only are reported as added/removed.
 */
export function compareListings(before, after, fields = IDENTITY_FIELDS) {
  const left = new Map(before.map((record) => [record.path, record]));
  const right = new Map(after.map((record) => [record.path, record]));
  const differences = [];
  for (const [key, record] of left) {
    const other = right.get(key);
    if (!other) {
      differences.push({ path: key, change: "removed" });
      continue;
    }
    for (const field of fields) {
      if ((record[field] ?? null) !== (other[field] ?? null)) {
        differences.push({ path: key, change: "changed", field, before: record[field] ?? null, after: other[field] ?? null });
      }
    }
  }
  for (const key of right.keys()) if (!left.has(key)) differences.push({ path: key, change: "added" });
  return differences;
}

/** The mode a record has while frozen (identity-bound records and links are never chmod'ed). */
export function frozenMode(record) {
  return record.type === "symlink" || record.bound ? record.mode : record.mode & ~WRITE_BITS;
}

export function summarise(records) {
  let files = 0;
  let directories = 0;
  let bytes = 0;
  for (const record of records) {
    if (record.type === "file") {
      files += 1;
      bytes += record.size;
    } else if (record.type === "directory") {
      directories += 1;
    }
  }
  return { files, directories, bytes };
}
