/**
 * THE DIRECTOR'S FACE, AS A STATE (owner, 2026-12-06: "the AI Director needs a avatar... anywhere the AI director is in
 * action we show that... it should look amazing and animated... kinda like my jarvis screen"). The avatar draws one of
 * six states; these pure functions decide which, from what the page already reads: a planning pass's live phase, the
 * Film card's step, or the panel's Now strip. Nothing here reads or runs anything.
 *
 *   idle      calm drift, violet: nothing under way
 *   reading   a scan beam: preparing or reading its inputs (and a picture being read)
 *   thinking  orbiting, a faster heartbeat, the accent: reasoning
 *   writing   radiating ripples, magenta: the answer forming, being checked or saved
 *   waiting   converging, calm cyan: the Director waits for the artist
 *   problem   a warm burst: something failed and needs the artist
 */
export type DirectorAvatarState = "idle" | "reading" | "thinking" | "writing" | "waiting" | "problem";
export const DIRECTOR_AVATAR_STATES: readonly DirectorAvatarState[] = ["idle", "reading", "thinking", "writing", "waiting", "problem"];

/** What a live planning pass looks like, by its recorded phase and its durable job status. */
export function directorAvatarForPass(phase: string | null | undefined, status: string | null | undefined): DirectorAvatarState {
  if (status === "failed" || phase === "failed") return "problem";
  if (status === "done" || status === "cancelled" || phase === "complete" || phase === "cancelled") return "idle";
  switch (phase) {
    case "preparing": case "reading": return "reading";
    case "thinking": return "thinking";
    case "writing": case "validating": case "retrying": case "settling": return "writing";
    default: return status === "running" ? "thinking" : status === "queued" ? "reading" : "idle";
  }
}

/** The Film card's step: at work, waiting for the artist's press, or stopped on a problem. */
export function directorAvatarForStep(phase: string | null | undefined): DirectorAvatarState {
  switch (phase) {
    case "working": return "thinking";
    case "failed": case "out-of-date": return "problem";
    case "review": case "choose": case "start": case "needs-change": return "waiting";
    default: return "idle";
  }
}

/** The panel's Now strip: working, needing the artist (a problem or a press), or ready for a message. */
export function directorAvatarForNow(now: { readonly state: "working" | "needs-you" | "ready"; readonly problem: boolean } | null | undefined): DirectorAvatarState {
  if (!now) return "idle";
  if (now.state === "working") return "thinking";
  if (now.state === "needs-you") return now.problem ? "problem" : "waiting";
  return "idle";
}

/**
 * HOW FAST IT IS WRITING, from the live rows the page already holds: characters (thoughts plus answer) per second
 * between the newest row and the oldest one at most `windowMs` before it. Null until two rows a second apart exist, and
 * never negative (a new attempt starts its counts again).
 */
export function directorCharsPerSecond(points: readonly { readonly ts: string; readonly chars: number }[], windowMs = 12_000): number | null {
  const rows = points.map(point => ({ at: Date.parse(point.ts), chars: point.chars })).filter(row => Number.isFinite(row.at) && Number.isFinite(row.chars))
    .sort((a, b) => b.at - a.at);
  const newest = rows[0];
  if (!newest) return null;
  const oldest = rows.filter(row => newest.at - row.at <= windowMs).at(-1);
  if (!oldest || newest.at - oldest.at < 1_000) return null;
  const rate = (newest.chars - oldest.chars) / ((newest.at - oldest.at) / 1_000);
  return rate > 0 ? Math.round(rate) : 0;
}
