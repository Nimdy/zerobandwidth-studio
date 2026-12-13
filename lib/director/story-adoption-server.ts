import "server-only";
import type { Project } from "@/lib/projects/types";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import { FILM_CAST_POLICY_REF, filmCastPolicySource, filmCastPolicySourceSha256 } from "@/lib/projects/planning/film-visual";
import { readExistingDirectorLedger } from "./read-store";
import { DIRECTOR_EVIDENCE_MARKER } from "./authority";
import type { DirectorConversationMessage } from "./conversation-types";
import type { DirectorStoryLapseCause } from "./story-development-types";

/*
 * WHAT AN ADOPTED STORY IS (Director evaluation, 2026-11-23, F3). The adoption marker records the project's whole story
 * source at adoption (`directorStorySourceSha`: name, brief, treatment, length and cast policy), and every reader used to
 * require it to equal the source now. So the Brief step's Length > Save, a rename or the two-per-shot button un-adopted
 * a story whose words had not changed, and the Film waited at Look on "source.film-adopted-designs is not accepted yet"
 * with no way on. An adopted story is what the artist approved and what the adoption wrote: the pinned draft (its
 * message id and content hash, checked against its one ledger row) and the words, the treatment being that draft's
 * outline with an empty brief. Name, length and cast policy are settings with planning leaves of their own
 * (`source.film-clock:`, `source.film-cast-policy:`); changing one re-plans what reads it and never un-adopts the story.
 * No stored value changes: `marker.sourceSha` still records the source at adoption, and pending drafts keep their
 * whole-source fence (`DirectorStoryReading.stale`).
 *
 * This module imports no planning route, so the planning sources can read it without a cycle.
 */

const SHA = /^[a-f0-9]{64}$/;
type Marker = NonNullable<Project["directorStoryAdoption"]>;
type AdoptionProject = Pick<Project, "id" | "treatment" | "brief" | "directorStoryAdoption">;

/** The adopted draft's own ledger row, by primary key: one row, however long the conversation has grown since. */
export function pinnedDirectorStoryMessage(project: Pick<Project, "id" | "directorStoryAdoption">): DirectorConversationMessage | null {
  const marker = project.directorStoryAdoption;
  if (!marker || typeof marker.proposalMessageId !== "string" || !marker.proposalMessageId) return null;
  const row = readExistingDirectorLedger(db => db.prepare(`SELECT action_json FROM director_ledger
    WHERE id = ? AND project_id = ? AND kind = 'project-chat-director' AND evidence_json LIKE ?`)
    .get(marker.proposalMessageId, project.id, `%${DIRECTOR_EVIDENCE_MARKER}%`) as { action_json: string | null } | undefined);
  try {
    const stored = JSON.parse(row?.action_json ?? "null"), message = stored?.message as DirectorConversationMessage | undefined;
    if (stored?.schema === "project-director-message-v1" && message?.id === marker.proposalMessageId
      && message.role === "assistant" && typeof message.ts === "string" && typeof message.text === "string"
      && message.conversation?.story?.binding?.projectId === project.id) return message;
  } catch { /* a malformed historical row cannot recover an adopted proposal */ }
  return null;
}

/**
 * Whether the recorded adoption is current, from the marker and its pinned draft (`pinnedDirectorStoryMessage`, or the
 * same message from a conversation window already read). Null without a marker. The record is checked first, then the
 * story text, then the brief, so the cause named is the first thing to put right.
 */
export function directorStoryAdoptionState(project: AdoptionProject, pinned: DirectorConversationMessage | null):
  { readonly contentSha: string } | { readonly lapsed: DirectorStoryLapseCause } | null {
  const marker: Marker | undefined = project.directorStoryAdoption;
  if (!marker) return null;
  if (marker.version !== 1 || typeof marker.proposalMessageId !== "string" || !marker.proposalMessageId
    || typeof marker.contentSha !== "string" || !SHA.test(marker.contentSha)) return { lapsed: "record" };
  const story = pinned?.id === marker.proposalMessageId && pinned.role === "assistant" ? pinned.conversation?.story : undefined;
  const binding = story?.binding;
  if (!story || !binding || binding.projectId !== project.id || binding.messageId !== marker.proposalMessageId || binding.contentSha !== marker.contentSha) return { lapsed: "record" };
  let contentSha: string | null = null;
  try { contentSha = planningSha(planningJsonValue(story.content)); } catch { contentSha = null; }
  if (contentSha !== marker.contentSha) return { lapsed: "record" };
  if (typeof story.content.outline !== "string" || story.content.outline !== project.treatment) return { lapsed: "story-text" };
  if (project.brief?.trim()) return { lapsed: "brief" };
  return { contentSha: marker.contentSha };
}

/**
 * An asset phase's binding, current (story-identity U2, 2026-11-23). Today's exact match comes first, so a binding made
 * with the current source reads exactly as before. Otherwise the binding is current while the project still holds the
 * very adoption it was prepared from (`directorStoryAdoptionState`) and the look it binds recorded the cast policy the
 * project has now: a name or length change passes, and changed story words, another adoption or a different cast policy
 * refuse. A look that recorded no cast policy keeps the exact-match rule. Nothing stored changes, and no phase id moves.
 */
export function directorAssetBindingCurrent(project: Project,
  binding: { readonly projectId: string; readonly storyMessageId: string; readonly storyContentSha: string; readonly sourceSha: string },
  look: { readonly inputs: Readonly<Record<string, string | null>> } | null | undefined): boolean {
  if (binding.projectId !== project.id) return false;
  if (directorStorySourceSha(project) === binding.sourceSha) return true;
  const marker = project.directorStoryAdoption;
  if (!marker || marker.proposalMessageId !== binding.storyMessageId) return false;
  const state = directorStoryAdoptionState(project, pinnedDirectorStoryMessage(project));
  if (!state || !("contentSha" in state) || state.contentSha !== binding.storyContentSha) return false;
  const recorded = look?.inputs?.[FILM_CAST_POLICY_REF], policy = filmCastPolicySource(project);
  return typeof recorded === "string" && !!policy && filmCastPolicySourceSha256(policy) === recorded;
}
