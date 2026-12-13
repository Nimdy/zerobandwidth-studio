"use client";

import { useEffect, useState } from "react";
import { Field, Select } from "@/components/ui/primitives";
import {
  LTX_MODEL_WEIGHTS,
  LTX_MODEL_WEIGHTS_LABELS,
  LTX_TWO_STAGE_BF16_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  isLtxModelWeights,
  ltxPackageLane,
  resolveLtxModelWeights,
  resolveLtxPackageId,
  type LtxModelWeights,
} from "@/lib/comfy/ltx-package-selection";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";
import { readHostProfile } from "@/lib/system/host-profile-client";
import type { Project } from "@/lib/projects/types";

const OPTION_WORDS: Readonly<Record<LtxModelWeights, string>> = {
  int8: "INT8 · every machine, what clips have rendered with",
  bf16: "BF16 · the full-precision weights (DGX Spark)",
};

/** How many of the project's shots the BF16 setting moves: those whose lane (pinned or inherited) is two-stage. */
export function projectBf16Reach(project: Pick<Project, "shots" | "ltxPackageId">): { readonly moves: number; readonly stays: number } {
  const moves = project.shots.filter((shot) => {
    const lane = ltxPackageLane(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }));
    return lane === LTX_TWO_STAGE_PACKAGE_ID || lane === LTX_TWO_STAGE_BF16_PACKAGE_ID;
  }).length;
  return { moves, stays: project.shots.length - moves };
}

/**
 * THE PROJECT'S MODEL WEIGHTS (owner, 2026-12-09): INT8 or BF16, saved on the project and applied to every clip it
 * renders from then on, including a clip rendered again. Offered as BF16 only where this machine runs it
 * (`workflow-hosts.json`); the routes refuse it elsewhere too. Says plainly what it does not move: lanes with no
 * BF16 package, a Retake or an Extend of a take, and clips already rendered.
 */
export function ProjectModelWeightsField({ project, disabled, onChange }: {
  project: Pick<Project, "shots" | "ltxPackageId" | "ltxModelWeights">;
  disabled: boolean;
  onChange: (weights: LtxModelWeights) => void;
}) {
  const [host, setHost] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void readHostProfile().then((value) => { if (live) setHost(value); });
    return () => { live = false; };
  }, []);
  const weights = resolveLtxModelWeights(project.ltxModelWeights);
  const bf16Here = host !== undefined && workflowPackageRunsOn(LTX_TWO_STAGE_BF16_PACKAGE_ID, host);
  const reach = projectBf16Reach(project);
  return <div data-project-model-weights={weights} className="space-y-1.5">
    <Field label="Model weights" htmlFor="project-model-weights"
      hint="Every clip this project renders from now on, a clip rendered again included. A take says which weights made it.">
      <Select id="project-model-weights" value={weights} disabled={disabled}
        onChange={(event) => { if (isLtxModelWeights(event.target.value) && event.target.value !== weights) onChange(event.target.value); }}>
        {LTX_MODEL_WEIGHTS.map((id) => <option key={id} value={id} disabled={id === "bf16" && !bf16Here && weights !== "bf16"}>
          {OPTION_WORDS[id]}{id === "bf16" && host !== undefined && !bf16Here ? " · not on this machine" : ""}
        </option>)}
      </Select>
    </Field>
    {weights === "bf16" && <p data-project-model-weights-reach="" className="text-xs leading-relaxed text-muted">
      {reach.moves === project.shots.length
        ? `All ${reach.moves} shot${reach.moves === 1 ? "" : "s"} render with BF16.`
        : `${reach.moves} of ${project.shots.length} shots render with BF16; the other ${reach.stays} are on a lane with no BF16 weights (bridge, slow motion, a trained adapter…) and stay INT8.`}
      {" "}A Retake or an Extend of a take is INT8 either way, and clips already rendered keep the weights they were made with.
      Each BF16 clip takes longer: ComfyUI changes memory mode for it, and a measured clip took about 15% longer than on INT8 (2026-09-26).
    </p>}
    {weights === "int8" && host !== undefined && bf16Here && <p className="text-xs leading-relaxed text-muted">
      {LTX_MODEL_WEIGHTS_LABELS.bf16} is available on this machine for the {reach.moves} shot{reach.moves === 1 ? "" : "s"} on the two-stage lane.
    </p>}
  </div>;
}
