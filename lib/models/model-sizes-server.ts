import "server-only";

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { isModelFile } from "@/lib/models/model-inventory";

/** At most this many files are read per page load; ComfyUI's model folders hold well under a hundred. */
const MAX_FILES = 4_000;

/**
 * HOW BIG EACH INSTALLED MODEL IS, for the Models page (2026-11-17). ComfyUI's GET /models lists names only, so the
 * page reads each listed weight file's size with one `stat` under ComfyUI's models directory (COMFY_MODELS_DIR, as
 * every model reader here resolves it). Read-only: it never opens, hashes, moves or deletes a file; a name that does
 * not resolve inside the models directory, or is not there, is simply left without a size. The node packs and
 * non-weight files (configs, fonts) are not read.
 */
export async function installedModelSizes(
  installed: Readonly<Record<string, readonly string[]>>,
  modelsDir: string = process.env.COMFY_MODELS_DIR ?? path.join(os.homedir(), "ComfyUI", "models"),
): Promise<Record<string, number>> {
  const root = path.resolve(modelsDir);
  const sizes: Record<string, number> = {};
  const reads: Promise<void>[] = [];
  for (const [folder, files] of Object.entries(installed)) {
    if (folder === "custom_nodes") continue;
    for (const file of files) {
      if (reads.length >= MAX_FILES) break;
      if (!isModelFile(file)) continue;
      const absolute = path.resolve(root, folder, file);
      if (!absolute.startsWith(`${root}${path.sep}`)) continue;
      reads.push(fs.stat(absolute).then(
        (stat) => { if (stat.isFile()) sizes[`${folder}/${file}`] = stat.size; },
        () => {},
      ));
    }
  }
  await Promise.all(reads);
  return sizes;
}
