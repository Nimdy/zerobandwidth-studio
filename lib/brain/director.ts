import "server-only";
import { brainChat } from "./client";
import { buildProjectPack, directorChatInstructions, directorMessages, type ChatMsg } from "./prompts";
import { readDirectorMessages } from "@/lib/projects/director";
import { directorWithoutOperationalLeads } from "@/lib/director/first-conversation";
import type { Project } from "@/lib/projects/types";

/**
 * Free-form Director Chat answers from the local brain, grounded in the full
 * project state (shots, methods, statuses, song, character, location) plus the
 * recent transcript. Advisory only — mutations stay with the rule engine.
 */
export async function askBrainDirector(project: Project, text: string,
  /** Filled with the exact messages the model was given and its instruction text, for the answer's plain-names guard. */
  read?: { messages?: readonly ChatMsg[]; instructions?: readonly string[] },
  /** A saved turn the transcript leaves out: the header chat's own artist turn when its words are not what the brain is asked (S1 boundary). */
  options: { readonly exclude?: string } = {}): Promise<string> {
  const transcript = directorWithoutOperationalLeads((await readDirectorMessages(project.id)).filter((m) => !options.exclude || m.id !== options.exclude));
  const history: ChatMsg[] = transcript.slice(-8).map((m) => ({
    role: m.role === "user" ? ("user" as const) : ("assistant" as const),
    content: m.text,
  }));
  const messages = directorMessages(buildProjectPack(project), history, text);
  if (read) { read.messages = messages; read.instructions = [directorChatInstructions()]; }
  const raw = await brainChat(
    messages,
    { maxTokens: 500, temperature: 0.6, timeoutMs: 90_000 },
  );
  return raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}
