import type { LabDeleteFileKind, LabDeleteManifest, LabDeleteTake } from "@/lib/lab/lab-delete-server";
import type { LabEvidenceCitation } from "@/lib/lab/lab-evidence-server";

/**
 * WHAT THE DELETE DIALOG SAYS (pure, client-safe): a manifest (or several, one
 * per request of at most LAB_DELETE_CHUNK takes) folded into the totals, the
 * files by kind, the records by table, what is kept and why, what cannot be
 * deleted now and why, and which takes the repository cites.
 */

/** One manifest request names at most this many takes (its ids ride in the URL). */
export const LAB_DELETE_CHUNK = 100;

export function labBytesText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export const LAB_DELETE_FILE_WORDS: Readonly<Record<LabDeleteFileKind, readonly [one: string, many: string]>> = Object.freeze({
  output: ["take file", "take files"],
  "early-observation": ["early observation file", "early observation files"],
  proxy: ["playable proxy", "playable proxies"],
  taps: ["tap session file", "tap session files"],
  poster: ["poster sprite", "poster sprites"],
  frame: ["saved frame", "saved frames"],
  copy: ["copy Use as input made", "copies Use as input made"],
});

export interface LabDeleteSummary {
  /** The takes this would act on (the refused ones are not among them). */
  readonly takes: number;
  /** Of those, the ones deleted before whose purge left something: this sweeps what is left of them. */
  readonly leftovers: number;
  readonly refused: readonly { readonly runId: string; readonly message: string }[];
  readonly files: number;
  readonly bytes: number;
  readonly rows: number;
  readonly filesByKind: readonly { readonly kind: LabDeleteFileKind; readonly words: readonly [one: string, many: string]; readonly files: number; readonly bytes: number }[];
  readonly rowsByStore: readonly { readonly store: string; readonly what: string; readonly count: number }[];
  /** What is kept: one line per table and reason, in the first take's words, with how many takes it applies to. */
  readonly kept: readonly { readonly store: string; readonly what: string; readonly why: string; readonly takes: number }[];
  readonly cited: readonly { readonly runId: string; readonly evidence: readonly LabEvidenceCitation[] }[];
}

export function labDeleteSummary(manifests: readonly LabDeleteManifest[], refusedAlready: readonly { readonly runId: string; readonly message: string }[] = []): LabDeleteSummary {
  const takes: LabDeleteTake[] = manifests.flatMap((manifest) => manifest.takes as LabDeleteTake[]);
  const acting = takes.filter((take) => !take.refusal);
  const refused = [...refusedAlready, ...takes.filter((take) => take.refusal).map((take) => ({ runId: take.runId, message: take.refusal!.message }))];
  const byKind = new Map<LabDeleteFileKind, { files: number; bytes: number }>();
  const byStore = new Map<string, { what: string; count: number }>();
  const kept = new Map<string, { store: string; what: string; why: string; takes: number }>();
  let files = 0;
  let bytes = 0;
  let rows = 0;
  for (const take of acting) {
    for (const file of take.remove.files) {
      const entry = byKind.get(file.kind) ?? { files: 0, bytes: 0 };
      entry.files += file.files;
      entry.bytes += file.bytes;
      byKind.set(file.kind, entry);
      files += file.files;
      bytes += file.bytes;
    }
    for (const entry of take.remove.rows) {
      const held = byStore.get(entry.store) ?? { what: entry.what, count: 0 };
      held.count += entry.count;
      byStore.set(entry.store, held);
      rows += entry.count;
      bytes += entry.bytes;
    }
    for (const entry of take.keep) {
      const key = `${entry.store}\u0000${entry.why}`;
      const held = kept.get(key) ?? { store: entry.store, what: entry.what, why: entry.why, takes: 0 };
      held.takes += 1;
      kept.set(key, held);
    }
  }
  const order: LabDeleteFileKind[] = ["output", "proxy", "taps", "poster", "frame", "copy"];
  return {
    takes: acting.length,
    leftovers: acting.filter((take) => take.state === "purged").length,
    refused,
    files,
    bytes,
    rows,
    filesByKind: order.filter((kind) => byKind.has(kind)).map((kind) => ({ kind, words: LAB_DELETE_FILE_WORDS[kind], ...byKind.get(kind)! })),
    rowsByStore: [...byStore].map(([store, entry]) => ({ store, ...entry })).sort((a, b) => b.count - a.count),
    kept: [...kept.values()],
    cited: acting.filter((take) => take.evidence.length > 0).map((take) => ({ runId: take.runId, evidence: take.evidence })),
  };
}
