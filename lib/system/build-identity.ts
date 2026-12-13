import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * WHICH BUILD THIS NEXT PROCESS SERVES (2026-11-23, orchestration unit 5).
 *
 * The Spark serves one of two slot builds, `.next/slot-a` or `.next/slot-b`. `start-next.sh` names the slot from
 * line 1 of `.zb-next-slot` and starts `next start` with `ZB_NEXT_DIST_DIR=.next/<slot>`, so the process's own
 * environment says which directory it serves, that directory's `BUILD_ID` says which build that is, and line 2 of
 * the pointer is the revision the deploy wrote. The deploy activator (`scripts/spark/activate-next-slot.py`) reads
 * this through `GET /api/health` to prove that the process answering is the build it installed, and after a
 * rollback the build it restored.
 *
 * Lifted from the forensic acquisition context (`lib/forensics/build-identity.ts`), which reads the same three
 * facts the same way and records them in every forensic case; it now calls these functions, so the two can never
 * disagree.
 */

/** A slot directory's name: the only dist directories a deploy switches between. */
const SLOT_NAME = /^slot-[ab]$/;

export interface ServedBuildIdentity {
  /** `slot-a` or `slot-b`: the dist directory this process serves; null for the plain `.next` of a first install. */
  readonly slot: string | null;
  /** That directory's `BUILD_ID`; null when it has none (a development server). */
  readonly buildId: string | null;
  /** Line 2 of `.zb-next-slot`, the revision the deploy wrote, when its line 1 names this process's slot; else null. */
  readonly servedRevision: string | null;
}

export interface BuildIdentityFiles extends ServedBuildIdentity {
  /** The absolute dist directory, inside the application tree. */
  readonly distPath: string;
}

async function optionalText(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 128 * 1024) return null;
    return (await fs.readFile(file, "utf8")).trim();
  } catch { return null; }
}

/**
 * The dist directory a launcher named, resolved inside the application tree. `ZB_NEXT_DIST_DIR` is owned by the
 * launcher, never by a request. Throws when it resolves outside the tree (or to the tree itself).
 */
export function resolveDistPath(root: string = process.cwd(), dist: string = process.env.ZB_NEXT_DIST_DIR ?? ".next"): string {
  const distPath = path.resolve(root, dist);
  if (!distPath.startsWith(root + path.sep)) throw new Error("Build directory is outside the application tree.");
  return distPath;
}

/** Read the build identity files as they are on disk now. Reads only; throws like `resolveDistPath`. */
export async function readBuildIdentityFiles(
  root: string = process.cwd(),
  dist: string = process.env.ZB_NEXT_DIST_DIR ?? ".next",
): Promise<BuildIdentityFiles> {
  const distPath = resolveDistPath(root, dist);
  const [buildId, slotRecord] = await Promise.all([
    optionalText(path.join(distPath, "BUILD_ID")),
    optionalText(path.join(root, ".zb-next-slot")),
  ]);
  const slotLines = slotRecord?.split("\n") ?? [];
  const name = path.basename(distPath);
  const servedRevision = slotLines[0] === name ? slotLines[1] ?? null : null;
  return { distPath, buildId, servedRevision, slot: SLOT_NAME.test(name) ? name : null };
}

const NONE: ServedBuildIdentity = { slot: null, buildId: null, servedRevision: null };
let served: ServedBuildIdentity | null = null;

/**
 * The build this process serves, for `GET /api/health`. Next reads `BUILD_ID` once, when it starts, so the first
 * complete reading is kept for the life of the process: a slot rewritten on disk under a running server does not
 * change what it reports, which is what it still serves. A reading without a `BUILD_ID` is not kept, and a launcher
 * that named a directory outside the tree reads as all null. Never throws.
 */
export async function servedBuildIdentity(): Promise<ServedBuildIdentity> {
  if (served) return served;
  try {
    const { slot, buildId, servedRevision } = await readBuildIdentityFiles();
    const reading = { slot, buildId, servedRevision };
    if (buildId) served = reading;
    return reading;
  } catch {
    return NONE;
  }
}
