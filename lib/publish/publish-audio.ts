/**
 * WHETHER A RUN'S SOUND COULD BE SOMEONE'S SONG (pure).
 *
 * A published copy leaves the Cockpit, and the owner's song never does. On
 * `ltx25-a2v` the clip's audio track IS the song slice (MEASURED_REFERENCE
 * §8br: 0.999708 against the slice; film aecf7737's first clip, stream-copied
 * the way the publishable route copies it, still scored 0.9962 at lag 0), and
 * the word search cannot see it because it looks only for text. So the
 * publishable copy leaves every audio track out by default, and keeps one only
 * when asked AND when the Run's receipt shows nothing that could have put a
 * heard sound into it:
 *
 *   - its package is an audio-to-video package (`ltx25-a2v`, its CRF-12
 *     revision, the Prism's a2v forks: any id with an `a2v` segment);
 *   - an input binding is audio (the a2v lanes' `song-slice`);
 *   - its submitted or executed graph loads audio or video from a file
 *     (`LoadAudio`; `LoadVideo`, whose clip can carry a soundtrack that the
 *     graph's CreateVideo passes through).
 *
 * The i2v, bridge and speed lanes make their sound from an empty audio latent
 * (LTXVEmptyLatentAudio), so their receipts show none of these and their own
 * invented track may be kept on request. A receipt that shows neither a
 * package nor a graph cannot say what the Run heard, and is refused too.
 *
 * The reasons name ids, node ids and class types only, never a file name or a
 * word: a refusal is logged and the Run's inputs are private.
 */

export interface PublishAudioEvidence {
  /** The receipt's `workflow-package` packageId, or null when it holds none. */
  readonly packageId: string | null;
  /**
   * The receipt's submitted and executed graph payloads (null where absent),
   * as stored: a graph sits under `graph` or `candidateGraph` depending on
   * the writer, so every node with a `class_type` is read at any depth.
   */
  readonly graphs: readonly unknown[];
  /** The receipt's folded input bindings. */
  readonly inputs: readonly { readonly role: string | null; readonly mediaKind: string }[];
}

/** An audio-to-video package: `a2v` as a whole segment of its id. */
export const PUBLISH_AUDIO_CONDITIONED_PACKAGE = /(^|-)a2v(-|$)/;
/** A graph node that reads sound (or a clip that may carry sound) from a file. */
export const PUBLISH_SOUND_LOADER = /load.*(audio|video)|(audio|video).*load/i;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * Why this Run's track could carry a sound the Run was given (empty when the
 * receipt shows none). Every reason is a refusal to keep the track.
 */
export function publishAudioInputs(evidence: PublishAudioEvidence): string[] {
  const reasons: string[] = [];
  if (evidence.packageId && PUBLISH_AUDIO_CONDITIONED_PACKAGE.test(evidence.packageId)) {
    reasons.push(`package ${evidence.packageId} is audio-to-video: its track is the song slice it was given`);
  }
  for (const input of evidence.inputs) {
    if (input.mediaKind === "audio") reasons.push(`input ${input.role ?? "(no role)"} is audio`);
  }
  const graphs = evidence.graphs.map(object).filter((graph): graph is Record<string, unknown> => graph !== null);
  const loaders = new Set<string>();
  const visit = (value: unknown, key: string, depth: number) => {
    const node = object(value);
    if (!node || depth > 8) return;
    if (typeof node.class_type === "string" && PUBLISH_SOUND_LOADER.test(node.class_type)) {
      loaders.add(`node ${key} (${node.class_type}) reads sound or a clip from a file`);
    }
    for (const [child, next] of Object.entries(node)) visit(next, child, depth + 1);
  };
  for (const graph of graphs) visit(graph, "graph", 0);
  reasons.push(...[...loaders].sort());
  if (!evidence.packageId && graphs.length === 0) {
    reasons.push("the receipt holds neither a package nor a graph, so it cannot say what the Run heard");
  }
  return reasons;
}
