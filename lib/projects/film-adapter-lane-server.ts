import "server-only";

import { listAdapters, readAdapter } from "@/lib/adapters/adapter-store";
import { readTrainingRun } from "@/lib/training/training-run-store";
import { LTX25_SHOT_ADAPTER_ENGINE_FAMILY } from "@/lib/comfy/ltx25-i2v-two-stage-adapter-package";
import type { AdapterRecord } from "@/lib/adapters/adapter-registry";
import type { FilmShotAdapterV1, FilmTrainedAdapterV1 } from "./film-adapter-lane";

/**
 * THE CAST'S TRAINED ADAPTERS, READ FROM THE REGISTRY (2026-11-20, #181 Phase 9): the server half of
 * `filmShotAdapterLane` (lib/projects/film-adapter-lane.ts).
 *
 * An adapter belongs to a cast member through its TRAINING RUN: `provenance.trainingRunId` against that run's
 * `subjectId`, the link Train → Use and the character card read (`characterFinalizedAdapters`). The adapter's free-text
 * `subject` is the character's name at training time and is never matched against a name. Only `available` adapters
 * (finalized in Train → Use) of the shot lane's engine family are read: those are the only ones the rule may choose,
 * and a candidate checkpoint, a retired or a revoked adapter renders no new Run. A read; it writes nothing.
 */
export function filmCastTrainedAdapters(characterIds: readonly string[]): readonly FilmTrainedAdapterV1[] {
  const wanted = new Set(characterIds);
  if (wanted.size === 0) return [];
  const subjects = new Map<string, string | null>();
  const subjectOf = (runId: string): string | null => {
    if (!subjects.has(runId)) subjects.set(runId, readTrainingRun(runId)?.subjectId ?? null);
    return subjects.get(runId) ?? null;
  };
  const out: FilmTrainedAdapterV1[] = [];
  for (const adapter of listAdapters({ states: ["available"], engineFamily: LTX25_SHOT_ADAPTER_ENGINE_FAMILY, limit: 500 })) {
    const runId = adapter.provenance.trainingRunId;
    const characterId = runId ? subjectOf(runId) : null;
    if (!characterId || !wanted.has(characterId)) continue;
    out.push({ characterId, sha256: adapter.sha256, subject: adapter.subject, trigger: adapter.trigger, state: adapter.state });
  }
  /* A stable order, so the same registry records the same snapshot bytes. */
  return out.sort((a, b) => a.characterId.localeCompare(b.characterId) || a.sha256.localeCompare(b.sha256));
}

/**
 * Why a recorded Film adapter may not render a new Run now, or null when it may: the registry must still hold the
 * same bytes with the same subject and trigger, in state `available`, of the shot lane's engine family. Retired,
 * revoked, re-labelled or missing all refuse; the shot's words must then be proposed again.
 */
export function filmRecordedAdapterRefusal(
  recorded: FilmShotAdapterV1,
  read: (sha256: string) => AdapterRecord | null = readAdapter,
): string | null {
  const live = read(recorded.sha256);
  const name = `${recorded.subject}'s adapter ${recorded.sha256.slice(0, 12)}`;
  if (!live) return `${name} is no longer registered.`;
  if (live.state !== "available") return `${name} is ${live.state}; only an available adapter renders a new Film clip.`;
  if (live.engineFamily !== LTX25_SHOT_ADAPTER_ENGINE_FAMILY) return `${name} is a ${live.engineFamily} adapter, not an LTX 2.5 22B one.`;
  if (live.trigger !== recorded.trigger || live.subject !== recorded.subject) {
    return `${name} now answers to “${live.trigger}” for ${live.subject}, not the “${recorded.trigger}” its shot's words were composed for.`;
  }
  return null;
}
