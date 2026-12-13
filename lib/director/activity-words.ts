/**
 * THE ACTIVITY FEED IN THE ARTIST'S WORDS (owner, 2026-12-05, of Advanced: "all the advance tabs are basically looking like they
 * where never updated"). The feed's lines are written by the Studio's owners in their own record words ("Planning pass done ·
 * film-scenes · draft v1"); this says each one plainly. A line it does not know is shown as it was written. Pure.
 */
import { filmStagePlainName } from "./conversation-plain";

const PLANNING = /^(Planning pass done|Planning pass queued|Planning pass failed|Planning pass linked|Accepted|Artist edit|Artist draft edit|Carried forward|Queue kill · planning pass) · (film-[a-z-]+)(?: · ([a-z0-9-]+(?:-[a-z0-9]+)*))?(?: · (.*))?$/;
/* A Film scene is keyed by its source hash and its number ("scene-1e3876…-1"): the artist knows it as Scene 1. */
const words = (slug: string) => { const scene = /^scene-[0-9a-f]{16,}-(\d+)$/.exec(slug); if (scene) return `Scene ${scene[1]}`; const text = slug.replace(/-+/g, " ").trim(); return text.charAt(0).toUpperCase() + text.slice(1); };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One feed line, said plainly; the line as written when it is not one this knows. */
export function activityWords(message: string): string {
  const read = /^Read where things stand in (.+?)'s picture: (\d+) of (\d+) found/.exec(message);
  if (read) return `Looked at ${read[1]}'s picture: found ${read[2]} of ${read[3]} things to stand at.`;
  const still = /^Rendering keyframe · (.+)$/.exec(message);
  if (still) return `Drawing the still for ${still[1]}.`;
  const found = PLANNING.exec(message);
  if (!found) return message;
  const [, what, stage, key, rest] = found;
  /* A version or a note is not a key: only a slug of words names one part (a place, a scene). */
  const part = key && !/^v\d+$/.test(key) ? key : null;
  const name = filmStagePlainName(stage) ?? stage.replace(/^film-/, "").replace(/-/g, " ");
  const thing = stage === "film-design-place" && part ? words(part) : `your ${name}${part ? ` for ${words(part)}` : ""}`;
  const why = rest && !/^(?:draft )?v\d+/.test(rest) && what === "Planning pass failed" ? `: ${rest}` : "";
  switch (what) {
    case "Planning pass done": return `The Director wrote ${thing}.`;
    case "Planning pass queued": return `The Director started on ${thing}.`;
    case "Planning pass failed": return `The Director could not finish ${thing}${why}`;
    case "Planning pass linked": return `${capital(thing)} was already written for these choices.`;
    case "Accepted": return `You accepted ${thing}.`;
    case "Artist edit": case "Artist draft edit": return `You changed ${thing} by hand.`;
    case "Carried forward": return `${capital(thing)} was updated for a change in your library.`;
    default: return `${capital(thing)} was stopped.`;
  }
}
