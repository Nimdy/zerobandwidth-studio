/**
 * Shared patterns for "this module has no X authority" assertions.
 *
 * WHY THESE ARE NOT HAND-WRITTEN PER TEST
 *
 * A mutation audit on 2026-08-23 found 77 absence assertions across this suite,
 * each naming five to eleven literal tokens. Every one checked was evadable by a
 * NEAR MISS of something already on its list. Verified against a real
 * "client-safe and grants no storage or receipt authority" guard, all passing
 * 4 / 0 with the violation present:
 *
 *   import { readFileSync } from "fs"        — the list said `node:`
 *   import { createHmac } from "crypto"      — the list said `node:`
 *   crypto.subtle.digest(...)                — the list said `createHash`
 *   "insert into ..." (lowercase)            — other lists say `INSERT INTO`
 *
 * The lists were not careless. They were written against the violation someone
 * had in mind, and a blocklist only ever catches the spelling its author
 * imagined. These patterns are written against the CAPABILITY instead: any way
 * of reaching the filesystem is filesystem access, however it is spelled.
 *
 * Each export is a single RegExp so it drops into an existing
 * `assert.doesNotMatch(source, PATTERN)` without restructuring the test.
 */

/**
 * Anything that only exists on a server: the directive, node builtins by either
 * specifier form, and the globals a browser bundle must not carry.
 *
 * `node:` alone missed bare `from "fs"`, which is the same import.
 */
export const NO_SERVER_RUNTIME =
  /server-only|from\s*["'](?:node:)?(?:fs|path|crypto|child_process|os|worker_threads|net|http|https|stream|zlib)(?:\/[\w-]+)?["']|require\s*\(\s*["'](?:node:)?(?:fs|path|crypto|child_process|os)["']\s*\)|\bprocess\.(?:env|cwd|exit)\b/;

/**
 * Anything that reaches durable storage.
 *
 * `character-store` missed every OTHER store, and there are many. Matching the
 * `-store` suffix covers the family; matching SQL case-insensitively covers the
 * hand-written query that spells it lowercase.
 */
export const NO_PERSISTENCE =
  /\bcockpitDb\b|sqlite|from\s*["'][^"']*[-/]store["']|\b(?:insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+table)\b/i;

/**
 * Anything that reaches the GPU.
 *
 * Includes the aliased import and the raw POST, which is how the repo-wide
 * submitter scan was evaded before it was tightened the same day.
 */
export const NO_GPU =
  /\bqueuePrompt(?:WithId)?\b|\bprepareEngine\b|\bprepareHeavyLibraryEngine\b|\bensureGpuJobWorker\b|\bwithDirectHeavyGpu\b|\breserveDirectHeavyGpu\b|\bclaimLtxSlot\b|queuePrompt\s+as\s+\w+|COMFY_URL/;

/**
 * Anything that computes an identity digest.
 *
 * `createHash` missed `createHmac` and the Web Crypto form entirely, and a
 * module that can hash can mint evidence.
 */
export const NO_HASHING =
  /\bcreateH(?:ash|mac)\b|subtle\s*\.\s*digest\b|\bstableJsonSha256\b/;

/** Anything that appends to the durable evidence chain. */
export const NO_RECEIPT_AUTHORITY =
  /appendGeneration\w*|\bemitTrace\b|\blogActivity\b|\bwriteLedger\b|recordLtxReference\w+/;
