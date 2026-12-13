"use client";

import { useEffect, useRef, useState } from "react";
import type { Project } from "@/lib/projects/types";
import type { GuidedSetupProposal } from "@/components/guided/guided-conversation";

type SetupFields = Pick<GuidedSetupProposal, "name" | "brief" | "castPolicy" | "targetSeconds">;
type SetupScope = { projectId: string; setup: SetupFields };
type SessionDraft = SetupScope & { reply: string; proposal: GuidedSetupProposal | null; recovered: boolean };
const storageKey = (projectId: string) => `zb-guided-setup:${projectId}`;

function setupFields(project: Project): SetupFields {
  return { name: project.name, brief: project.brief ?? "", castPolicy: project.castPolicy ?? "single", targetSeconds: project.targetDurationSeconds ?? 0 };
}
function sameSetup(left: SetupFields, right: SetupFields) {
  return left.name === right.name && left.brief === right.brief
    && left.castPolicy === right.castPolicy && left.targetSeconds === right.targetSeconds;
}
function sameScope(left: SetupScope, right: SetupScope) {
  return left.projectId === right.projectId && sameSetup(left.setup, right.setup);
}
function validSetup(value: unknown): value is SetupFields {
  if (!value || typeof value !== "object") return false;
  const fields = value as Partial<SetupFields>;
  return typeof fields.name === "string" && typeof fields.brief === "string"
    && (fields.castPolicy === "none" || fields.castPolicy === "single" || fields.castPolicy === "ensemble")
    && typeof fields.targetSeconds === "number" && Number.isFinite(fields.targetSeconds) && fields.targetSeconds >= 0;
}
function validProposal(value: unknown): value is GuidedSetupProposal {
  return validSetup(value) && "reading" in value && typeof value.reading === "string"
    && "question" in value && typeof value.question === "string";
}
export function guidedSetupProposalPatch(proposal: GuidedSetupProposal, savedName: string) {
  return {
    ...(proposal.name.trim() && proposal.name.trim() !== savedName ? { name: proposal.name.trim() } : {}),
    ...(proposal.brief.trim() ? { brief: proposal.brief.trim() } : {}),
    castPolicy: proposal.castPolicy,
    ...(proposal.targetSeconds > 0 ? { targetDurationSeconds: Math.round(proposal.targetSeconds) } : {}),
  };
}
function alreadySaved(proposal: GuidedSetupProposal, setup: SetupFields) {
  const patch = guidedSetupProposalPatch(proposal, setup.name);
  return sameSetup({
    name: patch.name ?? setup.name,
    brief: patch.brief ?? setup.brief,
    castPolicy: patch.castPolicy,
    targetSeconds: patch.targetDurationSeconds ?? setup.targetSeconds,
  }, setup);
}

function readDraft(scope: SetupScope): SessionDraft {
  const empty: SessionDraft = { ...scope, reply: "", proposal: null, recovered: false };
  try {
    const raw = window.sessionStorage.getItem(storageKey(scope.projectId));
    if (!raw) return empty;
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || value.version !== 1 || value.projectId !== scope.projectId || typeof value.reply !== "string") return empty;
    const proposal = validSetup(value.setup) && sameSetup(value.setup, scope.setup)
      && validProposal(value.proposal) && !alreadySaved(value.proposal, scope.setup) ? value.proposal : null;
    return { ...scope, reply: value.reply, proposal, recovered: proposal !== null };
  } catch { return empty; }
}
function writeDraft(draft: SessionDraft) {
  try {
    if (draft.reply || draft.proposal) {
      window.sessionStorage.setItem(storageKey(draft.projectId), JSON.stringify({
        version: 1, projectId: draft.projectId, setup: draft.setup, reply: draft.reply, proposal: draft.proposal,
      }));
    } else window.sessionStorage.removeItem(storageKey(draft.projectId));
  } catch { /* The ordinary in-memory draft remains usable if storage is unavailable. */ }
}

/** Browser-session drafts only. Restoration never calls a route or recreates a transcript. */
export function useGuidedSetupRecovery(project: Project) {
  const scope = { projectId: project.id, setup: setupFields(project) };
  const context = useRef(scope);
  context.current = scope;
  const [draft, setDraft] = useState<SessionDraft | null>(null);
  const current = useRef<SessionDraft | null>(null);

  function currentDraft() {
    if (!current.current || !sameScope(current.current, context.current)) current.current = readDraft(context.current);
    return current.current;
  }
  function commit(next: SessionDraft) {
    current.current = next;
    setDraft(next);
    // Save in the event that produced the draft, before a reload can beat a later effect.
    writeDraft(next);
  }
  useEffect(() => {
    commit(currentDraft());
  }, [project.id, project.name, project.brief, project.castPolicy, project.targetDurationSeconds]);

  function setReply(reply: string) {
    commit({ ...currentDraft(), reply });
  }
  function offerProposal(proposal: GuidedSetupProposal, requested: SetupScope) {
    if (!sameScope(requested, context.current)) return false;
    commit({ ...currentDraft(), proposal, recovered: false });
    return true;
  }
  function clearProposal(proposal: GuidedSetupProposal) {
    const latest = currentDraft();
    if (latest.proposal === proposal) commit({ ...latest, proposal: null, recovered: false });
  }

  const visible = draft && sameScope(draft, scope) ? draft : null;
  return {
    reply: draft?.projectId === project.id ? draft.reply : "",
    setReply,
    pending: visible?.proposal ? { proposal: visible.proposal, recovered: visible.recovered } : null,
    capture: () => context.current,
    offerProposal,
    isCurrentProposal: (proposal: GuidedSetupProposal) => currentDraft().proposal === proposal,
    clearProposal,
  };
}
