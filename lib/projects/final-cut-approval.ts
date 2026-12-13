import { sameComfyRef } from "./character-source";
import { badRef } from "./validate";
import type { Project } from "./types";

/** Request precondition only. It is never copied into the Project record. */
export type FinalCutApprovalIdentity = Pick<NonNullable<Project["finalCut"]>, "ref" | "createdAt">;

export function isFinalCutApprovalIdentity(value: unknown): value is FinalCutApprovalIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const cut = value as Record<string, unknown>;
  if (Object.keys(cut).sort().join(",") !== "createdAt,ref") return false;
  if (typeof cut.createdAt !== "string" || !cut.createdAt.trim()) return false;
  if (!cut.ref || typeof cut.ref !== "object" || Array.isArray(cut.ref)) return false;
  const ref = cut.ref as Record<string, unknown>;
  return Object.keys(ref).sort().join(",") === "filename,subfolder,type"
    && typeof ref.subfolder === "string"
    && (ref.type === "input" || ref.type === "output" || ref.type === "temp")
    && !badRef(ref);
}

export function matchesFinalCutApprovalIdentity(
  cut: Project["finalCut"],
  expected: FinalCutApprovalIdentity,
): boolean {
  return !!cut && sameComfyRef(cut.ref, expected.ref) && cut.createdAt === expected.createdAt;
}

export class FinalCutApprovalChangedError extends Error {
  constructor() {
    super("The displayed master changed. Review the current master before changing its approval.");
    this.name = "FinalCutApprovalChangedError";
  }
}
