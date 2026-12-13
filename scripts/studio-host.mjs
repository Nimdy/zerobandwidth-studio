import { execFileSync } from "node:child_process";

/**
 * The first-party studio host, for Node scripts. The same rule as
 * scripts/studio-host.sh: the COCKPIT_HARDWARE_PROFILE pin wins, otherwise the
 * GPU name decides. Prints nothing and writes nothing.
 */
export const STUDIO_HOST_IDS = Object.freeze(["rtx5090", "dgx-spark", "generic-nvidia", "unknown"]);

export function nvidiaGpuName() {
  try {
    return execFileSync("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], { encoding: "utf8", timeout: 4_000, stdio: ["ignore", "pipe", "ignore"] }).split("\n")[0].trim();
  } catch {
    return "";
  }
}

export function studioHostId(env = process.env, gpuName = nvidiaGpuName) {
  const pin = env.COCKPIT_HARDWARE_PROFILE;
  if (pin === "rtx5090" || pin === "dgx-spark" || pin === "generic-nvidia") return pin;
  const name = typeof gpuName === "function" ? gpuName() : gpuName;
  if (/GeForce RTX 5090/i.test(name)) return "rtx5090";
  if (/GB10|DGX Spark/i.test(name)) return "dgx-spark";
  return "unknown";
}
