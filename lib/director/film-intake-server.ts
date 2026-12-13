import "server-only";
import { readDirectorMessages } from "@/lib/projects/director";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { applyProjectEdit } from "@/lib/projects/project-edit-server";
import { getProjectReadOnly, ProjectEditSourceChangedError } from "@/lib/projects/store";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { validateProjectPatch } from "@/lib/projects/validate";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import type { Project } from "@/lib/projects/types";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";

export interface DirectorFilmIntakeCommand {
  readonly kind: "configure-film-intake";
  readonly sourceSha: string;
  readonly projectUpdatedAt: string;
  readonly castsLibrary: boolean;
  readonly targetSeconds: number;
  readonly castPolicy: "ensemble";
  readonly directorCastsLibrary: false;
}

/** Only explicit runtime/cast changes are settings; descriptive story prose is not an operation. */
function requestedSettings(text: string): { targetSeconds: number } | null {
  const wording = directorConversationEntry(text).text;
  const first = wording.split(/[.!?\n]/, 1)[0];
  const runtime = /^(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?make\s+(?:this|this\s+project|the\s+project)\s+(?:a\s+)?(\d{1,4})[- ]seconds?\s+film\b/i.exec(first)
    ?? /^(?:please\s+)?set\s+(?:the\s+)?(?:project|film)\s+(?:length|duration)\s+to\s+(\d{1,4})\s+seconds\b/i.exec(first);
  if (!runtime || !/\bexactly\s+(?:two|2)\s+(?:(?:genuinely|entirely)\s+)?new\s+characters\b/i.test(first)) return null;
  if (/\b(?:do not|don['’]t|never|not yet)\b/i.test(first)) return null;
  const targetSeconds = Number(runtime[1]);
  const invalid = validateProjectPatch({ targetDurationSeconds: targetSeconds, castPolicy: "ensemble", directorCastsLibrary: false });
  if (invalid) throw new PlanningError(invalid, 400);
  return { targetSeconds };
}

export function typedDirectorFilmIntakeCommand(text: string, project: Project): DirectorFilmIntakeCommand | null {
  const settings = requestedSettings(text);
  return settings ? { kind: "configure-film-intake", sourceSha: directorStorySourceSha(project), projectUpdatedAt: project.updatedAt,
    castsLibrary: project.directorCastsLibrary !== false, targetSeconds: settings.targetSeconds, castPolicy: "ensemble", directorCastsLibrary: false } : null;
}

export function parseDirectorFilmIntakeCommand(value: unknown): DirectorFilmIntakeCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.kind !== "configure-film-intake") return null;
  const keys = ["kind", "sourceSha", "projectUpdatedAt", "castsLibrary", "targetSeconds", "castPolicy", "directorCastsLibrary"];
  if (Object.keys(raw).length !== keys.length || Object.keys(raw).some(key => !keys.includes(key))
    || typeof raw.sourceSha !== "string" || !/^[a-f0-9]{64}$/.test(raw.sourceSha)
    || typeof raw.projectUpdatedAt !== "string" || !raw.projectUpdatedAt || raw.projectUpdatedAt.length > 100
    || typeof raw.castsLibrary !== "boolean" || !Number.isSafeInteger(raw.targetSeconds)
    || raw.castPolicy !== "ensemble" || raw.directorCastsLibrary !== false) throw new PlanningError("The exact current film intake settings are required.", 400);
  const invalid = validateProjectPatch({ targetDurationSeconds: raw.targetSeconds as number, castPolicy: "ensemble", directorCastsLibrary: false });
  if (invalid) throw new PlanningError(invalid, 400);
  return raw as unknown as DirectorFilmIntakeCommand;
}

export function isDirectorFilmIntakeCommand(command: { readonly kind: string }): command is DirectorFilmIntakeCommand {
  return command.kind === "configure-film-intake";
}

/** An ordinary recorded user request uses the same guarded PATCH owner as manual settings. */
export async function executeDirectorFilmIntakeCommand(input: {
  readonly projectId: string;
  readonly requestId: string;
  readonly userMessageId: string;
  readonly command: DirectorFilmIntakeCommand;
}) {
  const command = parseDirectorFilmIntakeCommand(input.command)!;
  const turn = (await readDirectorMessages(input.projectId, 1000)).find(row => row.id === input.userMessageId && row.role === "user");
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic = await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
  const decision = turn && !semantic ? requestedSettings(turn.text) : null;
  if (!input.requestId || !turn || !semantic && (!decision || decision.targetSeconds !== command.targetSeconds)) throw new PlanningError("These intake settings do not match an explicit recorded user request.", 409);
  const project = await getProjectReadOnly(input.projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  if (project.kind !== "visual" || project.song || project.shots.length || project.directorStoryAdoption || project.treatment?.trim()) {
    throw new PlanningError("This intake change is for the current film before story acceptance or production. Existing story and media are preserved.", 409);
  }
  try {
    const saved = await applyProjectEdit(project.id, { targetDurationSeconds: command.targetSeconds, castPolicy: command.castPolicy, directorCastsLibrary: false }, {
      expectedSource: { updatedAt: command.projectUpdatedAt, storySourceSha: command.sourceSha, directorCastsLibrary: command.castsLibrary },
    });
    if (!saved) throw new PlanningError("Project not found.", 404);
    return { project: saved, sourceSha: directorStorySourceSha(saved),
      text: `Saved this same film at ${saved.targetDurationSeconds} seconds for the requested two new characters; existing-library casting is off. Your character and scene requirements remain creative guidance for the story proposal. Next, ask me to propose the original story. No story, character, location, image or clip was generated or accepted.` };
  } catch (error) {
    if (error instanceof ProjectEditSourceChangedError || error instanceof DestructiveMaintenanceBusyError) throw new PlanningError(error.message, 409);
    throw error;
  }
}
