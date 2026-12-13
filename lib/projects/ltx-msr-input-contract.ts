import { badRef } from "./validate";
import type { ComfyRef } from "./types";

export type LtxMsrSlot = "msrReference1" | "msrReference2";
export interface LtxMsrSubjectInput {
  readonly slot: LtxMsrSlot;
  readonly characterId: string;
  readonly source: ComfyRef;
  readonly frozen: ComfyRef;
  readonly identity: { readonly sha256: string; readonly byteLength: number };
}
export interface LtxMsrInputsV1 {
  readonly version: 1;
  readonly subjects: readonly LtxMsrSubjectInput[];
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLOTS: readonly LtxMsrSlot[] = ["msrReference1", "msrReference2"];
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort(), expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}
function parseRef(value: unknown): ComfyRef | null {
  const ref = object(value);
  if (!ref || !exact(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string" || !ref.filename.trim()
    || /[\\/\x00-\x1f\x7f]/.test(ref.filename)
    || typeof ref.subfolder !== "string" || /[\\\x00-\x1f\x7f]/.test(ref.subfolder)
    || (ref.subfolder !== "" && ref.subfolder.split("/").some(part => !part || part === "."))
    || (ref.type !== "input" && ref.type !== "output") || badRef(ref)) return null;
  return Object.freeze({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
}

export function ltxMsrFrozenInputName(runId: string, slot: LtxMsrSlot, source: ComfyRef): string {
  if (!RUN_ID.test(runId) || !SLOTS.includes(slot) || !parseRef(source)) throw new Error("Invalid MSR frozen-input identity.");
  const extension = /\.([a-z0-9]+)$/i.exec(source.filename)?.[1].toLowerCase() ?? "png";
  return `ltx_msr_${runId}_${SLOTS.indexOf(slot) + 1}.${extension}`;
}
export function ltxMsrFrozenRef(runId: string, slot: LtxMsrSlot, source: ComfyRef): ComfyRef {
  return Object.freeze({ filename: ltxMsrFrozenInputName(runId, slot, source), subfolder: "", type: "input" });
}

/** Exact, versioned byte authority; filenames alone do not establish MSR input identity. */
export function parseLtxMsrInputs(value: unknown, runId: string): LtxMsrInputsV1 | null {
  const candidate = object(value);
  if (!RUN_ID.test(runId) || !candidate || !exact(candidate, ["version", "subjects"])
    || candidate.version !== 1 || !Array.isArray(candidate.subjects) || candidate.subjects.length !== 2) return null;
  const subjects: LtxMsrSubjectInput[] = [];
  for (const [index, raw] of candidate.subjects.entries()) {
    const subject = object(raw);
    if (!subject || !exact(subject, ["slot", "characterId", "source", "frozen", "identity"])
      || subject.slot !== SLOTS[index] || typeof subject.characterId !== "string"
      || !subject.characterId.trim() || subject.characterId !== subject.characterId.trim()
      || /[\x00-\x1f\x7f]/.test(subject.characterId)) return null;
    const source = parseRef(subject.source), frozen = parseRef(subject.frozen), identity = object(subject.identity);
    if (!source || !frozen || !identity || !exact(identity, ["sha256", "byteLength"])
      || typeof identity.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(identity.sha256)
      || !Number.isSafeInteger(identity.byteLength) || (identity.byteLength as number) <= 0) return null;
    const slot = SLOTS[index];
    if (frozen.type !== "input" || frozen.subfolder !== "" || frozen.filename !== ltxMsrFrozenInputName(runId, slot, source)) return null;
    subjects.push(Object.freeze({ slot, characterId: subject.characterId, source, frozen,
      identity: Object.freeze({ sha256: identity.sha256, byteLength: identity.byteLength as number }) }));
  }
  if (subjects[0].characterId === subjects[1].characterId) return null;
  return Object.freeze({ version: 1, subjects: Object.freeze(subjects) });
}
