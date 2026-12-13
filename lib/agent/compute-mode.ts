import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FirstPartyProfileId } from "@/lib/system/hardware/profiles";

export type ComputeMode = "coding" | "studio" | "interactive";

export function computeModeFilePath(): string {
  const dir = process.env.ZB_STUDIO_STATE_DIR;
  return join(dir && dir.length > 0 ? dir : join(homedir(), ".config", "zb-studio"), "mode");
}

export function readComputeMode(): ComputeMode {
  const env = process.env.COCKPIT_COMPUTE_MODE;
  if (env === "coding" || env === "studio" || env === "interactive") return env;
  try {
    const first = readFileSync(computeModeFilePath(), "utf8").split("\n")[0]?.trim();
    if (first === "coding" || first === "studio") return first;
  } catch {
    /* no mode file: workstation / unconfigured host */
  }
  return "interactive";
}

export function studioModeRequired(
  profileId: FirstPartyProfileId,
  mode: ComputeMode = readComputeMode(),
): boolean {
  return profileId === "dgx-spark" && mode === "coding";
}
