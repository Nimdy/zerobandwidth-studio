
/**
 * Lyric intelligence — pure planning. Whisper gives time-aligned sung lines;
 * these helpers map them onto shots: which words a shot covers as separate
 * planning evidence and which shots deserve LIP-SYNC. Raw vocal-activity detection
 * can't decide the latter on vocal-forward songs (stems read "active"
 * wall-to-wall) — so the assignment is artistic: section-opening and
 * peak-energy vocal shots perform; the rest stay motion b-roll, capped so a
 * video never becomes wall-to-wall mouth close-ups.
 */

/**
 * Legacy lyric annotation detector. New transcription runs never append lyric
 * metadata to shot.prompt: quoted words were typeset as on-screen captions in
 * the flagship batch (2026-07-04). Managed prompt composition still strips
 * legacy records, while sovereign raw prompts remain user-controlled and linted.
 * Matches ONLY the annotation span (quoted text, or to end-of-line when the
 * quote was hand-mangled) so anything the user types after it survives.
 */
export const LYRIC_SUFFIX = /\s*♪\s*sung:\s*("[^"]*"|[^"]*$)/iu;

/** The lyric text sung inside [start,end] — joined, trimmed for prompts. */

/** Seconds of vocal coverage inside [start,end]. */
