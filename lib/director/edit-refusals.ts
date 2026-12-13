/**
 * THE EDITOR'S OWN REFUSALS, ONE READER (V1 closeout round 2, lead's pin-blocking fix). The operations the Editor refuses
 * before any model with its fixed reply (playback direction and rate, titles and captions, rotation and stabilization),
 * read by the object of the verb so a reorder, a fade's length or a pace made by trimming is never one. The Editor's
 * conversation (`edit-sequence-conversation.ts`) answers with it, and the message's intent (`message-intent.ts`) lets every
 * message it refuses ENTER the Editor's path, so the fixed reply is what the artist gets. Moved here unchanged from both
 * modules so neither imports the other. Pure.
 */
/*
 * Read by the OBJECT of the verb (review MEDIUM-3): a clip's playback direction or rate, never an order ("reverse the order of
 * shots 2 and 3"), a fade's length ("a slower fade") or a pace made by trimming ("feel faster by trimming the pauses").
 */
export const PLAYBACK_CLIP = String.raw`(?:(?:shot|clip)\s*#?\s*\d+(?:['’]s\s+(?:clip|picture))?|(?:the|this|that|its|her|his)\s+(?:[a-z]+\s+){0,2}?(?:clip|shot|take|footage|picture)|it|them)`;
export const EDITOR_REFUSES = new RegExp(String.raw`\breverse\s+(?:the\s+playback\s+of\s+)?${PLAYBACK_CLIP}\b(?!\s+(?:order|positions?)\b)|\b(?:play|run|show)\w*\s+(?:[\w']+\s+){0,4}?(?:backwards?|in\s+reverse|faster|slower)\b|\bspeed\s+(?:up|down)\s+${PLAYBACK_CLIP}\b|\bplayback\s+(?:speed|rate)\b|\bretim\w*\b|\b(?:rotate|stabili[sz]e)\b|\b(?:double|halve|change)\s+(?:the\s+)?(?:playback\s+)?speed\s+of\b`, "i");
export const UNSUPPORTED_PLAYBACK = /\b(?:twice|three\s+times|half|double)\s+(?:as\s+)?(?:fast|quick|slow)\b|\bin\s+(?:half|a\s+third|a\s+quarter|double|twice)\s+(?:of\s+)?the\s+time\b|\bslow[-\s]?mo(?:tion)?\b|\bspeed\s+(?:[\w']+\s+){0,3}up\b|\bbackwards?\b|\bin\s+reverse\b|\breverse[ds]?\s+(?!(?:the\s+)?(?:order|positions?)\b)(?:the\s+)?(?:clip|shot|take|footage|it)\b|\b\d+(?:\.\d+)?\s*[x×]\s*speed\b|\bretim\w*\b|\bat\s+(?:half|double|twice)\s+(?:the\s+)?speed\b/;

/** The Editor's fixed refusal for a message, or null when the Editor does not refuse it. */
export function directorEditorRefusal(text: string): string | null {
  const found = EDITOR_REFUSES.exec(text) ?? UNSUPPORTED_PLAYBACK.exec(text.toLowerCase());
  /* The pace of the cut, its transitions or fades, or a pace made by trimming is an edit, not a clip's playback ("Speed up the
     pacing of the cut by trimming shot 3"). */
  const after = found ? text.slice((found.index ?? 0) + found[0].length, (found.index ?? 0) + found[0].length + 40).toLowerCase() : "";
  const pacing = !!found && (/^\s*(?:the\s+)?(?:pac(?:e|ing)|rhythm|tempo|cut|edit|film|sequence|transitions?|fades?|fade-(?:in|out)|dissolves?|crossfades?)\b/.test(after)
    || /\bby\s+(?:trimming|cutting|shortening|tightening|removing|deleting|closing|dropping)\b/i.test(text));
  const playback = pacing ? null : found;
  if (playback && /revers|backward/i.test(playback[0])) return "Reverse playback is not supported by this edit sequence. Trims, holds, splits, placement and fades remain available.";
  if (playback && !/rotat|stabili/i.test(playback[0]))
    return "Speed changes are not supported by this edit sequence. You can trim the source range or add a terminal hold; those operations do not change playback speed.";
  if (/\b(?:add|insert|create|generate|write)\b[^.!?]{0,45}\b(?:title|caption|subtitle|text overlay)s?\b/i.test(text))
    return "Title and caption generation is not supported by this edit sequence. Its video tracks composite existing imported media.";
  if (/\b(?:rotate|stabilize|stabilise)\b/i.test(text)) return "Rotation and stabilization are not supported by this edit sequence. Picture position, size, opacity and fades are available.";
  return null;
}
