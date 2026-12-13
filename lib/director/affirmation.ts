/**
 * DOES A TYPED MESSAGE ACCEPT THE CARD ON SCREEN? (#156) Fixed words, no brain:
 * a yes that the artist can read without a model between them and the write.
 * Anything negated, hedged or asking for something else is a note, never an
 * accept. It only ever accepts a planning card with one CPU action; no typed
 * text reaches a render.
 */
const YES = /^\s*(?:yes|yeah|yep|yup|ok(?:ay)?|sure|accept(?:ed)?(?: it| this| that)?|use (?:it|this|that)(?: one)?|do it|go(?: ahead)?|sounds good|looks good|that(?:'s| is) (?:it|right|good)|perfect|great)\b[\s.!,]*(?:please|thanks|thank you)?[\s.!]*$/i;
const HEDGE = /\b(?:no|not|don'?t|do not|never|wait|later|instead|but|except|change|another|different|rather|hold on|stop)\b/i;

export function directorAffirmation(text: string): boolean {
  const words = text.trim();
  if (!words || words.length > 60) return false;
  return YES.test(words) && !HEDGE.test(words);
}
