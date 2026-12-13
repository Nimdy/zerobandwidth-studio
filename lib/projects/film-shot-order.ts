/**
 * ONE ORDER (spec §9.4 "Two orders drift", P1). A Film board's panels stand in the accepted plan's order: approval,
 * build and refresh all refuse a Film board whose panels leave the plan's frame order (`filmBoardTimingErrors`). The
 * Shots built from them keep their own order, `Shot.index`, and the two drifted apart: a Shot built later (a rebuilt
 * panel, a slot the plan added) took the end of the film, and a hand reorder of the Shots moved nothing on the board.
 *
 * So on a Film board the plan's order is the Shots' order too, read here from the board: a built Film Shot's place is
 * its panel's place among the board's Film panels. A Shot with no Film panel (made by hand, or left behind when the
 * plan moved past its panel) has no place in the plan and keeps its own. Two readers, both pure:
 *
 *   `filmShotInsertion`  where Build puts a new Film Shot: right after the nearest Shot built from an earlier panel,
 *                        else right before the nearest built from a later one, else at the end (`addShot`).
 *   `filmShotOrderDrift` how the Shots' order differs from the plan's, and the order that would fix it, which the
 *                        refresh reports and never applies: a reorder is the artist's, through its own fenced path.
 *
 * Browser-safe: no store, no hashing.
 */
import { parseFilmPanelMetadata } from "./film-board-types";

export interface FilmOrderPanel { readonly id: string; readonly order: number; readonly film?: unknown }
export interface FilmOrderShot { readonly id: string; readonly index: number; readonly label?: string; readonly storyboardPanelId?: string | null }

/** Each Film panel's place in the plan: its rank among the board's Film panels, in board order. */
function planRanks(panels: readonly FilmOrderPanel[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const panel of [...panels].sort((a, b) => a.order - b.order)) if (parseFilmPanelMetadata(panel.film)) ranks.set(panel.id, ranks.size);
  return ranks;
}
const byIndex = <S extends FilmOrderShot>(shots: readonly S[]) => [...shots].sort((a, b) => a.index - b.index);

/**
 * WHERE BUILD PUTS A NEW FILM SHOT, as an index: the Shots at or after it move up one (`shift`), so no two share an
 * index and every other Shot keeps its order. Null when the panel is not a Film panel of this board.
 */
export function filmShotInsertion(panels: readonly FilmOrderPanel[], shots: readonly FilmOrderShot[], panelId: string): { readonly index: number; readonly shift: boolean } | null {
  const ranks = planRanks(panels), rank = ranks.get(panelId);
  if (rank === undefined) return null;
  const end = shots.reduce((max, shot) => Math.max(max, shot.index), 0) + 1;
  let before: FilmOrderShot | null = null, after: FilmOrderShot | null = null;
  for (const shot of shots) {
    const at = shot.storyboardPanelId ? ranks.get(shot.storyboardPanelId) : undefined;
    if (at === undefined || at === rank) continue;
    const beforeRank = before?.storyboardPanelId ? ranks.get(before.storyboardPanelId)! : -1;
    const afterRank = after?.storyboardPanelId ? ranks.get(after.storyboardPanelId)! : Infinity;
    if (at < rank && at > beforeRank) before = shot;
    if (at > rank && at < afterRank) after = shot;
  }
  const index = before ? before.index + 1 : after ? after.index : end;
  return { index, shift: index < end && shots.some((shot) => shot.index === index) };
}

export interface FilmShotOrderDrift {
  /** Every built Film Shot already plays in the plan's order. */
  readonly inOrder: boolean;
  /** The Shots by `index` now. */
  readonly current: readonly string[];
  /** The order a fix would give: the Film Shots in the plan's order, in the places Film Shots hold now; every other Shot where it is. */
  readonly proposed: readonly string[];
  /** Each Shot whose place would change, 1-based, so the artist can read the fix before anything moves. */
  readonly moves: readonly { readonly shotId: string; readonly label: string; readonly from: number; readonly to: number }[];
}

/** How a Film project's Shots stand against its plan; null when no built Shot has a Film panel to follow. */
export function filmShotOrderDrift(panels: readonly FilmOrderPanel[], shots: readonly FilmOrderShot[]): FilmShotOrderDrift | null {
  const ranks = planRanks(panels), current = byIndex(shots);
  const placed = (shot: FilmOrderShot) => shot.storyboardPanelId ? ranks.get(shot.storyboardPanelId) : undefined;
  const film = current.filter((shot) => placed(shot) !== undefined);
  if (!film.length) return null;
  const planned = [...film].sort((a, b) => placed(a)! - placed(b)!);
  let next = 0;
  const proposed = current.map((shot) => placed(shot) === undefined ? shot : planned[next++]);
  const moves = proposed.flatMap((shot, to) => {
    const from = current.indexOf(shot);
    return from === to ? [] : [{ shotId: shot.id, label: shot.label || `Shot ${shot.index}`, from: from + 1, to: to + 1 }];
  });
  return { inOrder: moves.length === 0, current: current.map((shot) => shot.id), proposed: proposed.map((shot) => shot.id), moves };
}

/** The refresh's report of a drift, in the artist's words: what plays out of order and where the plan puts it. Nothing moved. */
export function filmShotOrderDriftLines(drift: FilmShotOrderDrift | null | undefined): string[] {
  if (!drift || drift.inOrder) return [];
  const count = drift.moves.length, shown = drift.moves.slice(0, 4);
  const places = shown.map((move) => `“${move.label}” is shot ${move.to} (now ${move.from})`).join(", ");
  return [`${count} Shot${count === 1 ? " plays" : "s play"} out of the plan's order. Nothing was moved. In the plan's order ${places}${count > shown.length ? `, and ${count - shown.length} more` : ""}.`];
}

/**
 * WHAT A FILM'S BUILT SHOTS NEED TO FOLLOW THE PLAN (P3): the drift above, the Shots whose plan shot left the plan (a
 * Film Shot with no Film panel on the board any more, e.g. after a plan draft took it out), and the Shots whose plan
 * address (`Shot.film`) is older than their panel's (after a plan draft moved or re-timed it). The fix is one Shot order
 * proposal ("follow-plan"), reviewed and accepted by the artist; nothing here moves or writes anything. Null on a board
 * that is not a Film's.
 */
export interface FilmShotsFollowPlan {
  readonly drift: FilmShotOrderDrift | null;
  /** Film Shots no longer in the plan: the proposal takes them out of the film, into the bin, media kept. */
  readonly leaving: readonly { readonly shotId: string; readonly label: string }[];
  /** Film Shots whose plan address the proposal brings up to date from their panel. */
  readonly stale: readonly string[];
  readonly needed: boolean;
}
export function filmShotsFollowPlan(panels: readonly FilmOrderPanel[], shots: readonly (FilmOrderShot & { readonly film?: unknown })[]): FilmShotsFollowPlan | null {
  const film = new Map(panels.flatMap((panel) => { const metadata = parseFilmPanelMetadata(panel.film); return metadata ? [[panel.id, metadata] as const] : []; }));
  if (!film.size) return null;
  const drift = filmShotOrderDrift(panels, shots);
  const leaving = byIndex(shots).filter((shot) => parseFilmPanelMetadata(shot.film) && !(shot.storyboardPanelId && film.has(shot.storyboardPanelId)))
    .map((shot) => ({ shotId: shot.id, label: shot.label || `Shot ${shot.index}` }));
  const stale = byIndex(shots).filter((shot) => shot.storyboardPanelId && film.has(shot.storyboardPanelId) && canonical(film.get(shot.storyboardPanelId)) !== canonical(parseFilmPanelMetadata(shot.film) ?? null)).map((shot) => shot.id);
  return { drift, leaving, stale, needed: (!!drift && !drift.inOrder) || leaving.length > 0 || stale.length > 0 };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** The refresh's words for what still stands between the Shots and the plan, and where its fix waits. */
export function filmShotsFollowPlanLines(follow: FilmShotsFollowPlan | null | undefined, offered: boolean): string[] {
  if (!follow?.needed) return [];
  const lines = [...filmShotOrderDriftLines(follow.drift)];
  if (follow.leaving.length) lines.push(`${follow.leaving.length === 1 ? `“${follow.leaving[0].label}” is` : `${follow.leaving.length} Shots are`} no longer in the plan; ${follow.leaving.length === 1 ? "it stays" : "they stay"} on Still, Motion and Edit until the fix takes ${follow.leaving.length === 1 ? "it" : "them"} out of the film, into the bin, media kept.`);
  if (offered) lines.push("The fix waits as one Shot order proposal: review and accept it on Board.");
  return lines;
}
