import os from "node:os";
import path from "node:path";

/**
 * A folder under the operator's data root, `~/.local/share/zerobandwidth` (the
 * same root `FORENSICS_RUNTIME_DIR` defaults under in lib/system/services.ts).
 * On the DGX Spark this is byte for byte the path the Forensics research
 * readers always used, and it names no login, so another installation
 * resolves its own home.
 */
export function zerobandwidthDataPath(folder: string, home: string = os.homedir()): string {
  return path.join(home, ".local", "share", "zerobandwidth", folder);
}

/**
 * Where a retained Forensics research archive lives on this host: its own
 * environment variable when set, otherwise its folder under the data root.
 */
export function forensicsArchivePath(
  variable: string,
  folder: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  const configured = env[variable];
  if (typeof configured === "string" && configured.length > 0) return configured;
  return zerobandwidthDataPath(folder, home);
}
