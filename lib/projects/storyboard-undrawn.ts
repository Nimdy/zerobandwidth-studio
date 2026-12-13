import type { StoryboardPanelV1 } from "./storyboard-board-types";

/**
 * EVERY PANEL IS DRAWN BEFORE THE BOARD IS APPROVED OR BUILT (owner, 2026-12-08, paraphrased: it should never
 * have let the sketches be skipped). A Film board went from its shot lists to approval and build with all 25 panels reading "no sketch
 * yet": approval bound the words and the build turned them into Shots, and nothing on the path asked for the drawings.
 * The board is where the artist sees the film before any still is drawn, so a panel with no sketch, or one whose sketch
 * is still being drawn, holds the approval and the build. A sketch drawn from older words still counts as drawn: the
 * board already marks it stale, and redrawing it is the artist's choice.
 *
 * Pure and browser-safe: the store, the build and the Film card read the same rule.
 */
export function storyboardUndrawnPanels(panels: readonly Pick<StoryboardPanelV1, "id" | "order" | "beat" | "art" | "artRunId">[]) {
  return panels.filter((panel) => !panel.art || (panel.artRunId ?? null) !== null);
}

/** The refusal for a board with undrawn panels, naming up to three of them in board order; null when every panel is drawn. */
export function storyboardUndrawnRefusal(
  panels: readonly Pick<StoryboardPanelV1, "id" | "order" | "beat" | "art" | "artRunId">[],
  verb: "approved" | "built",
): string | null {
  const undrawn = [...storyboardUndrawnPanels(panels)].sort((a, b) => a.order - b.order);
  if (undrawn.length === 0) return null;
  const drawing = undrawn.filter((panel) => (panel.artRunId ?? null) !== null).length;
  const named = undrawn.slice(0, 3).map((panel) => `#${panel.order + 1} ${panel.beat.trim() || "untitled"}`).join(", ");
  const more = undrawn.length > 3 ? ` and ${undrawn.length - 3} more` : "";
  const state = drawing === undrawn.length ? "still being drawn" : drawing > 0 ? `not drawn yet (${drawing} drawing now)` : "not drawn yet";
  return `${undrawn.length} of ${panels.length} panel${panels.length === 1 ? "" : "s"} ${undrawn.length === 1 ? "is" : "are"} ${state}: ${named}${more}. `
    + `Every panel is sketched before the board is ${verb}: draw the sketches on the board first.`;
}
