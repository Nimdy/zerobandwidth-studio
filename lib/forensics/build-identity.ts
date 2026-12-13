import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { readBuildIdentityFiles, resolveDistPath } from "@/lib/system/build-identity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { forensicByteHash, forensicHash, type ForensicJsonObject } from "./canonical";

const exec = promisify(execFile);

/** Server facts, never intake fields supplied by an analyst. Reads do not initialize stores. */
export async function captureForensicAcquisitionContext(): Promise<{
  buildSha: string;
  buildIdentity: ForensicJsonObject;
  hostQualification: ForensicJsonObject;
}> {
  const root = process.cwd();
  const dist = process.env.ZB_NEXT_DIST_DIR ?? ".next";
  // This environment setting is owned by the launcher, not the HTTP request. Outside the tree, this throws.
  const distPath = resolveDistPath(root, dist);
  let commit: string | null = null;
  let worktreeDiffSha256: string | null = null;
  try {
    const result = await exec("git", ["rev-parse", "HEAD"], { cwd: root, timeout: 5000, maxBuffer: 4096 });
    if (/^[a-f0-9]{40,64}$/.test(result.stdout.trim())) commit = result.stdout.trim();
    const diff = await exec("git", ["diff", "--binary", "HEAD", "--"], { cwd: root, timeout: 5000, maxBuffer: 16 * 1024 * 1024 });
    worktreeDiffSha256 = forensicByteHash(diff.stdout);
  } catch { /* The Spark deploy is deliberately a non-git tree. */ }
  // The served build and its slot's revision line, read as GET /api/health reads them (lib/system/build-identity.ts).
  const [{ buildId, servedRevision }, packageLock, routeManifest] = await Promise.all([
    readBuildIdentityFiles(root, dist),
    fs.readFile(path.join(root, "package-lock.json")).catch(() => null),
    fs.readFile(path.join(distPath, "server", "app-paths-manifest.json")).catch(() => null),
  ]);
  const buildIdentity: ForensicJsonObject = {
    schema: "forensic-application-build/v1", commit, worktreeDiffSha256,
    servedRevision, buildId, runtime: process.version,
    packageLockSha256: packageLock ? forensicByteHash(packageLock) : null,
    routeManifestSha256: routeManifest ? forensicByteHash(routeManifest) : null,
    qualification: buildId ? "recorded-production-build" : "development-source-snapshot",
    limitation: "Build metadata identifies this application context; it is not an external code signature.",
  };
  const policy = currentRuntimePolicy();
  return {
    buildSha: forensicHash(buildIdentity), buildIdentity,
    hostQualification: {
      schema: "forensic-host-context/v1", profileId: policy.id,
      platform: process.platform, architecture: process.arch, kernel: os.release(),
      generationQualified: policy.generationQualified,
      forensicAnalyzerQualification: "recorded-per-experiment",
    },
  };
}
