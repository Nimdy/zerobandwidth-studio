import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import type { JobRecord, StrictJobWriteFence } from "@/lib/projects/gpu-job-store";
import { RESEARCH_TAKE_PACKAGE_IDS } from "@/lib/research/lab-extensions";

/**
 * THE LAB'S RESEARCH MODE, MODEL-INDEPENDENT (issue #18, owner 2026-12-11).
 *
 * Research view generators (machine-generated views for missing-view reconstruction research) are switched-on private
 * research contributed through lib/research/lab-extensions.ts; a fresh install and a public candidate contribute none,
 * so the research mode then has no engine and no door. This module names no generator: it is the mode's id, the
 * research package-id mark, the door's shape, and the one test every surface uses to keep a research take inside the
 * Lab (a shot, a tool source, a saved frame, a training set all refuse it), whether or not its generator is still
 * installed.
 *
 * Client-safe: plain data and pure functions.
 */

export const RESEARCH_LAB_MODE = "research" as const;

/** Every research view-generator package id carries this mark, so an old take stays recognisable after its generator is gone. */
export const RESEARCH_PACKAGE_INFIX = "-research-v" as const;

/**
 * A research take: its mode, its package's research mark, or a package the research seam names as research
 * (`RESEARCH_TAKE_PACKAGE_IDS`, switched on or not; empty in a public tree). The seam's list is what catches a research
 * capture that runs in an ordinary mode without the mark, so its card is never offered as a picture (UI review,
 * 2026-12-12). A research take is read in the Lab; nothing renders from it there and it never leaves the Lab.
 */
export function isResearchLabRun(run: { readonly mode?: string | null; readonly packageId?: string | null } | null | undefined): boolean {
  if (!run) return false;
  if (run.mode === RESEARCH_LAB_MODE) return true;
  if (typeof run.packageId !== "string") return false;
  return run.packageId.includes(RESEARCH_PACKAGE_INFIX) || RESEARCH_TAKE_PACKAGE_IDS.includes(run.packageId);
}

export function researchRunRefusal(use: string): string {
  return `That Lab Run is a research view-generation take: machine-generated research material, never ${use}. It stays in the research record.`;
}

/** What a research Run's door sees: the bound words, the knobs, the input files, the host and the package's model manifest. */
export interface ResearchLabAdmission {
  readonly packageId: string;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly slotValues: Readonly<Record<string, unknown>>;
  readonly files: readonly { readonly path: string }[];
  readonly hardwareProfileId: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly probeVideo: (path: string) => Promise<{ readonly frames: number; readonly width: number; readonly height: number; readonly fps: number }>;
}

/** One research generator's own door: the packages it answers for and why a Run of one may not start (null admits). */
export interface ResearchLabDoor {
  readonly generatorId: string;
  readonly packageIds: readonly string[];
  readonly refusal: (input: ResearchLabAdmission) => Promise<string | null>;
}

/** The research mode's door: the package's own generator decides; a package no generator answers for is refused. */
export async function researchLabAdmissionRefusal(input: ResearchLabAdmission, doors: readonly ResearchLabDoor[]): Promise<string | null> {
  const door = doors.find((candidate) => candidate.packageIds.includes(input.packageId));
  if (!door) return `No research view generator answers for the package ${input.packageId}.`;
  return door.refusal(input);
}

/**
 * A research GPU job the existing durable worker runs for a switched-on research contributor (lib/research/server-extensions.ts
 * `RESEARCH_GPU_JOB_RUNNERS`; none in a public tree). The worker hands it the job and its own fence: the runner takes the
 * same heavy-work lock and residency guardian every GPU job takes. It is never a second scheduler or claim loop.
 */
export interface ResearchGpuJobRunner {
  readonly resourceType: string;
  readonly run: (job: JobRecord, context: StrictJobWriteFence & { readonly leaseMs: number; readonly heartbeatMs?: number }) => Promise<void>;
}

/** One research HTTP route under /api/lab/research/, contributed through the research seam (none in a public tree). A
 * segment written `:name` matches one path segment and is handed to the route by that name. */
export interface ResearchHttpRoute {
  readonly method: "GET" | "POST";
  readonly path: readonly string[];
  readonly handle: (request: Request, params: Readonly<Record<string, string>>) => Promise<Response>;
}

/** The route a method and path select, with its named segments, or null (pure). */
export function matchResearchHttpRoute(routes: readonly ResearchHttpRoute[], method: string, segments: readonly string[]):
  { readonly route: ResearchHttpRoute; readonly params: Readonly<Record<string, string>> } | null {
  for (const route of routes) {
    if (route.method !== method || route.path.length !== segments.length) continue;
    const params: Record<string, string> = {};
    if (route.path.every((part, index) => part.startsWith(":") ? (params[part.slice(1)] = segments[index], true) : part === segments[index])) {
      return { route, params: Object.freeze(params) };
    }
  }
  return null;
}
