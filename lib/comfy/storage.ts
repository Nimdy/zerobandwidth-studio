import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { INPUT_DIR, OUTPUT_DIR } from "./comfy-io";
import type { Shot } from "@/lib/projects/types";

/**
 * Per-project disk accounting so old renders can be pruned before they fill the
 * drive.
 *
 * THE LAYOUT IS MIXED, AND HALF OF IT WAS INVISIBLE UNTIL 2026-08-30. Some
 * lanes write under a SLUG and the two busiest write under the project ID:
 *
 *   video/<slug>/                       clip takes            (slug)
 *   export/<slug>/                      the exported cut      (slug)
 *   keyframe/projects/<projectId>/...   every keyframe        (ID)
 *   storyboard/<projectId>/<panelId>/   every panel sketch    (ID)
 *
 * This scanned `<kind>/<slug>` only, so `keyframe/<slug>` was a dead path --
 * `ls output/keyframe` contains nothing but `projects` -- and `storyboard` was
 * not a kind at all. Measured on the live install: "Signal City (demo)" reported
 * 0 B and 0 files against a real 4,485,230 B of keyframes and 33,157,818 B of
 * sketches, 37.6 MB it could neither see nor reclaim. The delete modal read
 * "Reclaims 0 B" and told the truth about what it was going to do.
 *
 * The cost had already accumulated: 28 directories under those two ID-keyed
 * roots belong to projects no longer in the store and hold 276.5 MB between
 * them, because `deleteProjectFiles` never touched them either.
 *
 * lip-sync slices live in INPUT_DIR as slice_<shotId>.wav.
 */

/** Roots holding `<kind>/<slug>/...`. */
const SLUG_MEDIA_KINDS = ["keyframe", "video", "character", "export", "design"] as const;

/**
 * Roots holding project media under the project ID rather than its slug, as a
 * path RELATIVE to OUTPUT_DIR. These are where the live lanes actually write:
 * `project-keyframe-workflow-package-contract` and its conditioned sibling emit
 * `keyframe/projects/<projectId>/shots/<shotId>/...`, and
 * `storyboard-panel-workflow-package-contract` emits
 * `storyboard/<projectId>/<panelId>`.
 *
 * `keyframe` stays in the slug list as well: it costs one missing-directory
 * stat, and a pre-existing install may still hold slug-keyed keyframes.
 */
/*
 * `songs/<projectId>` joined the list on 2026-09-02 with the project song lane
 * (`lib/projects/project-song.ts`): the attach route copies the track there so
 * a project owns its bytes, and this is what reclaims them on delete.
 */
const ID_MEDIA_ROOTS = ["keyframe/projects", "storyboard", "songs"] as const;

/**
 * Reject any slug that isn't a plain slugify() output (defense against a bad
 * db). Strict allowlist: lowercase alnum + hyphens, must start alphanumeric —
 * so ".", "..", "", "/", whitespace, and path tricks are all refused before any
 * fs.rm. path.join(dir, ".") would otherwise collapse to the shared media dir.
 */
function safeSlug(slug: string): string | null {
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) ? slug : null;
}

/**
 * The same defence for a project ID, which now also reaches `fs.rm`.
 *
 * Deliberately stricter than the slug rule: a project id is a v4 UUID, so this
 * demands that exact shape rather than a general charset. Anything else -- an
 * empty string, a dot, a traversal -- is refused before any path is built, since
 * `path.join(root, "..")` would otherwise climb out of the media root.
 */
function safeProjectId(id: string): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

async function dirSize(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return { bytes, files }; // missing dir → 0
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = await dirSize(p);
      bytes += sub.bytes;
      files += sub.files;
    } else {
      try {
        const st = await fs.stat(p);
        bytes += st.size;
        files += 1;
      } catch {
        /* vanished mid-walk */
      }
    }
  }
  return { bytes, files };
}

export interface ProjectStorage {
  bytes: number;
  files: number;
}

/** Total bytes/files a project's renders occupy on disk. */
export async function projectStorage(
  slug: string,
  shots: Pick<Shot, "id">[],
  /*
   * The project ID, for the two roots keyed by it. Optional so a caller that
   * genuinely has only a slug still gets the slug-keyed total rather than
   * nothing -- but every real caller has the project in hand, and without it
   * this under-reports by every keyframe and every sketch the project owns.
   */
  projectId?: string | null,
): Promise<ProjectStorage> {
  const safe = safeSlug(slug);
  let bytes = 0;
  let files = 0;
  for (const kind of safe ? SLUG_MEDIA_KINDS : []) {
    const s = await dirSize(path.join(OUTPUT_DIR, kind, safe as string));
    bytes += s.bytes;
    files += s.files;
  }
  const safeId = typeof projectId === "string" ? safeProjectId(projectId) : null;
  for (const root of safeId ? ID_MEDIA_ROOTS : []) {
    const s = await dirSize(path.join(OUTPUT_DIR, root, safeId as string));
    bytes += s.bytes;
    files += s.files;
  }
  if (!safe && !safeId) return { bytes: 0, files: 0 };
  for (const shot of shots) {
    try {
      const st = await fs.stat(path.join(INPUT_DIR, `slice_${shot.id}.wav`));
      bytes += st.size;
      files += 1;
    } catch {
      /* no slice */
    }
  }
  return { bytes, files };
}

/** Delete every file a project owns (called when the project is deleted). */
export async function deleteProjectFiles(
  slug: string,
  shots: Pick<Shot, "id">[],
  /*
   * The project ID, so the two ID-keyed roots are actually reclaimed. Without
   * it a delete freed the slug-keyed clips and left every keyframe and every
   * panel sketch behind -- 276.5 MB of such orphans had accumulated on the live
   * install by 2026-08-30, from 28 projects that no longer exist.
   */
  projectId?: string | null,
): Promise<void> {
  const safe = safeSlug(slug);
  for (const kind of safe ? SLUG_MEDIA_KINDS : []) {
    await fs
      .rm(path.join(OUTPUT_DIR, kind, safe as string), { recursive: true, force: true })
      .catch(() => {});
  }
  const safeId = typeof projectId === "string" ? safeProjectId(projectId) : null;
  for (const root of safeId ? ID_MEDIA_ROOTS : []) {
    await fs
      .rm(path.join(OUTPUT_DIR, root, safeId as string), { recursive: true, force: true })
      .catch(() => {});
  }
  if (!safe && !safeId) return;
  for (const shot of shots) {
    await fs
      .rm(path.join(INPUT_DIR, `slice_${shot.id}.wav`), { force: true })
      .catch(() => {});
  }
}

/** Delete a library character's rendered/uploaded refs (OUTPUT/character-library/<id>). */
export async function deleteCharacterFiles(id: string): Promise<void> {
  if (!/^[a-f0-9-]{8,}$/i.test(id)) return; // UUID-ish only, before any fs.rm
  await fs
    .rm(path.join(OUTPUT_DIR, "character-library", id), { recursive: true, force: true })
    .catch(() => {});
}

/** Delete a library location's rendered/uploaded refs (OUTPUT/location-library/<id>). */
export async function deleteLocationFiles(id: string): Promise<void> {
  if (!/^[a-f0-9-]{8,}$/i.test(id)) return;
  await fs
    .rm(path.join(OUTPUT_DIR, "location-library", id), { recursive: true, force: true })
    .catch(() => {});
}

export interface DiskUsage {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
}

/** Free/total space on the volume that holds the ComfyUI output dir. */
export async function diskUsage(): Promise<DiskUsage | null> {
  try {
    const s = await fs.statfs(OUTPUT_DIR);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { totalBytes: total, freeBytes: free, usedBytes: total - free };
  } catch {
    return null;
  }
}
