import "server-only";
import { createHash } from "node:crypto";
import type { EditSourceCandidate } from "./edit-sequence-state";
import { shotClipSpeaksLine } from "./voice-line";
import type { ComfyRef, Project } from "./types";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
export const editSequenceDigest = (value: unknown): string => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
/**
 * Only project-owned selected/past takes and attached audio may enter the source bin. `pieces` are the shots' recorded
 * multi-shot pieces (`listMultishotPieceRefs`): a take of the shot with no Run that is one of them is marked `wholeTake`.
 * The cut's `expected` identity reads the bin without them, so the mark never moves it.
 */
export function editSequenceSourceCandidates(project: Project, pieces: readonly { readonly shotId: string; readonly ref: ComfyRef }[] = []): EditSourceCandidate[] {
  const result: EditSourceCandidate[] = [], seen = new Set<string>();
  function add(value: Omit<EditSourceCandidate, "key">) {
    const key = editSequenceDigest({ kind: value.kind, shotId: value.shotId, ref: value.ref, run: value.takeRunId });
    if (!seen.has(key)) { result.push({ key, ...value }); seen.add(key); }
  }
  const same = (a: ComfyRef, b: ComfyRef) => a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");
  for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
    const video = (ref: ComfyRef | null | undefined, run: string | null | undefined, label: string) => {
      if (!ref) return;
      const whole = !run && pieces.some((piece) => piece.shotId === shot.id && same(piece.ref, ref));
      add({ label, kind: "video", shotId: shot.id, takeRunId: run ?? null, ref, ...(whole ? { wholeTake: true as const } : {}) });
    };
    video(shot.clip, shot.clipRunId, `Shot ${shot.index} · ${shot.label}`);
    for (const take of [...(shot.takes ?? [])].reverse()) video(take.clip, take.clipRunId, `Shot ${shot.index} · earlier take · ${take.createdAt}`);
    video(shot.originalClip, shot.originalClipRunId, `Shot ${shot.index} · original take`);
  }
  if (project.song) add({ label: project.song.name, kind: "audio", shotId: null, takeRunId: null, ref: project.song.ref, durationSeconds: project.song.durationSeconds });
  if (project.voiceover) add({ label: project.voiceover.name, kind: "audio", shotId: null, takeRunId: null, ref: project.voiceover.ref, durationSeconds: project.voiceover.durationSeconds });
  /* P6: sounds imported for the cut (music, a voice, an effect), after everything a project had before them, so no earlier key
     moves. The key is the ref's, so the label can say "Sound" (it said "SFX" before the cut took music and voices too). */
  for (const sound of project.editorAudio ?? []) add({ label: `Sound · ${sound.name}`, kind: "audio", shotId: null, takeRunId: null, ref: sound.ref, durationSeconds: sound.durationSeconds });
  return result;
}
/**
 * Current source bindings participate in CAS, including the import/detach race. So does whether a shot's take speaks its
 * line (2026-11-23): a cut from the plan and a Plan moved insert put a line on A5 at full level and generated sound on A1
 * muted, so a line that starts or stops between the reading and the request refuses the request rather than misplace the
 * sound. Written only when true, so a project with no line keeps the digest it always had.
 */
export function projectEditSequenceExpected(project: Project): string {
  return editSequenceDigest({ editor: project.editor ?? null, fps: project.fps, aspect: project.aspect,
    sources: editSequenceSourceCandidates(project), mode: project.timelineEditMode ?? null,
    cuts: project.shots.map(shot => ({ id: shot.id, index: shot.index, edit: shot.clipEdit ?? null, keepAmbience: shot.keepAmbience ?? false,
      ...(shotClipSpeaksLine(shot) ? { speaks: true } : {}) })),
    song: project.song ?? null, voiceover: project.voiceover ?? null });
}
