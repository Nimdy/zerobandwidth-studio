import "server-only";
import { measureClipInfo, resolveFfmpeg, type ClipInfo } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact, type LocalArtifactIdentity } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";

export interface DecodedClipInfoDependencies {
  readonly measure: typeof measureClipInfo;
  /** The exact reader, never a read pass: it hashes the bytes again after the decode. */
  readonly identify: typeof identifyLocalArtifact;
  readonly decoder: () => Promise<string>;
  /** How many clip contents are remembered; the least recently read is forgotten first. */
  readonly capacity: number;
}
/** `identity` is the hash this reading already took of the clip's bytes. */
export type DecodedClipInfoReader = (ref: ComfyRef, identity: LocalArtifactIdentity) => Promise<ClipInfo>;

const DEFAULTS: DecodedClipInfoDependencies = { measure: measureClipInfo, identify: identifyLocalArtifact, decoder: resolveFfmpeg, capacity: 1024 };

/**
 * A CLIP IS DECODED ONCE PER CONTENT, NOT ONCE PER READING (2026-11-19). Every exact Director reading of a Film whose
 * latest quality review is current re-prepares that review's sources, and preparing them decoded every selected clip
 * to the end with ffmpeg and read its banner: 36 decodes one after another, 14-22 s of a 17 s read of take 2.
 *
 * What a decode measures is a function of the bytes and the decoder, so it is remembered under the SHA-256 the reading
 * already took of those bytes, and the decoder binary. Nothing here reads file metadata: a clip whose bytes change
 * has a different hash and is decoded again, and a hash nobody has decoded is never answered. A reading is remembered
 * only when it is COMPLETE (measureClipInfo: the decode exited 0 and the banner ran to its own end) and the bytes
 * still hash the same after the decode, so the decode read the bytes that were hashed. A probe that failed, was cut
 * off or raced a replacement is answered as before and forgotten. The memory is bounded and lives only in this
 * process.
 */
export function createDecodedClipInfoReader(overrides: Partial<DecodedClipInfoDependencies> = {}): DecodedClipInfoReader {
  const d = { ...DEFAULTS, ...overrides };
  const remembered = new Map<string, ClipInfo>();
  return async (ref, identity) => {
    const key = JSON.stringify([await d.decoder(), identity.sha256, identity.byteLength]);
    const known = remembered.get(key);
    if (known) {
      remembered.delete(key);
      remembered.set(key, known);
      return known;
    }
    const { info, complete } = await d.measure(ref);
    if (complete) {
      const after = await d.identify(ref).catch(() => null);
      if (after?.sha256 === identity.sha256 && after.byteLength === identity.byteLength) {
        remembered.set(key, Object.freeze({ seconds: info.seconds, width: info.width, height: info.height }));
        while (remembered.size > d.capacity) remembered.delete(remembered.keys().next().value as string);
      }
    }
    return info;
  };
}

/** The process's one reader; the quality review's preparation uses it by default. */
export const readDecodedClipInfo = createDecodedClipInfoReader();

/**
 * Start `work` for each item in order, at most `limit` at a time, and hand back one promise per item. A rejection
 * nobody awaits is not reported as unhandled. `settle` starts nothing more and waits for what is running, so the
 * caller does not return while work it started is still in flight.
 */
export function startInOrder<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): {
  readonly results: readonly Promise<R>[];
  readonly settle: () => Promise<void>;
} {
  const slots = items.map(() => {
    let resolve!: (value: R) => void, reject!: (error: unknown) => void;
    const promise = new Promise<R>((a, b) => { resolve = a; reject = b; });
    promise.catch(() => undefined);
    return { promise, resolve, reject };
  });
  let next = 0, stopped = false;
  const lane = async () => {
    while (!stopped && next < items.length) {
      const index = next++;
      try { slots[index].resolve(await work(items[index])); } catch (error) { slots[index].reject(error); }
    }
  };
  const lanes = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => lane());
  return {
    results: slots.map(slot => slot.promise),
    settle: async () => {
      stopped = true;
      await Promise.all(lanes);
      for (let index = next; index < items.length; index++) slots[index].reject(new Error("Not started: the reading finished first."));
    },
  };
}
