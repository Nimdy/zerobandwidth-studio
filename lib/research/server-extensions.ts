import "server-only";
import type { ResearchGpuJobRunner, ResearchHttpRoute } from "@/lib/lab/lab-research-runs";

/**
 * THE SERVER RESEARCH SEAM, PUBLIC FORM. A public candidate publishes this file at lib/research/server-extensions.ts
 * (docs/public-release-tree-policy.json `publicReplacements`), never at this docs/public/ path: private research runs no
 * job and serves no route in a public installation. Same names as the private seam, always empty. It is type-checked
 * here, in place, by the repository's own tsc.
 */
export const RESEARCH_GPU_JOB_RUNNERS: readonly ResearchGpuJobRunner[] = Object.freeze([]);

export const RESEARCH_HTTP_ROUTES: readonly ResearchHttpRoute[] = Object.freeze([]);
