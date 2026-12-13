import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { randomUUID } from "node:crypto";

/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const SOURCE_DIR = path.join(DATA_DIR, "scene-builder");
const DIAGNOSTIC_DIR = path.join(DATA_DIR, "scene-builder-diagnostics");
const ID = /^[a-zA-Z0-9-]{1,80}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export interface SceneBuilderAnalysisDiagnosticV1 {
  version: 1;
  batchId: string;
  projectId: string;
  scope: { kind: "project" } | { kind: "scene"; sceneNumber: number };
  status: "running" | "completed" | "failed" | "stopped";
  currentPhase: string;
  sources: Array<{
    sourceIndex: number;
    artifactId: string;
    originalName: string;
    declaredRole: string;
  }>;
  phases: Array<{
    name: "source-art" | "timing" | "style-synthesis" | "commit";
    sourceIndex?: number;
    status: "running" | "completed" | "failed" | "stopped";
    startedAt: string;
    completedAt?: string;
    responseSha256?: string;
    raw?: string;
    error?: string;
  }>;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export function sceneBuilderSourcePath(projectId: string, artifactId: string, extension: string): string {
  if (!ID.test(projectId) || !SHA256.test(artifactId) || !/^(png|jpg|webp)$/.test(extension)) {
    throw new Error("Invalid planning-board artifact locator.");
  }
  return path.join(SOURCE_DIR, projectId, `${artifactId}.${extension}`);
}

export async function saveSceneBuilderSource(
  projectId: string,
  artifactId: string,
  extension: "png" | "jpg" | "webp",
  bytes: Buffer,
): Promise<void> {
  const destination = sceneBuilderSourcePath(projectId, artifactId, extension);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    const existing = await fs.readFile(destination);
    if (existing.equals(bytes)) return;
    throw new Error("Planning-board hash collision detected; existing bytes were preserved.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.tmp`);
  let committed = false;
  try {
    await fs.writeFile(temporary, bytes, { flag: "wx" });
    await fs.rename(temporary, destination);
    committed = true;
  } finally {
    if (!committed) await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function readSceneBuilderSource(
  projectId: string,
  artifactId: string,
  extension: "png" | "jpg" | "webp",
): Promise<Buffer> {
  return fs.readFile(sceneBuilderSourcePath(projectId, artifactId, extension));
}

/** Persist bounded CPU-analysis diagnostics outside project authority/state. */
export async function saveSceneBuilderAnalysisDiagnostic(
  diagnostic: SceneBuilderAnalysisDiagnosticV1,
): Promise<void> {
  if (!ID.test(diagnostic.projectId) || !ID.test(diagnostic.batchId)) {
    throw new Error("Invalid Scene Builder analysis batch locator.");
  }
  const destination = path.join(DIAGNOSTIC_DIR, diagnostic.projectId, `${diagnostic.batchId}.json`);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.tmp`);
  let committed = false;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(diagnostic, null, 2)}\n`, { flag: "wx" });
    await fs.rename(temporary, destination);
    committed = true;
  } finally {
    if (!committed) await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

/** Read one exact analysis ledger. Callers decide which fields are safe to project. */
export async function readSceneBuilderAnalysisDiagnostic(
  projectId: string,
  batchId: string,
): Promise<SceneBuilderAnalysisDiagnosticV1 | null> {
  if (!ID.test(projectId) || !ID.test(batchId)) return null;
  try {
    const raw = await fs.readFile(
      path.join(DIAGNOSTIC_DIR, projectId, `${batchId}.json`),
      "utf8",
    );
    const parsed = JSON.parse(raw) as SceneBuilderAnalysisDiagnosticV1;
    return parsed?.version === 1
      && parsed.projectId === projectId
      && parsed.batchId === batchId
      && Array.isArray(parsed.sources)
      && Array.isArray(parsed.phases)
      ? parsed
      : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Settle an interrupted route-owned analysis without exposing private model output. */
export async function settleSceneBuilderAnalysisDiagnostic(
  projectId: string,
  batchId: string,
  status: "failed" | "stopped",
  message: string,
): Promise<SceneBuilderAnalysisDiagnosticV1 | null> {
  const diagnostic = await readSceneBuilderAnalysisDiagnostic(projectId, batchId);
  if (!diagnostic || diagnostic.status !== "running") return diagnostic;
  const settledAt = new Date().toISOString();
  const running = diagnostic.phases.findLast((phase) => phase.status === "running");
  if (running) {
    running.status = status;
    running.completedAt = settledAt;
    running.error = message;
  }
  diagnostic.status = status;
  diagnostic.updatedAt = settledAt;
  await saveSceneBuilderAnalysisDiagnostic(diagnostic);
  return diagnostic;
}
