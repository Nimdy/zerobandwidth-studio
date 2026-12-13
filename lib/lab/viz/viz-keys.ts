/**
 * THE VISUALIZE TAB'S KEYS (pure, client-safe).
 *
 *   Space        play or pause the one clock
 *   ← →          a frame (PLAY) or a second of compute (MAKE); with Shift a
 *                latent group or a beat
 *   R            replay the make
 *   1–5          jump to a beat
 *   F            full screen
 *   T            (Film mode only) pull the thread from the frame on screen
 *   U            (Film mode only) open the unmade on the shot on screen
 *
 * A focused control keeps the keys it answers to itself (review, 2026-09-27:
 * Space on a focused "Save frame" toggled the clock instead of pressing the
 * button, and the arrows on the view radios stepped the clock instead of
 * moving the selection). A text field, a select or anything editable keeps
 * every key; a button, a link, a summary, a radio, a tab, a checkbox, a
 * switch, a slider or a menu item keeps Space, Enter and the arrows, and the
 * tab still answers R, F and 1–5 there. Anything with a modifier is the
 * browser's.
 */

export type VizKeyAction =
  | { readonly kind: "toggle" }
  | { readonly kind: "step"; readonly direction: 1 | -1; readonly big: boolean }
  | { readonly kind: "replay" }
  | { readonly kind: "fullscreen" }
  | { readonly kind: "beat"; readonly index: number };

export interface VizKeyTarget {
  readonly tagName: string;
  /** The element's `role` attribute, when it has one. */
  readonly role?: string | null;
  readonly isContentEditable?: boolean;
}

export interface VizKeyEvent {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly target: VizKeyTarget | null;
}

const TEXT_ENTRY = /^(INPUT|TEXTAREA|SELECT)$/;
const PRESSABLE_TAG = /^(BUTTON|A|SUMMARY)$/;
const PRESSABLE_ROLE = /^(button|link|radio|tab|checkbox|switch|slider|menuitem|menuitemradio|menuitemcheckbox|option|spinbutton)$/;
const CONTROL_KEYS = new Set([" ", "Spacebar", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** True when the focused element answers this key itself, so the tab must leave it alone. */
export function targetOwnsKey(target: VizKeyTarget | null, key: string): boolean {
  if (!target) return false;
  if (TEXT_ENTRY.test(target.tagName.toUpperCase()) || target.isContentEditable) return true;
  const pressable = PRESSABLE_TAG.test(target.tagName.toUpperCase()) || PRESSABLE_ROLE.test((target.role ?? "").toLowerCase());
  return pressable && CONTROL_KEYS.has(key);
}

/** What a key does to the one clock, or null when the key is not the tab's to take. */
export function vizKeyAction(event: VizKeyEvent): VizKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (targetOwnsKey(event.target, event.key)) return null;
  const key = event.key;
  if (key === " " || key === "Spacebar") return { kind: "toggle" };
  if (key === "ArrowRight" || key === "ArrowLeft") return { kind: "step", direction: key === "ArrowRight" ? 1 : -1, big: Boolean(event.shiftKey) };
  if (key === "r" || key === "R") return { kind: "replay" };
  if (key === "f" || key === "F") return { kind: "fullscreen" };
  if (/^[1-5]$/.test(key)) return { kind: "beat", index: Number(key) - 1 };
  return null;
}

/**
 * T PULLS THE THREAD (Film mode, Visualize v2 row 5). Not one of the clock's
 * keys, so `vizKeyAction` never answers it and the take view is untouched; a
 * text field keeps it like every key, a focused button leaves it to the tab
 * like R, and a modifier leaves it to the browser.
 */
export function isFilmThreadKey(event: VizKeyEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key !== "t" && event.key !== "T") return false;
  return !targetOwnsKey(event.target, event.key);
}

/**
 * U OPENS THE UNMADE (Film mode, Visualize v2 row 4), on the shot on screen.
 * Like T: not a clock key, a text field keeps it, a focused button leaves it
 * to the tab, a modifier leaves it to the browser.
 */
export function isFilmUnmadeKey(event: VizKeyEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key !== "u" && event.key !== "U") return false;
  return !targetOwnsKey(event.target, event.key);
}
