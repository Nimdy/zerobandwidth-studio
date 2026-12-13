import "server-only";

import fs from "node:fs";
import path from "node:path";

/**
 * WHAT IN THE REPOSITORY CITES A LAB TAKE (the delete dialog's evidence check).
 *
 * Some takes are evidence: a committed parity verdict names its gate Runs by
 * full id (lib/lab/prism-parity/*.verdict.json), and the measured reference,
 * the feature matrix and the rig docs cite takes by the first eight hex digits
 * of their id. Deleting such a take for good is never silent and never
 * impossible: the dialog names each citing line and asks for one more
 * confirmation, and the purge refuses without it.
 *
 * These are tracked files, so they are in every tree the studio runs from
 * (`scripts/studio-dgx.sh --sync` copies `git ls-files`). A prefix can collide
 * with some other hex in a doc (an input's SHA-256 written short, say), so
 * every citation carries its line, and the cost of a false one is only the
 * extra confirmation. A read: nothing here writes.
 */

export interface LabEvidenceCitation {
  /** The citing file, relative to the repository root. */
  readonly source: string;
  /** 1-based. */
  readonly line: number;
  /** The citing line, cut to 240 characters around the match. */
  readonly text: string;
  /** "full-id" names the whole Run id; "prefix" its first eight hex digits. */
  readonly match: "full-id" | "prefix";
}

/** Where evidence lives: each directory's files of that suffix, not recursive. */
export const LAB_EVIDENCE_SOURCES: readonly { readonly dir: string; readonly suffix: string }[] = Object.freeze([
  { dir: "lib/lab/prism-parity", suffix: ".verdict.json" },
  { dir: "docs", suffix: ".md" },
]);

const MAX_CITATIONS = 12;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The repository the evidence is read from: the server's working tree (a test points it elsewhere). */
export function labEvidenceRoot(): string {
  return path.resolve(process.env.LAB_EVIDENCE_ROOT?.trim() || process.cwd());
}

function sourceFiles(root: string): { readonly relative: string; readonly text: string }[] {
  const files: { relative: string; text: string }[] = [];
  for (const source of LAB_EVIDENCE_SOURCES) {
    const dir = path.join(root, source.dir);
    let names: string[];
    try {
      names = fs.readdirSync(dir).filter((name) => name.endsWith(source.suffix)).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile()) continue;
        files.push({ relative: `${source.dir}/${name}`, text: fs.readFileSync(file, "utf8") });
      } catch {
        /* a file that went away between the listing and the read cites nothing */
      }
    }
  }
  return files;
}

function around(line: string, at: number): string {
  if (line.length <= 240) return line.trim();
  const start = Math.max(0, Math.min(at - 100, line.length - 240));
  return `${start > 0 ? "…" : ""}${line.slice(start, start + 240).trim()}${start + 240 < line.length ? "…" : ""}`;
}

/**
 * Every citation of each Run, by its whole id anywhere in these files, or by its eight-hex prefix standing
 * alone (not inside a longer run of hex). At most twelve per Run, in file order.
 */
export function labEvidenceCitations(runIds: readonly string[], root: string = labEvidenceRoot()): ReadonlyMap<string, readonly LabEvidenceCitation[]> {
  const wanted = [...new Set(runIds.map((id) => id.toLowerCase()).filter((id) => RUN_ID.test(id)))];
  const found = new Map<string, LabEvidenceCitation[]>(wanted.map((id) => [id, []]));
  if (!wanted.length) return found;
  const byPrefix = new Map(wanted.map((id) => [id.slice(0, 8), id]));
  const pattern = /(?<![0-9a-f])([0-9a-f]{8})(-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(?![0-9a-f])/gi;
  for (const file of sourceFiles(root)) {
    const lines = file.text.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      pattern.lastIndex = 0;
      const seenHere = new Set<string>();
      for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
        const prefix = match[1].toLowerCase();
        const runId = byPrefix.get(prefix);
        if (!runId || seenHere.has(runId)) continue;
        const whole = match[2] ? `${prefix}${match[2].toLowerCase()}` : null;
        /* A whole id that is another Run's (same first eight digits) is not this one. */
        if (whole && whole !== runId) continue;
        const list = found.get(runId)!;
        if (list.length >= MAX_CITATIONS) continue;
        seenHere.add(runId);
        list.push({ source: file.relative, line: index + 1, text: around(line, match.index), match: whole ? "full-id" : "prefix" });
      }
    }
  }
  return found;
}
