import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Project } from "@/lib/projects/types";

/*
 * ONE READING, ONE COPY OF EACH PLANNING INPUT (Director defect 6, 2026-11-27). The Director's transcript poll read
 * the planning table and then every Film stage key, all at once, and each of those re-read the 4.7 MB project file
 * and recomputed every planning input sha (the cast and style libraries, every place listing on the ledger) for
 * itself: on take 7, 14 project reads, 40 cast-library reads and 80 style-library reads per poll.
 *
 * Inside `withPlanningReadScope` the first read of the project and of its current input shas is shared by every
 * later read in the same scope. Outside a scope nothing is shared, so a write path, which must see its own write,
 * reads afresh exactly as before. A scope is a read: nothing that writes runs inside one. The input shas are keyed
 * by the project OBJECT, so a changed copy of a project (a hypothetical, a write's next state) is never answered
 * with the shas of another.
 */
interface PlanningReadScope {
  readonly projects: Map<string, Promise<Project | null>>;
  readonly inputShas: WeakMap<Project, Promise<Map<string, string>>>;
}
const scope = new AsyncLocalStorage<PlanningReadScope>();

/** Run one read with its planning inputs read once. Writes never run inside one. */
export function withPlanningReadScope<T>(read: () => Promise<T>): Promise<T> {
  return scope.run({ projects: new Map(), inputShas: new WeakMap() }, read);
}

/** The project as first read in this scope, or a fresh read outside one. A failed read is not kept. */
export function planningScopeProject(projectId: string, read: () => Promise<Project | null>): Promise<Project | null> {
  const held = scope.getStore();
  if (!held) return read();
  let reading = held.projects.get(projectId);
  if (!reading) {
    reading = read();
    held.projects.set(projectId, reading);
    reading.catch(() => { if (held.projects.get(projectId) === reading) held.projects.delete(projectId); });
  }
  return reading;
}

/** This project object's current input shas, computed once in this scope; every caller gets its own copy of the map. */
export async function planningScopeInputShas(project: Project, compute: () => Promise<Map<string, string>>): Promise<Map<string, string>> {
  const held = scope.getStore();
  if (!held) return compute();
  let reading = held.inputShas.get(project);
  if (!reading) {
    reading = compute();
    held.inputShas.set(project, reading);
    reading.catch(() => { if (held.inputShas.get(project) === reading) held.inputShas.delete(project); });
  }
  return new Map(await reading);
}
