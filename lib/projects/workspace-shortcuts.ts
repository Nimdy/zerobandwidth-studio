/**
 * THE KEYS, IN ONE TABLE (spec §5.1, P5). Every key the artist workspace answers is a row here: the `?` overlay lists them
 * from this table, and the workspace, the Edit surface and Editor mode each act only on the rows of the scopes they own,
 * read through `shortcutFor`. No key means two things: `shortcutConflicts` holds that no two rows share a key in scopes
 * that are ever live together (tests/workspace-shortcuts.test.mjs). Stage keys and Editor mode's lens keys share digits
 * on purpose and are never live together: while Editor mode is open, 4–7 choose its lens.
 *
 * Two rules from the spec hold for every row. No key acts while the artist is typing (`shortcutTyping`). No key queues GPU
 * work: a key at most opens something whose labelled button is the press.
 */

/** Where a row is live. `stages`: the workspace with Editor mode closed. `layer`: Editor mode open. `workspace`: both.
 *  `cut`: wherever the cut is on screen (the Edit stage's sequence, or Editor mode). */
export type ShortcutScope = "stages" | "layer" | "workspace" | "cut";
/** The scope sets that are ever live together. */
export const SHORTCUT_CONTEXTS: readonly (readonly ShortcutScope[])[] = [
  ["stages", "workspace"],
  ["stages", "workspace", "cut"],
  ["layer", "workspace", "cut"],
  ["layer", "workspace"],
];

export type ShortcutGroup = "Stages and panels" | "Editor mode" | "Playback" | "Marks" | "Tools" | "Edits" | "View";

export type ShortcutAction =
  | "stage-brief" | "stage-look" | "stage-references" | "stage-board" | "stage-still" | "stage-motion" | "stage-edit"
  | "director" | "header" | "help" | "editor-open" | "escape"
  | "lens-board" | "lens-still" | "lens-motion" | "lens-edit"
  | "take-previous" | "take-next" | "compare" | "new-take" | "match-frame"
  | "play" | "shuttle-back" | "shuttle-stop" | "shuttle-forward"
  | "frame-back" | "frame-forward" | "second-back" | "second-forward" | "cut-previous" | "cut-next"
  | "mark-in" | "mark-out" | "mark-clip" | "marks-clear"
  | "tool-select" | "tool-blade" | "tool-ripple" | "tool-roll" | "tool-slip" | "tool-slide" | "tool-position"
  | "insert" | "overwrite" | "split" | "lift" | "ripple-delete" | "undo" | "redo"
  | "snap" | "link" | "zoom-in" | "zoom-out" | "zoom-fit";

export interface ShortcutChord {
  readonly key: string;
  /** ⌘ on a Mac, Ctrl elsewhere. */
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}
export interface Shortcut {
  readonly action: ShortcutAction;
  readonly scope: ShortcutScope;
  readonly group: ShortcutGroup;
  /** What the overlay prints, e.g. "Shift+←". */
  readonly keys: string;
  readonly label: string;
  readonly chords: readonly ShortcutChord[];
}

const row = (action: ShortcutAction, scope: ShortcutScope, group: ShortcutGroup, keys: string, label: string, ...chords: ShortcutChord[]): Shortcut =>
  Object.freeze({ action, scope, group, keys, label, chords: Object.freeze(chords.map(chord => Object.freeze(chord))) });

export const SHORTCUTS: readonly Shortcut[] = Object.freeze([
  row("stage-brief", "stages", "Stages and panels", "1", "Brief", { key: "1" }),
  row("stage-look", "stages", "Stages and panels", "2", "Look", { key: "2" }),
  row("stage-references", "stages", "Stages and panels", "3", "References", { key: "3" }),
  row("stage-board", "stages", "Stages and panels", "4", "Board", { key: "4" }),
  row("stage-still", "stages", "Stages and panels", "5", "Still", { key: "5" }),
  row("stage-motion", "stages", "Stages and panels", "6", "Motion", { key: "6" }),
  row("stage-edit", "stages", "Stages and panels", "7", "Edit", { key: "7" }),
  row("director", "workspace", "Stages and panels", "\\", "Show or hide the Director", { key: "\\" }),
  /* The project header folds into one slim bar, or opens again (owner, 2026-11-22). Not in Editor mode, which covers it. */
  row("header", "stages", "Stages and panels", "H", "Fold the project header into one slim bar, or open it again", { key: "h" }),
  row("help", "workspace", "Stages and panels", "?", "This list", { key: "?" }),
  row("editor-open", "stages", "Editor mode", "E", "Open the film in Editor mode (Still, Motion and Edit)", { key: "e" }),
  row("escape", "workspace", "Editor mode", "Esc", "Close this list, clear the selection, then close Editor mode", { key: "Escape" }),
  row("lens-board", "layer", "Editor mode", "4", "Board lens: the shot's sketch and words", { key: "4" }),
  row("lens-still", "layer", "Editor mode", "5", "Still lens: the shot's still takes", { key: "5" }),
  row("lens-motion", "layer", "Editor mode", "6", "Motion lens: the shot's clip takes", { key: "6" }),
  row("lens-edit", "layer", "Editor mode", "7", "Edit: back to the whole film and its cut", { key: "7" }),
  /* P9, spec §3 and §6.3: the take in front of Compare, Compare's view, a new take's popover and match frame. M (marker)
     has no row: the cut has no markers to set. */
  row("take-previous", "layer", "Editor mode", "[", "The shot's previous (older) take in Compare", { key: "[" }),
  row("take-next", "layer", "Editor mode", "]", "The shot's next (newer) take in Compare", { key: "]" }),
  row("compare", "layer", "Editor mode", "C", "Compare the shot's takes: two-up, then wipe, then onion", { key: "c" }),
  row("new-take", "layer", "Editor mode", "G", "New take…: opens the shot's new-take popover in the cut, with its cost; its button is the press", { key: "g" }),
  row("match-frame", "layer", "Editor mode", "F", "Match frame: the take under the cut's playhead, in Compare at that frame", { key: "f" }),
  row("play", "cut", "Playback", "Space", "Play or pause the cut", { key: " " }),
  row("shuttle-back", "cut", "Playback", "J", "Shuttle back (K with J steps one frame back)", { key: "j" }),
  row("shuttle-stop", "cut", "Playback", "K", "Stop", { key: "k" }),
  row("shuttle-forward", "cut", "Playback", "L", "Play forward (K with L steps one frame on)", { key: "l" }),
  row("frame-back", "cut", "Playback", "←", "One frame back", { key: "ArrowLeft" }),
  row("frame-forward", "cut", "Playback", "→", "One frame on", { key: "ArrowRight" }),
  row("second-back", "cut", "Playback", "Shift+←", "One second back", { key: "ArrowLeft", shift: true }),
  row("second-forward", "cut", "Playback", "Shift+→", "One second on", { key: "ArrowRight", shift: true }),
  row("cut-previous", "cut", "Playback", "↑", "Previous cut", { key: "ArrowUp" }),
  row("cut-next", "cut", "Playback", "↓", "Next cut", { key: "ArrowDown" }),
  row("mark-in", "cut", "Marks", "I", "Mark In at the playhead", { key: "i" }),
  row("mark-out", "cut", "Marks", "O", "Mark Out at the playhead", { key: "o" }),
  row("mark-clip", "cut", "Marks", "X", "Mark the clip under the playhead", { key: "x" }),
  row("marks-clear", "cut", "Marks", "Alt+X", "Clear the marks", { key: "x", alt: true }),
  row("tool-select", "cut", "Tools", "V", "Select: edges ripple on the picture track, a cut rolls, the body moves", { key: "v" }),
  row("tool-blade", "cut", "Tools", "B", "Blade: click a clip to cut it", { key: "b" }),
  row("tool-ripple", "cut", "Tools", "R", "Ripple: an edge trims and everything after it follows", { key: "r" }),
  row("tool-roll", "cut", "Tools", "N", "Roll: move a cut between two clips", { key: "n" }),
  row("tool-slip", "cut", "Tools", "Y", "Slip: another stretch of the same take, same place", { key: "y" }),
  row("tool-slide", "cut", "Tools", "U", "Slide: move a clip; its neighbours give or take", { key: "u" }),
  row("tool-position", "cut", "Tools", "P", "Position: free placement, refused where clips would collide", { key: "p" }),
  row("insert", "cut", "Edits", ",", "Insert the chosen source at the playhead (what follows moves on)", { key: "," }),
  row("overwrite", "cut", "Edits", ".", "Overwrite at the playhead with the chosen source", { key: "." }),
  row("split", "cut", "Edits", "⌘K", "Split the selected clip at the playhead", { key: "k", mod: true }),
  row("lift", "cut", "Edits", "Delete", "Lift the selected clip, leaving a gap", { key: "Delete" }, { key: "Backspace" }),
  row("ripple-delete", "cut", "Edits", "Shift+Delete", "Ripple delete: lift and close the gap", { key: "Delete", shift: true }, { key: "Backspace", shift: true }),
  row("undo", "cut", "Edits", "⌘Z", "Undo the last saved edit", { key: "z", mod: true }),
  row("redo", "cut", "Edits", "⇧⌘Z", "Redo", { key: "z", mod: true, shift: true }),
  row("snap", "cut", "View", "S", "Snap to cuts, the playhead and beats", { key: "s" }),
  row("link", "cut", "View", "⌘L", "Link or unlink picture and sound (unlinked trims make J and L cuts)", { key: "l", mod: true }),
  row("zoom-in", "cut", "View", "=", "Zoom in", { key: "=" }, { key: "+" }),
  row("zoom-out", "cut", "View", "−", "Zoom out", { key: "-" }),
  row("zoom-fit", "cut", "View", "⌘0", "Fit the whole cut", { key: "0", mod: true }),
]);

export interface ShortcutEvent {
  readonly key: string;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
}
/** Shift is part of the character for these keys, so it is not read as a modifier. */
const SHIFTED = new Set(["?", "+"]);
function matches(chord: ShortcutChord, event: ShortcutEvent): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key !== chord.key) return false;
  if (!!chord.mod !== !!(event.metaKey || event.ctrlKey) || !!chord.alt !== !!event.altKey) return false;
  return SHIFTED.has(chord.key) || !!chord.shift === !!event.shiftKey;
}
/** The one row this key means where `scopes` are live, or null. */
export function shortcutFor(event: ShortcutEvent, scopes: readonly ShortcutScope[]): Shortcut | null {
  return SHORTCUTS.find(entry => scopes.includes(entry.scope) && entry.chords.some(chord => matches(chord, event))) ?? null;
}
/** The scopes live now: Editor mode open or not, and whether the cut is on screen. */
export function shortcutScopes(input: { readonly layer: boolean; readonly cut: boolean }): ShortcutScope[] {
  return [input.layer ? "layer" : "stages", "workspace", ...(input.cut ? ["cut" as const] : [])];
}
/** Every pair of rows that answer the same key in scopes live together: none, or a key means two things. */
export function shortcutConflicts(table: readonly Shortcut[] = SHORTCUTS): string[] {
  const conflicts: string[] = [];
  const signature = (chord: ShortcutChord) => `${chord.mod ? "mod+" : ""}${chord.alt ? "alt+" : ""}${chord.shift && !SHIFTED.has(chord.key) ? "shift+" : ""}${chord.key}`;
  for (let a = 0; a < table.length; a++) for (let b = a + 1; b < table.length; b++) {
    const together = SHORTCUT_CONTEXTS.some(context => context.includes(table[a].scope) && context.includes(table[b].scope));
    const shared = table[a].chords.map(signature).filter(key => table[b].chords.map(signature).includes(key));
    if (together && shared.length) conflicts.push(`${shared.join(", ")}: ${table[a].action} and ${table[b].action}`);
  }
  return conflicts;
}
/** No key acts while the artist is typing, or inside a dialog other than the editor's own layer. */
export function shortcutTyping(target: EventTarget | null): boolean {
  const element = target as (Partial<HTMLElement> & { isContentEditable?: boolean }) | null;
  if (!element) return false;
  if (element.isContentEditable || (typeof element.tagName === "string" && ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName.toUpperCase()))) return true;
  return typeof element.closest === "function" && !!element.closest("input, textarea, select, [contenteditable='true']");
}
