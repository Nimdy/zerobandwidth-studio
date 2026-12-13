import path from "node:path";

/**
 * Where a library store reads and writes, and the guard that stops a script
 * meaning to be isolated and silently hitting real data instead.
 *
 * ## The incident this exists to prevent, 2026-08-18
 *
 * A throwaway `node -e` probe set `ZB_TEST_PROJECT_DATA_DIR` to a temp dir,
 * created a character and adopted a fake image ref to check whether identity
 * binding fired. The redirect never took, because the condition also requires
 * `NODE_TEST_CONTEXT` — which `node --test` sets and a plain `node -e` does not.
 * So the probe wrote into the real `data/characters.json`, and the producer
 * opened the Studio to a character called "Bind" with a READY tile, a broken
 * image, and a run id of `aaaaaaaa-bbbb-…`.
 *
 * The two-variable condition is RIGHT: `ZB_TEST_PROJECT_DATA_DIR` alone must not
 * be enough to move production data, or a stray environment variable would
 * silently relocate a real install. What was wrong is what happened when the
 * intent was visible and the condition was not met — it fell through to the real
 * directory without a word.
 *
 * So: asking for isolation and not getting it is now a THROW, not a fallback.
 * The failure mode it replaces is invisible and lands in somebody's library; this
 * one is a stack trace in the script that caused it.
 */
export function resolveStoreDataDir(): string {
  const requested = process.env.ZB_TEST_PROJECT_DATA_DIR;
  if (!requested) return path.join(process.cwd(), "data");
  if (process.env.NODE_TEST_CONTEXT) return path.resolve(requested);
  throw new Error(
    "ZB_TEST_PROJECT_DATA_DIR is set but NODE_TEST_CONTEXT is not, so the store "
      + "would have written to the real data directory. Run this under `node --test`, "
      + "or drop the variable if you genuinely mean to touch production data.",
  );
}
