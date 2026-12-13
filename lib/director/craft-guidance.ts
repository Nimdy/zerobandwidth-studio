import type { LtxI2vPromptCandidate } from "@/lib/projects/prompt-authorship";
import type { Project, Shot } from "@/lib/projects/types";
import { CAMERA_MOVE_EVIDENCE } from "@/lib/projects/camera-move-evidence";
import { applyAdvisories, MOTION_PROMPT_RULES, SUBJECT_MOTION_RULES } from "@/lib/projects/prompt-advisories";

/** A read of existing craft evidence. It never changes instructions or grants acceptance. */
export function directorMotionCraftReading(
  project: Project,
  shot: Shot | null | undefined,
  candidate?: Pick<LtxI2vPromptCandidate, "motionPrompt" | "sourceFields">,
) {
  const advisories = applyAdvisories(candidate?.motionPrompt ?? shot?.motionPrompt ?? "", MOTION_PROMPT_RULES);
  if (candidate) {
    for (const field of [candidate.sourceFields.action, candidate.sourceFields.interaction, candidate.sourceFields.performance]) {
      if (field.mode !== "text") continue;
      for (const advisory of applyAdvisories(field.text, SUBJECT_MOTION_RULES)) {
        if (!advisories.some(current => current.code === advisory.code && current.match === advisory.match)) advisories.push(advisory);
      }
    }
  }
  const cast = (shot?.castMemberIds ?? []).flatMap(id => {
    const name = project.castDescriptors?.[id]?.name;
    return name ? [name] : [];
  });
  return {
    advisories,
    openingFraming: "The opening image owns the framing. Its actual framing has not been visually classified by this reading.",
    cameraGuidance: "Camera wording guides direction; it does not guarantee static framing, travel amount or keeping the subject in frame. Review the actual take before accepting it.",
    cameraFramingEvidence: Object.values(CAMERA_MOVE_EVIDENCE)
      .filter(row => row.measuredOnCast.some(name => cast.includes(name)))
      .map(row => ({ move: row.moveKey, measuredOnCast: row.measuredOnCast, provenAt: row.provenAt,
        refutedAt: row.refutedAt, subjectNote: row.subjectNote, provenance: row.provenance })),
  };
}
