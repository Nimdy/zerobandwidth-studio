import nextEnv from "@next/env";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadEnvConfig } = nextEnv;

/**
 * Give scripts that run before/outside Next the same .env* load order as Next.
 * Explicit shell variables remain authoritative, matching Next's documented
 * precedence. NODE_ENV=test deliberately excludes .env.local.
 */
export function loadRepoLocalEnv(repoDir = DEFAULT_REPO_DIR) {
  const isDevelopment = process.env.NODE_ENV !== "production";
  return loadEnvConfig(repoDir, isDevelopment);
}
