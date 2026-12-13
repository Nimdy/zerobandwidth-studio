/**
 * WHAT EACH BUTTON DOES, FOR SOMEONE WHO HAS NEVER DONE THIS (owner, 2026-12-04: "we need tooltips everywhere ... its not clear
 * to new users who have never done this stuff before"). A control's own `title` is always shown first; this says it for one that
 * has none, by the words on it. One short sentence: what happens when you press it. `components/tip-layer.tsx` shows both.
 */
const TIPS: Readonly<Record<string, string>> = {
  /* The app */
  "projects": "Your films and music videos.",
  "signal": "Music for your films, and the radio.",
  "canvas": "Your library: the people, places and things you can use in any film.",
  "styles": "Looks you can give your pictures.",
  "tools": "Models, system status and other tools.",
  /* A film */
  "add shot": "Adds an empty shot to your film by hand. The Director can also plan all your shots for you.",
  "project settings": "Your film's name, size, length and other choices.",
  "show the details": "Shows everything the Director wrote and checked for this step.",
  "no, change something": "Tell the Director what to change, in your own words. It writes this again and asks you once more.",
  "change something": "Tell the Director what to change, in your own words.",
  "change the words yourself": "Edit the Director's words by hand.",
  "ask the director": "Sends your change to the Director, which writes this again.",
  "yes, continue": "Keeps this and moves on to the next step.",
  "yes, next place": "Keeps this place and shows you the next one.",
  "accept anyway…": "Keeps this as it is. You say why in a few words.",
  "write it again": "The Director writes this again from scratch. You choose whether to keep the new one.",
  "check it ↑": "Takes you to the card above, where you approve it.",
  "swap someone or somewhere on look": "Use a different person or place from your library.",
  "read the whole story": "Shows your full story.",
  "edit the text yourself": "Change your story's words by hand.",
  "+ add from your library": "Use a person or place you already made.",
  "upload a track": "Add your own music from this computer.",
  "upload a narration": "Add a recorded voice from this computer.",
  "more about this look": "Shows this look's places, colours and idea.",
  "import and advanced planning": "Tools for planning shots by hand. You do not need them if the Director is planning your film.",
  /* Pictures of a place */
  "draw another angle": "Draw this place from a spot you choose.",
  "use in my film": "Adds this picture to your film. Your shots here can start from it. Press again to take it out.",
  "in my film": "Your shots here can start from this picture. Press to take it out.",
  "put back the studio's words": "Goes back to the words the Studio wrote for this picture.",
  "open it in the lab": "See exactly how this picture was made, change any setting and draw it again.",
  "draw again": "Draws this picture once more, a little differently. The old one stays until you remove it.",
  "remove": "Takes this away. You can bring it back.",
  "more you can do": "Draw several at once, or keep this picture as its own place.",
  "new main picture": "Draw new pictures for this place from words you choose, and pick one to replace the main picture.",
  "use this one": "Makes this the main picture of this place. The other pictures drawn from the old one will say so.",
  "save as its own place": "Also saves this picture as a separate place in your library. It stays here too.",
  /* The Director's panel */
  "steps": "Shows every step of your film, and which one you are on.",
  "expand conversation": "Makes this conversation bigger.",
  "no, show me my options": "Other ways to answer, including asking for a change.",
  "other options": "Other ways to answer, including asking for a change.",
  "details": "Shows the full record behind this.",
  "send": "Sends your message to the Director.",
  /* Finishing */
  "start empty sequence": "Starts a new edit with no shots in it.",
  "crossfade": "Each shot fades into the next one.",
  "smooth motion and sharpen": "Makes movement smoother and the picture sharper. It takes longer.",
  "export final video": "Makes the finished video file.",
};
/** Buttons whose words change with what they do. The first that fits is said. */
const PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^yes, use the (?:\d+ )?side views?\b/, "Adds these pictures to your film. You can take any of them out later."],
  [/^fix (?:this|these) with the director\b/, "The Director corrects its own writing and asks you again."],
  [/^yes, draw\b/, "Starts drawing these pictures. You can keep working while they are made."],
  [/^yes, /, "Keeps this, and the Director starts on the next part."],
  [/^show me three (?:new )?looks\b/, "The Director writes three new looks and draws pictures of them. You keep the look you have until you choose another."],
  [/^choose [a-c]\b/, "Makes this your film's look. Everything after it follows it."],
  [/^draw \d+ more like it\b/, "Draws new versions of this same picture. You keep the ones you like."],
  [/^open (?:story|look|references|cast and places|board|shot list|still|stills|motion|edit)\b/, "Takes you to that step."],
  [/^show \d+ earlier\b/, "Shows older messages."],
];

const plain = (label: string) => label.replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}+]+|[^\p{L}\p{N}….!?↑]+$/gu, "").trim().toLowerCase();
/** What a control with these words does, or null when nothing is said about it. */
export function tipFor(label: string | null | undefined): string | null {
  const whole = plain(label ?? ""), first = plain((label ?? "").split(" · ")[0]);
  if (!whole || whole.length > 160) return null;
  return TIPS[whole] ?? TIPS[first] ?? PATTERNS.find(([words]) => words.test(whole))?.[1] ?? null;
}
export const TIP_LABELS: readonly string[] = Object.freeze(Object.keys(TIPS));
