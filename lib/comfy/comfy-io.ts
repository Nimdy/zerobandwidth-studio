import "server-only";
import { constants as fsConstants } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { baseName, sanitizeSubfolder } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";
import {
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
  assertNotWorkflowPackageRunInputPath,
} from "@/lib/comfy/workflow-run-input-namespace";

/**
 * File-level helpers for the LOCAL ComfyUI. Stage 2 (WAN) reads its reference
 * image and audio from ComfyUI's input dir, so we move stage-1 outputs there
 * and write audio slices there. Paths are configurable for non-default installs.
 */
export const INPUT_DIR =
  process.env.COMFY_INPUT_DIR ?? path.join(os.homedir(), "ComfyUI", "input");
export const OUTPUT_DIR =
  process.env.COMFY_OUTPUT_DIR ?? path.join(os.homedir(), "ComfyUI", "output");

function pathIsWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === ""
    || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function canonicalInputWriteTarget(filename: string): Promise<{
  inputRoot: string;
  reservedRoot: string;
  target: string;
}> {
  assertNotWorkflowPackageRunInputPath(filename);
  await fs.mkdir(INPUT_DIR, { recursive: true });
  const destination = path.join(INPUT_DIR, filename);
  let target: string;
  try {
    target = await fs.realpath(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    target = path.join(await fs.realpath(path.dirname(destination)), path.basename(destination));
  }
  const inputRoot = await fs.realpath(INPUT_DIR);
  const reservedRoot = path.join(inputRoot, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE);
  if (!pathIsWithin(inputRoot, target)) {
    throw new Error("ComfyUI input path resolves outside the configured input directory.");
  }
  if (pathIsWithin(reservedRoot, target)) {
    throw new Error(
      "ComfyUI input path belongs to the reserved Workflow Package Run-input namespace.",
    );
  }
  return { inputRoot, reservedRoot, target };
}

async function openInputWriteTarget(filename: string): Promise<Awaited<ReturnType<typeof fs.open>>> {
  const resolved = await canonicalInputWriteTarget(filename);
  const handle = await fs.open(
    resolved.target,
    fsConstants.O_WRONLY
      | fsConstants.O_CREAT
      | fsConstants.O_NOFOLLOW
      | fsConstants.O_NONBLOCK,
    0o666,
  );
  try {
    const [opened, current, currentPath] = await Promise.all([
      handle.stat(),
      fs.lstat(resolved.target),
      fs.realpath(resolved.target),
    ]);
    if (!opened.isFile() || opened.nlink !== 1) {
      throw new Error(
        "ComfyUI input destination must be one regular file with no hardlink aliases.",
      );
    }
    if (
      current.isSymbolicLink()
      || !current.isFile()
      || current.dev !== opened.dev
      || current.ino !== opened.ino
      || !pathIsWithin(resolved.inputRoot, currentPath)
      || pathIsWithin(resolved.reservedRoot, currentPath)
    ) {
      throw new Error("ComfyUI input destination changed or crossed its reserved boundary.");
    }
    return handle;
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

/** Absolute path of a file in ComfyUI's input dir. */
export function inputPath(filename: string): string {
  return path.join(INPUT_DIR, filename);
}

/** Write bytes into ComfyUI's input dir; returns a ComfyRef for it. */
export async function saveInputFile(
  filename: string,
  data: Uint8Array,
): Promise<ComfyRef> {
  const destination = await openInputWriteTarget(filename);
  try {
    await destination.truncate(0);
    await destination.writeFile(data);
  } finally {
    await destination.close().catch(() => undefined);
  }
  return { filename, subfolder: "", type: "input" };
}

/** Copy an existing local file into ComfyUI's input dir; returns a ComfyRef. */
export async function copyInputFile(
  filename: string,
  sourcePath: string,
): Promise<ComfyRef> {
  const source = await fs.open(
    sourcePath,
    fsConstants.O_RDONLY | fsConstants.O_NONBLOCK,
  );
  let destination: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    const sourceStat = await source.stat();
    if (!sourceStat.isFile()) {
      throw new Error("ComfyUI input copy source must be a regular file.");
    }
    destination = await openInputWriteTarget(filename);
    const destinationStat = await destination.stat();
    if (sourceStat.dev !== destinationStat.dev || sourceStat.ino !== destinationStat.ino) {
      await destination.truncate(0);
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let position = 0;
      while (true) {
        const { bytesRead } = await source.read(buffer, 0, buffer.byteLength, position);
        if (bytesRead === 0) break;
        let written = 0;
        while (written < bytesRead) {
          const result = await destination.write(
            buffer,
            written,
            bytesRead - written,
            position + written,
          );
          if (result.bytesWritten < 1) {
            throw new Error("ComfyUI input copy made no write progress.");
          }
          written += result.bytesWritten;
        }
        position += bytesRead;
      }
      await destination.chmod(sourceStat.mode & 0o7777);
    }
  } finally {
    await destination?.close().catch(() => undefined);
    await source.close().catch(() => undefined);
  }
  return { filename, subfolder: "", type: "input" };
}

/** Best-effort removal of a file previously saved in ComfyUI's input dir. */
export async function removeInputFile(ref: ComfyRef): Promise<void> {
  if (ref.type !== "input") return;
  const selector = ref.subfolder
    ? `${ref.subfolder}/${ref.filename}`
    : ref.filename;
  assertNotWorkflowPackageRunInputPath(selector);
  if (ref.subfolder) return;
  const cleanFile = baseName(ref.filename);
  await fs.rm(path.join(INPUT_DIR, cleanFile), { force: true }).catch(() => undefined);
}

/** Write bytes into a subfolder of ComfyUI's output dir; returns a ComfyRef. */
export async function saveOutputFile(
  subfolder: string,
  filename: string,
  data: Uint8Array,
): Promise<ComfyRef> {
  const cleanSub = sanitizeSubfolder(subfolder);
  const cleanFile = baseName(filename);
  const dir = path.join(OUTPUT_DIR, cleanSub);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, cleanFile), data);
  return { filename: cleanFile, subfolder: cleanSub, type: "output" };
}

/**
 * Copy a rendered keyframe (ComfyUI output) into the input dir so a LoadImage
 * node can consume it. Returns the input-relative filename to reference.
 * A caller-owned destination stem makes crash retries address the same copied
 * bytes; callers that omit it retain the existing random-name behavior.
 */
export async function promoteToInput(
  ref: ComfyRef,
  destinationStem?: string,
): Promise<string> {
  // Harden against a tampered/compromised ComfyUI ref escaping either IO dir:
  // strip any directory components from the filename and any ".." from subfolder.
  const cleanFile = baseName(ref.filename);
  const cleanSub = sanitizeSubfolder(ref.subfolder ?? "");
  // Unguarded uploads already live in ComfyUI/input. Preserve their bytes and
  // relative LoadImage name instead of making a redundant random copy. A
  // deterministic destination is different: the guarded Run needs an immutable
  // snapshot even when the source itself is an input ref.
  if (ref.type === "input" && !destinationStem) {
    return cleanSub ? `${cleanSub}/${cleanFile}` : cleanFile;
  }
  const src = path.join(ref.type === "input" ? INPUT_DIR : OUTPUT_DIR, cleanSub, cleanFile);
  const ext = path.extname(cleanFile) || ".png";
  const safeStem = destinationStem
    ? baseName(destinationStem).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 160)
    : null;
  if (destinationStem && !safeStem) {
    throw new Error("A deterministic promoted-input destination requires a safe stem.");
  }
  const dest = `${safeStem ?? `keyframe_${randomUUID().slice(0, 8)}`}${ext}`;
  await fs.mkdir(INPUT_DIR, { recursive: true });
  const destinationPath = path.join(INPUT_DIR, dest);
  if (!safeStem) {
    await fs.copyFile(src, destinationPath);
    return dest;
  }

  // Freeze first, publish second. Linking a complete same-filesystem temporary
  // snapshot is an exclusive create: it cannot replace an existing Run-bound
  // destination. A replay is accepted only when its source bytes still equal
  // the already-published snapshot; changed source bytes fail closed.
  const temporaryPath = path.join(
    INPUT_DIR,
    `.${dest}.${randomUUID()}.tmp`,
  );
  try {
    await fs.copyFile(src, temporaryPath, fsConstants.COPYFILE_EXCL);
    try {
      await fs.link(temporaryPath, destinationPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existingStat = await fs.lstat(destinationPath);
      if (!existingStat.isFile()) {
        throw new Error(
          `Refusing non-regular immutable promoted input destination ${dest}.`,
        );
      }
      const [candidate, existing] = await Promise.all([
        fs.readFile(temporaryPath),
        fs.readFile(destinationPath),
      ]);
      if (!candidate.equals(existing)) {
        throw new Error(
          `Refusing to replace immutable promoted input ${dest}: the source bytes changed.`,
        );
      }
    }
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
  return dest;
}

/** LTX latents need /32 dims — same pixel-budget scaling, coarser snap. */
export { ltxClipDims } from "./clip-dims";
