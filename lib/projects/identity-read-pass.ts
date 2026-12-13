import type { ComfyRef } from "./types";
import type { LocalArtifactIdentity } from "./local-artifact-identity";

type Identify = (ref: ComfyRef) => Promise<LocalArtifactIdentity>;

/**
 * ONE READ PASS HASHES EACH FILE ONCE (2026-11-19). The Director's GET identified the same character headshot sixty
 * times and each location picture nine times inside one quality-review preparation, then hashed every still and clip
 * a second time for the state retrieval: 240 identity reads of 150 distinct files, 1.5 GB per read of take 2.
 *
 * Every first sight of a locator still goes through the exact identity reader passed in — a full SHA-256 of stable,
 * root-contained bytes, as before. Only a repeat of the SAME locator within the SAME pass reuses that observation,
 * failures included, so both readers in one pass report one consistent answer. Nothing here outlives the pass that
 * created it, and nothing is keyed by file metadata: a later pass, and every action that admits, accepts or binds
 * media, reads the bytes again.
 */
export function identityReadPass(identify: Identify): Identify {
  const observed = new Map<string, Promise<LocalArtifactIdentity>>();
  return (ref) => {
    const key = JSON.stringify([ref.type, ref.subfolder ?? "", ref.filename]);
    let identity = observed.get(key);
    if (!identity) { identity = identify(ref); observed.set(key, identity); }
    return identity;
  };
}
