import "server-only";

import { refutedCameraPairing } from "@/lib/projects/camera-move-evidence";
import {
  compileLtxI2vGuideV1,
  parseAcceptPromptCandidateInput,
  parseIssueLtxI2vPromptCandidateInput,
  projectPromptAuthorship,
  type AcceptPromptCandidateInput,
  type AcceptPromptCandidateResult,
  type IssueLtxI2vPromptCandidateInput,
  type IssueLtxI2vPromptCandidateResult,
  type LtxI2vPromptCandidate,
  type PromptAuthorshipProvenance,
} from "@/lib/projects/prompt-authorship";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  commitLtxI2vPromptCandidateIssue,
  commitPromptCandidateAcceptance,
  getProject,
  readStoredLtxI2vPromptCandidate,
} from "@/lib/projects/store";
import { badRef } from "@/lib/projects/validate";
import { resolvedLtxMotionPrompt } from "./ltx-reference-snapshot";
import type { Project, ComfyRef } from "./types";

/** Internal binding for a completed specialist job; never accepted from an HTTP body. */
export interface PromptCandidateIssueIdentity {
  readonly id: string;
  readonly issuedAt: string;
  readonly expected?: {readonly shotRevision:string;readonly sourcePrompt:string;readonly keyframe:ComfyRef;readonly keyframeSha256:string};
  readonly currentSource?: (project:Project)=>boolean;
}

export async function getLtxI2vPromptCandidate(
  candidateId: string,
): Promise<LtxI2vPromptCandidate | null> {
  const result = await readStoredLtxI2vPromptCandidate(candidateId);
  return result.outcome === "found" ? result.candidate : null;
}

/** Exact is the migration default; a broken Guided cross-link is unknown. */
export async function getShotPromptAuthorship(
  projectId: string,
  shotId: string,
): Promise<PromptAuthorshipProvenance | null> {
  const project = await getProject(projectId);
  const shot = project?.shots.find((value) => value.id === shotId) ?? null;
  if (!shot) return null;
  if (!shot.promptAuthorship) return projectPromptAuthorship(shot, null);
  const stored = await readStoredLtxI2vPromptCandidate(shot.promptAuthorship.candidateId);
  if (stored.outcome !== "found") return null;
  if (stored.candidate.projectId !== projectId || stored.candidate.shotId !== shotId) return null;
  return projectPromptAuthorship(shot, stored.candidate);
}

/** Issue a preview only; this command has no authority to change `shot.prompt`. */
export async function issueLtxI2vPromptCandidate(
  projectId: string,
  shotId: string,
  input: IssueLtxI2vPromptCandidateInput | unknown,
  identity?: PromptCandidateIssueIdentity,
): Promise<IssueLtxI2vPromptCandidateResult> {
  const parsed = parseIssueLtxI2vPromptCandidateInput(input);
  const compilation = compileLtxI2vGuideV1(parsed?.fields);
  if (!compilation.ok) {
    return {
      outcome: "invalid",
      candidate: null,
      reason: compilation.issues.map((issue) => issue.message).join(" "),
    };
  }
  const project = await getProject(projectId);
  const shot = project?.shots.find((value) => value.id === shotId) ?? null;
  if (!project || !shot) {
    return {
      outcome: "missing",
      candidate: null,
      reason: "The Prompt Candidate project or Shot does not exist.",
    };
  }
  if (
    !shot.keyframe
    || badRef(shot.keyframe)
    || (shot.keyframe.type !== "input" && shot.keyframe.type !== "output")
  ) {
    return {
      outcome: "invalid",
      candidate: null,
      reason: "Guided LTX I2V authorship requires a valid selected keyframe.",
    };
  }

  /*
   * A PAIRING THIS RIG WATCHED FAIL, ON A SUBJECT IT WAS MEASURED ON.
   *
   * Measured 2026-09-17: a push-in at wide grew a face inside a chest, and a
   * sideways track at mid-thigh grew legs on a being that has none. Both moves
   * are fine -- both were re-shot at chest framing and approved. The framing was
   * the variable.
   *
   * This runs HERE rather than in the compiler because the compiler sees only
   * prompt text, and the verdict depends on WHO is in the shot. Both failures
   * are the model inventing anatomy for a region the still never pinned down,
   * and how much is unbound depends entirely on the character: a wisp has no
   * legs and a human does, so refusing a track alongside a walking person on
   * wisp evidence would block an ordinary shot. Only this layer knows the cast.
   */
  const castNames = (shot.castMemberIds ?? [])
    .map((id) => project.castDescriptors?.[id]?.name)
    .filter((name): name is string => typeof name === "string" && name.length > 0);
  const refuted = refutedCameraPairing(
    compilation.fields.initialFraming.mode === "text" ? compilation.fields.initialFraming.text : null,
    compilation.fields.camera.mode === "text" ? compilation.fields.camera.text : null,
    castNames,
  );
  if (refuted) {
    return { outcome: "invalid", candidate: null, reason: refuted.note };
  }

  try {
    const expected=identity?.expected;
    if(expected&&(shot.updatedAt!==expected.shotRevision||resolvedLtxMotionPrompt(shot)!==expected.sourcePrompt
      ||shot.keyframe.filename!==expected.keyframe.filename||shot.keyframe.subfolder!==expected.keyframe.subfolder||shot.keyframe.type!==expected.keyframe.type)){
      return {outcome:"stale",candidate:null,reason:"The exact motion draft Shot or selected image changed before preview issuance."};
    }
    const keyframeIdentity = await identifyLocalArtifact(shot.keyframe);
    if(expected&&keyframeIdentity.sha256!==expected.keyframeSha256)return {outcome:"stale",candidate:null,reason:"The selected opening image bytes changed before preview issuance."};
    const candidate = createLtxI2vPromptCandidate({
      ...(identity ? {id:identity.id,issuedAt:identity.issuedAt} : {}),
      projectId: project.id,
      shotId: shot.id,
      shotRevision: shot.updatedAt,
      // The field the LANE submits, not always `prompt`. On a separated-stage
      // shot the clip is rendered from `motionPrompt`, so issuing a Candidate
      // against `prompt` guided the producer on text the render never sees.
      sourcePrompt: resolvedLtxMotionPrompt(shot),
      sourceFields: compilation.fields,
      keyframe: shot.keyframe,
      keyframeIdentity,
    });
    return commitLtxI2vPromptCandidateIssue(candidate,identity?.currentSource);
  } catch (error) {
    return {
      outcome: "invalid",
      candidate: null,
      reason: error instanceof Error
        ? error.message
        : "Prompt Candidate evidence could not be identified.",
    };
  }
}

/**
 * Adopt only the exact server preview named by the producer's proof. The body
 * never carries replacement prompt text, so it cannot smuggle a different
 * candidate through the acceptance command.
 */
export async function acceptPromptCandidate(
  projectId: string,
  shotId: string,
  input: AcceptPromptCandidateInput | unknown,
): Promise<AcceptPromptCandidateResult> {
  const proof = parseAcceptPromptCandidateInput(input);
  if (!proof) {
    return {
      outcome: "invalid",
      shot: null,
      provenance: null,
      reason: "Prompt Candidate acceptance proof is malformed.",
    };
  }
  const stored = await readStoredLtxI2vPromptCandidate(proof.candidateId);
  if (stored.outcome === "invalid") {
    return {
      outcome: "invalid",
      shot: null,
      provenance: null,
      reason: "Stored Prompt Candidate evidence is malformed.",
    };
  }
  if (stored.outcome === "missing") {
    return {
      outcome: "missing",
      shot: null,
      provenance: null,
      reason: "The Prompt Candidate does not exist.",
    };
  }
  const candidate = stored.candidate;
  if (candidate.projectId !== projectId || candidate.shotId !== shotId) {
    return {
      outcome: "invalid",
      shot: null,
      provenance: null,
      reason: "The Prompt Candidate does not belong to this project and Shot.",
    };
  }
  const project = await getProject(projectId);
  const shot = project?.shots.find((value) => value.id === shotId) ?? null;
  if (!project || !shot) {
    return {
      outcome: "missing",
      shot,
      provenance: null,
      reason: "The Prompt Candidate project or Shot no longer exists.",
    };
  }
  if (
    !shot.keyframe
    || badRef(shot.keyframe)
    || (shot.keyframe.type !== "input" && shot.keyframe.type !== "output")
  ) {
    return {
      outcome: "stale",
      shot,
      provenance: null,
      reason: "The previewed keyframe is no longer selected.",
    };
  }
  try {
    const observedKeyframeIdentity = await identifyLocalArtifact(shot.keyframe);
    return commitPromptCandidateAcceptance({
      candidate,
      proof,
      observedKeyframe: shot.keyframe,
      observedKeyframeIdentity,
    });
  } catch (error) {
    return {
      outcome: "stale",
      shot,
      provenance: null,
      reason: error instanceof Error
        ? error.message
        : "The previewed keyframe could not be re-identified.",
    };
  }
}
