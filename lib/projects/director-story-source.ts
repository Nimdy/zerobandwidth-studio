import type { Project } from "./types";
import { planningSha } from "./planning/staleness";

/** The source an artist saw, checked again inside the existing project write lock. */
export function directorStorySourceSha(project: Pick<Project, "id" | "name" | "brief" | "treatment" | "targetDurationSeconds" | "castPolicy">): string {
  return planningSha({ version: 1, projectId: project.id, name: project.name, brief: project.brief ?? "", treatment: project.treatment ?? "",
    targetSeconds: project.targetDurationSeconds ?? null, castPolicy: project.castPolicy ?? null });
}
