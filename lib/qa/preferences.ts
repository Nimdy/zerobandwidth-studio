import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { recordPreferenceEvent, telemetryDeadLetter } from "@/lib/qa/intelligence";

/**
 * Preference ledger — every accept/reject the pipeline or the director makes,
 * appended as JSONL. This is the training-data faucet: variation winners and
 * losers, QA-gate verdicts, retake outcomes. Costs nothing now; funds the
 * brand-look LoRA dataset and any future brain SFT. Best-effort by design —
 * logging must never break a render.
 */
/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const LEDGER = path.join(DATA_DIR, "preferences.jsonl");

export async function appendPreference(record: Record<string, unknown>): Promise<void> {
  const enriched = { at: new Date().toISOString(), ...record };
  try {
    await fs.mkdir(path.dirname(LEDGER), { recursive: true });
    await fs.appendFile(LEDGER, `${JSON.stringify(enriched)}\n`, "utf8");
  } catch {
    /* never let bookkeeping fail a render */
  }
  try {
    recordPreferenceEvent(enriched);
  } catch (error) {
    /* best-effort, but failures must be visible in the dead-letter */
    telemetryDeadLetter("preferences.recordPreferenceEvent", error);
  }
}
