/** Film planning contracts. No song-shaped placeholders and no execution authority. */
export const FILM_SOURCE_REFS = Object.freeze({ words: "source.film-words:", clock: "source.film-clock:" } as const);
export const FILM_ARTIFACT_KINDS = Object.freeze({
  notes: "film.notes", look: "film.look", style: "film.design.style", presence: "film.design.presence",
  place: "film.design.place", props: "film.design.props", angles: "film.design.angles", scenes: "film.scenes", blocking: "film.blocking", shots: "film.shots",
} as const);
export type FilmSourceField = "treatment" | "brief";
export interface FilmWordsSourceV1 {
  readonly version: 1;
  readonly treatment: string;
  readonly brief: string;
}
/** The existing Project clock: integer FPS 1–60, never a float guessed to be a rational rate. */
export interface FilmClockSourceV1 {
  readonly version: 1;
  readonly fps: number;
  /** Missing/null stays null. Project edits allow finite fractional seconds; do not silently round them. */
  readonly targetDurationSeconds: number | null;
}
export interface FilmSourceSpanV1 {
  readonly field: FilmSourceField;
  /** SHA-256 of this entire source field's exact UTF-8 bytes. */
  readonly sourceSha256: string;
  /** Half-open JavaScript UTF-16 offsets, on code-point boundaries. */
  readonly start: number;
  readonly end: number;
  readonly textSha256: string;
}
export interface FilmDurationDeclarationV1 {
  /** Exact decimal literal, without units. Its interpretation is an annotation for artist review. */
  readonly value: FilmSourceSpanV1;
  /** Surrounding citation includes the literal seconds unit. Code checks containment, whole positive decimals and direct range/approximation syntax; scene intent remains an artist-reviewed interpretation. */
  readonly context: FilmSourceSpanV1;
  readonly unit: "seconds";
}
export interface FilmDialogueLineV1 {
  readonly id: string;
  readonly sceneId: string;
  readonly speaker: FilmSourceSpanV1 | null;
  readonly speakerText: string | null;
  /** One contiguous spoken turn; repeated equal text remains separate by its source position. */
  readonly spoken: FilmSourceSpanV1;
  readonly text: string;
  /** A separate proposed binding. A speaker cue does not establish this identity. */
  readonly characterId: string | null;
}
export interface FilmSceneV1 {
  readonly id: string;
  readonly order: number;
  readonly source: FilmSourceSpanV1;
  readonly heading: FilmSourceSpanV1 | null;
  readonly duration: FilmDurationDeclarationV1 | null;
  readonly dialogue: readonly FilmDialogueLineV1[];
}
export const FILM_AMBIGUITY_CODES = ["scene-boundary-unresolved", "dialogue-unclassified", "unassigned-source", "duration-interpretation-unresolved"] as const;
export type FilmAmbiguityCode = typeof FILM_AMBIGUITY_CODES[number];
export interface FilmAmbiguityV1 {
  readonly id: string;
  readonly status: "unresolved";
  readonly code: FilmAmbiguityCode;
  readonly reason: string;
  readonly spans: readonly FilmSourceSpanV1[];
}
export interface FilmNotesV1 {
  readonly version: 1;
  /** Immutable raw source, so old dialogue is verifiable after the project changes. */
  readonly source: FilmWordsSourceV1;
  readonly sourceSha256: string;
  readonly scenes: readonly FilmSceneV1[];
  readonly ambiguities: readonly FilmAmbiguityV1[];
}
export interface FilmUnresolvedFinding {
  readonly code: FilmAmbiguityCode | "no-scenes" | "scene-heading-unresolved" | "duration-unresolved" | "speaker-unresolved";
  readonly sceneId: string | null;
  readonly lineId: string | null;
  readonly reason: string;
  readonly spans: readonly FilmSourceSpanV1[];
}
export class FilmContractError extends Error {
  constructor(message: string) { super(`Film planning: ${message}`); this.name = "FilmContractError"; }
}
