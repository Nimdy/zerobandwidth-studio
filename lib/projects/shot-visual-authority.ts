import type { Shot } from "@/lib/projects/types";

type VisualAuthorityShot = Pick<
  Shot,
  "boundaryMode" | "keyframeSource" | "sceneBuilderProvenance"
>;

export interface ShotVisualAuthority {
  openingUsesPreviousFinalFrame: boolean;
  openingSourceLabel: string;
  keyframeRoleLabel: string;
  keyframeHelp: string;
}

export function shotOpeningUsesPreviousFinalFrame(shot: VisualAuthorityShot): boolean {
  return (
    shot.boundaryMode === "continue-from-last-frame" ||
    shot.boundaryMode === "extend-previous-clip" ||
    shot.keyframeSource === "handoff" ||
    shot.keyframeSource === "handoff-reground" ||
    shot.sceneBuilderProvenance?.transition?.intent === "direct-continuation"
  );
}

export function shotVisualAuthority(shot: VisualAuthorityShot): ShotVisualAuthority {
  if (shotOpeningUsesPreviousFinalFrame(shot)) {
    return {
      openingUsesPreviousFinalFrame: true,
      openingSourceLabel: "Opening source: previous clip final frame",
      keyframeRoleLabel: "Planning keyframe",
      keyframeHelp:
        "This image is the planned target/intent frame. The animated take opens from the previous clip’s final frame.",
    };
  }

  return {
    openingUsesPreviousFinalFrame: false,
    openingSourceLabel: "Opening source: generated keyframe",
    keyframeRoleLabel: "Keyframe",
    keyframeHelp: "This image is the visible opening reference for the animated take.",
  };
}
