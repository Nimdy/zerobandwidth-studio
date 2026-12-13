import { targetOwnsKey, type VizKeyTarget } from "@/lib/lab/viz/viz-keys";
import type { LabTakeDensity } from "@/lib/lab/lab-take-layout";

/**
 * THE TAKE BROWSER'S KEYS (pure, client-safe).
 *
 *   /            focus the search           Esc     close Quick look, clear the selection, close the inspector
 *   arrows       move one tile or row       Shift+arrows  extend the selection
 *   PgUp PgDn    one screen                 Home End      the first / last take (Home also merges new takes)
 *   [ ]          the day before / after     Enter   open in the inspector (picker: choose)
 *   Space        Quick look                 x       select or unselect
 *   s            star or unstar             t n     the inspector's tags / note
 *   c            Compare the selection      v       open in Visualize       o   the receipt
 *   , .          scrub the tile's frames    1 2 3 4 density S M L List    ?   this sheet
 *   Delete ⌫     the delete dialog for the selection, or the focused take (it only ASKS: nothing moves
 *                until its button is pressed)
 *   Quick look:  ← → the next take, , . a frame, K play or pause, F Fit or 1:1, Space/Esc close
 *
 * A focused control keeps the keys it answers to (`targetOwnsKey`, Visualize's
 * own rule): a text field keeps every key, and a button, a link, a radio or a
 * tab keeps Space, Enter and the arrows. Anything with Ctrl, Meta or Alt is the
 * browser's (and ⌘K stays the global palette). In the picker s, t, n, c, v and
 * o are off. NO KEY ADMITS GPU WORK: Reproduce, New seed, Use as input,
 * Animate, Upscale, Video → Video and a ladder are buttons only, and
 * tests/lab-take-keys.test.mjs enumerates every key on every surface to hold it.
 */

export type LabTakeKeySurface = "browser" | "picker" | "quicklook";

export type LabTakeKeyAction =
  | { readonly kind: "focus-search" }
  | { readonly kind: "escape" }
  | { readonly kind: "move"; readonly dx: -1 | 0 | 1; readonly dy: -1 | 0 | 1; readonly extend: boolean }
  | { readonly kind: "page"; readonly direction: 1 | -1 }
  | { readonly kind: "edge"; readonly to: "home" | "end" }
  | { readonly kind: "day"; readonly direction: 1 | -1 }
  | { readonly kind: "open" }
  | { readonly kind: "quick-look" }
  | { readonly kind: "toggle-select" }
  | { readonly kind: "star" }
  | { readonly kind: "tag" }
  | { readonly kind: "note" }
  | { readonly kind: "compare" }
  | { readonly kind: "visualize" }
  | { readonly kind: "receipt" }
  | { readonly kind: "scrub"; readonly direction: 1 | -1 }
  | { readonly kind: "play" }
  | { readonly kind: "fit" }
  | { readonly kind: "neighbour"; readonly direction: 1 | -1 }
  | { readonly kind: "close" }
  | { readonly kind: "density"; readonly density: LabTakeDensity }
  | { readonly kind: "delete" }
  | { readonly kind: "help" };

export interface LabTakeKeyEvent {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly target: VizKeyTarget | null;
}

const ARROWS: Readonly<Record<string, readonly [-1 | 0 | 1, -1 | 0 | 1]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};
const DENSITY: Readonly<Record<string, LabTakeDensity>> = { "1": "S", "2": "M", "3": "L", "4": "List" };
/* The keys the picker leaves alone: curation and hand-offs belong to the library. */
const LIBRARY_ONLY = new Set(["star", "tag", "note", "compare", "visualize", "receipt", "delete"]);

export function labTakeKeyAction(event: LabTakeKeyEvent, surface: LabTakeKeySurface): LabTakeKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (targetOwnsKey(event.target, event.key)) return null;
  const key = event.key;
  if (surface === "quicklook") {
    if (key === " " || key === "Spacebar" || key === "Escape") return { kind: "close" };
    if (key === "ArrowLeft" || key === "ArrowRight") return { kind: "neighbour", direction: key === "ArrowRight" ? 1 : -1 };
    if (key === "," || key === ".") return { kind: "scrub", direction: key === "." ? 1 : -1 };
    if (key === "k" || key === "K") return { kind: "play" };
    if (key === "f" || key === "F") return { kind: "fit" };
    if (key === "Enter") return { kind: "open" };
    return null;
  }
  const action = browserAction(event);
  if (action && surface === "picker" && LIBRARY_ONLY.has(action.kind)) return null;
  return action;
}

function browserAction(event: LabTakeKeyEvent): LabTakeKeyAction | null {
  const key = event.key;
  const arrow = ARROWS[key];
  if (arrow) return { kind: "move", dx: arrow[0], dy: arrow[1], extend: Boolean(event.shiftKey) };
  switch (key) {
    case "/": return { kind: "focus-search" };
    case "Escape": return { kind: "escape" };
    case "PageUp": return { kind: "page", direction: -1 };
    case "PageDown": return { kind: "page", direction: 1 };
    case "Home": return { kind: "edge", to: "home" };
    case "End": return { kind: "edge", to: "end" };
    case "[": return { kind: "day", direction: -1 };
    case "]": return { kind: "day", direction: 1 };
    case "Enter": return { kind: "open" };
    case " ":
    case "Spacebar": return { kind: "quick-look" };
    case ",": return { kind: "scrub", direction: -1 };
    case ".": return { kind: "scrub", direction: 1 };
    case "?": return { kind: "help" };
    case "Delete":
    case "Backspace": return { kind: "delete" };
    default: break;
  }
  if (DENSITY[key]) return { kind: "density", density: DENSITY[key] };
  switch (key.toLowerCase()) {
    case "x": return { kind: "toggle-select" };
    case "s": return { kind: "star" };
    case "t": return { kind: "tag" };
    case "n": return { kind: "note" };
    case "c": return { kind: "compare" };
    case "v": return { kind: "visualize" };
    case "o": return { kind: "receipt" };
    default: return null;
  }
}

/** Every key the sheet lists, in its order, with what it does: `?` draws this. */
export const LAB_TAKE_KEY_SHEET: readonly { readonly keys: string; readonly does: string; readonly picker: boolean }[] = Object.freeze([
  { keys: "/", does: "focus the search", picker: true },
  { keys: "Esc", does: "close Quick look, then clear the selection, then close the inspector", picker: true },
  { keys: "← → ↑ ↓", does: "move one tile (List: one row)", picker: true },
  { keys: "Shift + arrows", does: "extend the selection", picker: true },
  { keys: "PgUp PgDn", does: "one screen", picker: true },
  { keys: "Home End", does: "the first / last take of the whole result (Home also shows new takes)", picker: true },
  { keys: "[ ]", does: "the day before / after", picker: true },
  { keys: "Enter", does: "open in the inspector (in a picker: choose)", picker: true },
  { keys: "Space", does: "Quick look", picker: true },
  { keys: "x", does: "select or unselect the focused take", picker: true },
  { keys: "s", does: "star or unstar the focused take, or the selection", picker: false },
  { keys: "t  n", does: "the inspector's tags / note", picker: false },
  { keys: "c", does: "Compare the selection (2–4), or the focused take with its parent", picker: false },
  { keys: "v", does: "open the focused finished clip in Visualize", picker: false },
  { keys: "o", does: "the receipt, in a new tab", picker: false },
  { keys: "Delete ⌫", does: "ask to delete the selection, or the focused take (in the Trash: delete permanently); nothing moves until you confirm", picker: false },
  { keys: ", .", does: "scrub the focused tile's frames (Quick look: one frame)", picker: true },
  { keys: "K  F", does: "Quick look: play or pause, Fit or 1:1", picker: true },
  { keys: "1 2 3 4", does: "density S, M, L, List", picker: true },
  { keys: "?", does: "this sheet", picker: true },
]);
