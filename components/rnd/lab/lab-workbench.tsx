"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { isLabTerminal, labMediaUrl } from "@/lib/lab/lab-view";
import { LAB_STATUS_TONE } from "@/lib/lab/lab-take-lanes";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { ACCENT_WASH, MEDIA_TILE } from "@/components/ui/primitives";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";
import { LAB_DRAFT_WIDTH, LAB_RAIL_WIDTH, labTheaterOn, setLabLayout, useLabLayout, type LabLayout, type LabRailSize } from "@/components/rnd/lab/use-lab-layout";

/**
 * THE LAB'S VIDEO WORKBENCH (owner, 2026-12-10: "users have to scroll to select new videos... we need to overhaul
 * this"). Image → Video, Text → Video and Video → Video's three panes (Apply an effect, Retake a stretch, Extend a
 * clip) are one layout, written once here instead of four copies of a grid:
 *
 *   DRAFT  the form (numbered steps, Advanced, Render held above the radio bar)
 *   STAGE  the selected take or open job, its player sized to the column so it is seen whole
 *   RAIL   every take of the tool, newest first, as poster tiles; and the Executed Recipe as the rail's second tab
 *
 * From xl the stage and the rail are each one screen tall, measured from where the workbench starts (as the Editor's
 * sequence measures its own top), so at the top of the page the take, its player and every other take are in view
 * with nothing scrolled; each scrolls inside itself, and both are held in view while the page moves, growing to the
 * radio bar once held (the player keeps its first size). The Current Draft
 * grows with the page as it always has (owner, 2026-11-14: scrolling inside it was bad), its Render held above the
 * radio bar. Below xl they stack, and the rail is a filmstrip straight under the stage. Layout only: every form,
 * request and receipt rule is its tool's own.
 */

/** Where the rail's tab is remembered, in this browser only: "takes" (the default) or "recipe". */
export const LAB_RAIL_TAB_KEY = "zb.rnd.lab.rail";
export type LabRailTab = "takes" | "recipe";

export function readLabRailTab(): LabRailTab {
  try {
    return globalThis.localStorage?.getItem(LAB_RAIL_TAB_KEY) === "recipe" ? "recipe" : "takes";
  } catch {
    return "takes";
  }
}

export function rememberLabRailTab(tab: LabRailTab): void {
  try {
    globalThis.localStorage?.setItem(LAB_RAIL_TAB_KEY, tab);
  } catch {
    /* only the convenience is lost */
  }
}

/** The rail's tab, read after mount (the server cannot know this browser's choice) and remembered on each change. */
export function useLabRailTab(): readonly [LabRailTab, (tab: LabRailTab) => void] {
  const [tab, setTab] = useState<LabRailTab>("takes");
  useEffect(() => { setTab(readLabRailTab()); }, []);
  const choose = (next: LabRailTab) => { setTab(next); rememberLabRailTab(next); };
  return [tab, choose] as const;
}

/**
 * Below xl, what a job's card keeps in view beside its wipe: its title line and the wipe's controls above, the transport
 * under it. From xl the stage is a flex column the viewer fills (2026-12-11: the stage never scrolls), so this cap only
 * holds the wipe where the page scrolls.
 */
export const LAB_STAGE_CHROME = "8rem";
/** The wipe's height in the stage: the stage's own height (a size container from xl) less its chrome. Below xl, cqh falls back to the small viewport. */
export const LAB_STAGE_MEDIA_HEIGHT = `max(14rem, calc(100cqh - ${LAB_STAGE_CHROME}))`;

/** The workbench's own column widths when nothing is dragged (the classes below, from xl and from 2xl). */
const DEFAULT_COLUMNS = "xl:grid-cols-[minmax(20rem,23rem)_0.75rem_minmax(0,1fr)_0.75rem_minmax(14rem,17rem)] 2xl:grid-cols-[minmax(22rem,26rem)_0.75rem_minmax(0,1fr)_0.75rem_minmax(16rem,19rem)]";
/** A folded column's strip: room for its name and the button that opens it again. */
const FOLDED = "2.25rem";

/**
 * The grid template from xl for a room that differs from the default (a column folded or dragged), or null for the
 * workbench's own classes. Five tracks: draft, gutter, stage, gutter, rail.
 */
export function labWorkbenchColumns(layout: LabLayout): string | null {
  if (!layout.draftCollapsed && !layout.railCollapsed && layout.draftWidth === null && layout.railWidth === null) return null;
  const draft = layout.draftCollapsed ? FOLDED : layout.draftWidth !== null ? `${layout.draftWidth}px` : "minmax(20rem,23rem)";
  const rail = layout.railCollapsed ? FOLDED : layout.railWidth !== null ? `${layout.railWidth}px` : "minmax(14rem,17rem)";
  return `${draft} 0.75rem minmax(0,1fr) 0.75rem ${rail}`;
}

/**
 * A GUTTER between two columns (from xl): drag it to widen or narrow the Draft or the Rail (remembered, held to a
 * sensible range), double-click it for the default width, and its button folds the column away.
 */
function LabGutter({ side, collapsed, onFold }: { side: "draft" | "rail"; collapsed: boolean; onFold: () => void }) {
  const held = useRef<{ id: number; x: number; width: number } | null>(null);
  const name = side === "draft" ? "Draft" : "Rail";
  const press = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (collapsed || event.button !== 0) return;
    const column = (event.currentTarget.parentElement?.querySelector?.(`[data-lab-column="${side}"]`) as HTMLElement | null) ?? null;
    const width = column?.getBoundingClientRect?.().width ?? 0;
    if (!(width > 0)) return;
    held.current = { id: event.pointerId, x: event.clientX, width };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = held.current;
    if (!drag || drag.id !== event.pointerId) return;
    const delta = event.clientX - drag.x;
    const width = side === "draft" ? drag.width + delta : drag.width - delta;
    const range = side === "draft" ? LAB_DRAFT_WIDTH : LAB_RAIL_WIDTH;
    setLabLayout(side === "draft" ? { draftWidth: Math.min(range.max, Math.max(range.min, width)) } : { railWidth: Math.min(range.max, Math.max(range.min, width)) });
  };
  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (held.current?.id !== event.pointerId) return;
    held.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  return (
    <div
      data-lab-gutter={side}
      role="separator"
      aria-orientation="vertical"
      aria-label={collapsed ? `${name} folded` : `Drag to resize the ${name}; double-click for its default width`}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={() => setLabLayout(side === "draft" ? { draftWidth: null } : { railWidth: null })}
      className={cn("group relative hidden min-h-0 xl:block", collapsed ? "" : "cursor-col-resize")}
    >
      {!collapsed && <span aria-hidden className="absolute inset-y-2 left-1/2 w-px -translate-x-1/2 rounded bg-line/0 transition-colors group-hover:bg-accent/60" />}
      {!collapsed && (
        <button
          type="button"
          aria-label={`Fold the ${name} away`}
          title={`Fold the ${name} away (T folds both: Theater)`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onFold}
          className="focusable absolute left-1/2 top-2 z-10 flex h-6 w-3 -translate-x-1/2 items-center justify-center rounded-sm text-2xs leading-none text-muted opacity-60 hover:bg-panel-2 hover:text-fg hover:opacity-100"
        >
          {side === "draft" ? "‹" : "›"}
        </button>
      )}
    </div>
  );
}

/** A folded column's strip: its name, upright, and a press opens it again. */
function LabFoldedStrip({ side, onOpen }: { side: "draft" | "rail"; onOpen: () => void }) {
  const name = side === "draft" ? "Draft" : "Takes";
  return (
    <button
      type="button"
      data-lab-folded={side}
      aria-label={`Open the ${side === "draft" ? "Draft" : "Rail"} again`}
      title={`Open the ${side === "draft" ? "Draft" : "Rail"} again`}
      onClick={onOpen}
      className="focusable hidden h-full min-h-0 w-full flex-col items-center gap-2 rounded-xl border border-line bg-panel/60 py-3 text-muted hover:border-accent/60 hover:text-accent xl:flex"
    >
      <span aria-hidden className="text-sm leading-none">{side === "draft" ? "›" : "‹"}</span>
      <span className="text-2xs font-semibold uppercase tracking-[0.2em] [writing-mode:vertical-rl]">{name}</span>
    </button>
  );
}

/**
 * The three columns. `draft` is the tool's Current Draft panel; `stage` the selected take; `rail` a LabTakesRail.
 *
 * From xl the workbench is exactly the room left on screen under where it starts (never less than 30rem), and each
 * column scrolls inside itself: the page does not move, so nothing is held, nothing slides under the header and no
 * column is measured against the scroll. The draft's Render is its panel's footer, always at the column's foot. The
 * stage is a flex column the viewer on it fills (`stageMedia`): the picture takes what its tools, its transport and the
 * actions under it leave, so the stage itself never scrolls (owner, 2026-12-11); a take's details are behind its ⓘ.
 * Where the workbench starts is measured once and again only when something above it changes size (the guide closing,
 * the header wrapping), never on scroll. Below xl the columns stack and the page scrolls as any page does.
 *
 * THE ROOM (owner, 2026-12-10): from xl the gutters between the columns drag to resize the Draft and the Rail, and fold
 * either away; Theater (the viewer's button, or T in it) folds both, so the stage takes the width. A folded column stays
 * mounted (its draft is never lost), hidden behind a strip that opens it again. The room is remembered in this browser
 * (use-lab-layout.ts).
 */
export function LabWorkbench({ id, draft, stage, rail }: { id: string; draft: ReactNode; stage: ReactNode; rail: ReactNode }) {
  const element = useRef<HTMLDivElement | null>(null);
  const layout = useLabLayout();
  const columns = labWorkbenchColumns(layout);
  useEffect(() => {
    if (typeof window === "undefined" || !element.current) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const grid = element.current;
      if (!grid) return;
      grid.style.setProperty("--lab-wb-top0", `${Math.round(grid.getBoundingClientRect().top + window.scrollY)}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const page = element.current.closest("main") ?? element.current.parentElement;
    if (page) observer?.observe(page);
    return () => {
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const theater = labTheaterOn(layout);
  /* Theater takes the window's height too: the workbench rises to just under the sticky header and fills to the
     transport; leaving Theater puts the page back where it was. */
  const before = useRef<number | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.scrollTo !== "function" || !element.current) return;
    if (theater) {
      if (!window.matchMedia?.("(min-width: 80rem)").matches) return;
      if (before.current === null) before.current = window.scrollY;
      const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 0;
      window.scrollTo({ top: Math.max(0, element.current.getBoundingClientRect().top + window.scrollY - header - 12), behavior: "instant" as ScrollBehavior });
    } else if (before.current !== null) {
      window.scrollTo({ top: before.current, behavior: "instant" as ScrollBehavior });
      before.current = null;
    }
  }, [theater]);
  return (
    <div
      ref={element}
      data-lab-workbench={id}
      data-lab-theater={theater ? "" : undefined}
      style={columns ? ({ "--lab-wb-cols": columns } as CSSProperties) : undefined}
      className={cn(
        "grid min-w-0 items-start gap-3 xl:gap-0",
        theater
          ? "[--lab-wb-h:max(30rem,calc(100dvh_-_var(--header-h,4rem)_-_var(--transport-h)_-_1.5rem))]"
          : "[--lab-wb-h:max(30rem,calc(100dvh_-_var(--lab-wb-top0,16rem)_-_var(--transport-h)_-_0.75rem))]",
        "xl:h-(--lab-wb-h) xl:items-stretch",
        theater && "xl:mb-(--transport-h)",
        columns ? "xl:grid-cols-(--lab-wb-cols)" : DEFAULT_COLUMNS,
      )}
    >
      {layout.draftCollapsed && <LabFoldedStrip side="draft" onOpen={() => setLabLayout({ draftCollapsed: false })} />}
      <div
        data-lab-column="draft"
        className={cn(
          "min-w-0 xl:min-h-0 xl:[&>[data-workbench-panel]]:h-full xl:[&>[data-workbench-panel]>div]:overflow-y-auto xl:[&>[data-workbench-panel]>div]:overscroll-contain",
          layout.draftCollapsed && "xl:hidden",
        )}
      >
        {draft}
      </div>
      <LabGutter side="draft" collapsed={layout.draftCollapsed} onFold={() => setLabLayout({ draftCollapsed: true })} />
      <div
        data-lab-column="stage"
        className="min-w-0 xl:flex xl:min-h-0 xl:flex-col xl:overflow-y-auto xl:overscroll-contain xl:[container-type:size] xl:[&>*]:min-h-0 xl:[&>*]:flex-1"
      >
        {stage}
      </div>
      <LabGutter side="rail" collapsed={layout.railCollapsed} onFold={() => setLabLayout({ railCollapsed: true })} />
      <div data-lab-column="rail" className={cn("min-w-0 xl:flex xl:min-h-0 xl:flex-col", layout.railCollapsed && "xl:hidden")}>{rail}</div>
      {layout.railCollapsed && <LabFoldedStrip side="rail" onOpen={() => setLabLayout({ railCollapsed: false })} />}
    </div>
  );
}

export interface LabRailItem {
  readonly key: string;
  readonly tile: ReactNode;
  /** What the rail's filter and search read (the take's state, its star, its words); a tile without them always shows. */
  readonly status?: string;
  readonly starred?: boolean;
  readonly words?: string;
}

/** The rail's filter: every take, the finished ones, the starred ones, or the ones that failed or stopped. */
export type LabRailFilter = "all" | "done" | "starred" | "failed";
const DONE = new Set(["succeeded", "completed"]);
const FAILED = new Set(["failed", "stopped", "cancelled", "canceled"]);

/** The takes a filter and a search keep, in their order (pure: the rail's keys step through exactly these). */
export function labRailVisible(items: readonly LabRailItem[], filter: LabRailFilter, search: string): readonly LabRailItem[] {
  const words = search.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === "done" && item.status !== undefined && !DONE.has(item.status)) return false;
    if (filter === "failed" && item.status !== undefined && !FAILED.has(item.status)) return false;
    if (filter === "starred" && item.starred !== true) return false;
    if (words && item.words !== undefined && !item.words.toLowerCase().includes(words)) return false;
    return true;
  });
}

/** How the list lays its tiles at each size: a grid that fits as many as the rail's width allows (from xl), a filmstrip below. */
const SIZE_LIST: Record<LabRailSize, string> = {
  s: "xl:grid-cols-[repeat(auto-fill,minmax(6rem,1fr))]",
  m: "xl:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]",
  l: "xl:grid-cols-1",
};
const SIZE_ITEM: Record<LabRailSize, string> = { s: "w-32", m: "w-44", l: "w-64" };
const SIZE_WORDS: Record<LabRailSize, string> = { s: "S", m: "M", l: "L" };

/**
 * THE TAKES RAIL: every take of the tool as a poster tile, newest first, the selected one lit. A click opens it on
 * the stage; with focus in the rail, ↓/↑ (or J/K, or →/← where it is a filmstrip) step to the next and previous take,
 * Home and End to the ends. `recipe`, when given (a Run-based tool), is the rail's second tab: the Executed Recipe of
 * the take on the stage. The tab chosen is remembered in this browser. Looking changes nothing.
 *
 * Its tools (owner, 2026-12-10): tile size S, M or L (remembered: S fits several small posters across, L one big one),
 * a filter (All, Done, Starred, Failed) and a search over the takes' words, both over the takes already listed (no
 * request); the keys step through what is shown. Hovering a clip's poster scrubs through it (its nine-frame sprite,
 * already held: no request either).
 */
export function LabTakesRail({
  id,
  title,
  items,
  selected,
  onSelect,
  total,
  onBrowseAll,
  browseLabel,
  empty,
  recipe,
  tab,
  onTabChange,
}: {
  id: string;
  title: string;
  items: readonly LabRailItem[];
  selected: string | null;
  onSelect: (key: string) => void;
  /** How many takes the tool has in all, when known (the rail shows the newest). */
  total?: number | null;
  onBrowseAll?: () => void;
  browseLabel?: string;
  empty: ReactNode;
  /** The Executed Recipe of the take on the stage; undefined for a tool with no Run inspector (a job shelf). */
  recipe?: ReactNode;
  tab?: LabRailTab;
  onTabChange?: (tab: LabRailTab) => void;
}) {
  const list = useRef<HTMLUListElement | null>(null);
  const layout = useLabLayout();
  const size = layout.railSize;
  const [filter, setFilter] = useState<LabRailFilter>("all");
  const [search, setSearch] = useState("");
  const withRecipe = recipe !== undefined;
  const showing: LabRailTab = withRecipe ? tab ?? "takes" : "takes";
  const shown = labRailVisible(items, filter, search);
  const narrowed = shown.length !== items.length;
  const offersStar = items.some((item) => item.starred !== undefined);
  const offersWords = items.some((item) => item.words !== undefined);

  /* The selected take is kept in view as the selection moves (a key, a new take, a take opened elsewhere). */
  useEffect(() => {
    if (!selected) return;
    const at = list.current?.querySelector?.(`[data-rail-key="${selected}"]`) as HTMLElement | null | undefined;
    at?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, showing]);

  const step = (event: KeyboardEvent<HTMLUListElement>) => {
    if (shown.length === 0) return;
    const keys = shown.map((item) => item.key);
    const at = selected ? keys.indexOf(selected) : -1;
    const move: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, j: 1, J: 1, ArrowUp: -1, ArrowLeft: -1, k: -1, K: -1 };
    let next: number;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = keys.length - 1;
    else if (move[event.key] !== undefined) next = at < 0 ? 0 : Math.max(0, Math.min(keys.length - 1, at + move[event.key]));
    else return;
    event.preventDefault?.();
    if (keys[next] === selected) return;
    onSelect(keys[next]);
    const button = list.current?.querySelector?.(`[data-rail-key="${keys[next]}"] button`) as HTMLElement | null | undefined;
    button?.focus?.();
  };

  const chip = (on: boolean) => cn("focusable whitespace-nowrap rounded px-1.5 py-0.5 text-2xs", on ? ACCENT_WASH : "text-muted hover:text-fg");
  return (
    <aside aria-label={title} data-lab-rail={id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel/60 xl:h-full xl:min-h-0">
      <header className="flex min-w-0 flex-wrap items-center gap-1 border-b border-line/70 px-2 py-1.5">
        {withRecipe ? (
          <div role="tablist" aria-label={`${title}: takes or recipe`} className="flex min-w-0 items-center gap-0.5">
            {(["takes", "recipe"] as const).map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                id={`${id}-tab-${entry}`}
                aria-selected={showing === entry}
                aria-controls={`${id}-panel`}
                tabIndex={showing === entry ? 0 : -1}
                data-lab-rail-tab={entry}
                onClick={() => onTabChange?.(entry)}
                className={cn("focusable whitespace-nowrap rounded-md px-2 py-0.5 text-meta font-semibold", showing === entry ? ACCENT_WASH : "text-muted hover:text-fg")}
              >
                {entry === "takes" ? <>Takes <span className="font-mono text-2xs font-normal opacity-80">{`${narrowed ? `${shown.length}/` : ""}${total ?? items.length}`}</span></> : "Recipe"}
              </button>
            ))}
          </div>
        ) : (
          <h3 className="min-w-0 truncate px-1 text-meta font-semibold text-fg/90">{title} <span className="font-mono text-2xs font-normal text-muted">{`${narrowed ? `${shown.length}/` : ""}${total ?? items.length}`}</span></h3>
        )}
        {onBrowseAll && showing === "takes" && (
          <button type="button" onClick={onBrowseAll} className="focusable ml-auto shrink-0 rounded px-1.5 py-0.5 text-2xs text-accent hover:underline">{browseLabel ?? "All →"}</button>
        )}
      </header>
      {showing === "takes" && items.length > 0 && (
        <div data-lab-rail-tools="" className="flex min-w-0 flex-wrap items-center gap-1 border-b border-line/50 px-2 py-1">
          <div role="radiogroup" aria-label="Show" className="flex items-center gap-0.5">
            {(["all", "done", ...(offersStar ? ["starred" as const] : []), "failed"] as const).map((entry) => (
              <button key={entry} type="button" role="radio" aria-checked={filter === entry} data-lab-rail-filter={entry} onClick={() => setFilter(entry)} className={chip(filter === entry)}>
                {entry === "all" ? "All" : entry === "done" ? "Done" : entry === "starred" ? "★ Starred" : "Failed"}
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Tile size" className="ml-auto flex items-center gap-0.5">
            {(["s", "m", "l"] as const).map((entry) => (
              <button key={entry} type="button" role="radio" aria-checked={size === entry} aria-label={`Tile size ${SIZE_WORDS[entry]}`} title={entry === "s" ? "Small tiles: more takes in view" : entry === "m" ? "Medium tiles" : "Large tiles: one take across"} data-lab-rail-size={entry} onClick={() => setLabLayout({ railSize: entry })} className={cn(chip(size === entry), "w-5 px-0 text-center font-mono")}>
                {SIZE_WORDS[entry]}
              </button>
            ))}
          </div>
          {offersWords && (
            <input type="search" aria-label={`Search ${title.toLowerCase()} by their words`} placeholder="Search the words…" value={search} onChange={(event) => setSearch(event.target.value)} className="focusable h-6 min-w-0 flex-1 basis-full rounded border border-line bg-bg/60 px-1.5 text-2xs text-fg placeholder:text-muted" />
          )}
        </div>
      )}
      <div id={`${id}-panel`} role={withRecipe ? "tabpanel" : undefined} aria-labelledby={withRecipe ? `${id}-tab-${showing}` : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {showing === "recipe" ? (
          <div data-lab-rail-recipe="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 [&_[role=tablist]]:flex-wrap">
            {recipe ?? <p className="px-1.5 py-3 text-meta text-muted">Choose a take to read the recipe that made it.</p>}
          </div>
        ) : items.length === 0 ? (
          <div className="p-3 text-meta leading-relaxed text-muted">{empty}</div>
        ) : shown.length === 0 ? (
          <div className="space-y-2 p-3 text-meta leading-relaxed text-muted">
            <p>No take here matches {search.trim() ? `“${search.trim()}”` : "this filter"}.</p>
            <button type="button" onClick={() => { setFilter("all"); setSearch(""); }} className="focusable rounded border border-line px-2 py-0.5 text-2xs text-accent hover:bg-accent/10">Show every take</button>
          </div>
        ) : (
          <>
            <p className="sr-only">Choose a take to play it on the stage; with focus here, the arrow keys or J and K step through them.</p>
            <ul
              ref={list}
              aria-label={title}
              data-lab-rail-list=""
              data-rail-size={size}
              onKeyDown={step}
              className={cn("flex min-w-0 gap-2 overflow-x-auto p-2 xl:grid xl:min-h-0 xl:flex-1 xl:content-start xl:overflow-y-auto xl:overflow-x-hidden xl:overscroll-contain", SIZE_LIST[size])}
            >
              {shown.map((item) => (
                <li key={item.key} data-rail-key={item.key} className={cn("min-w-0 shrink-0 xl:w-auto", SIZE_ITEM[size])}>{item.tile}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}

/** How long ago, coarsely ("5m", "3h", "2d"). */
export function labAgeText(fromIso: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(fromIso)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * A clock for tile ages, null until mounted (the server's render prints none). It ticks only while one of `runs` is
 * still in flight (the tool polls then too); otherwise it is the time the rail was last shown or a take last settled.
 */
export function useLabNow(runs: readonly { readonly status: string }[]): number | null {
  const [now, setNow] = useState<number | null>(null);
  const ticking = runs.some((run) => !isLabTerminal(run.status));
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** The rail item a Run's tile makes: the tile, and what the rail's filter and search read from the Run. */
export function labRunRailItem(run: LabRunListing, tile: ReactNode): LabRailItem {
  return { key: run.runId, tile, status: run.status, starred: run.starred, words: `${run.prompt} ${run.runId} seed ${run.seed}` };
}

/** Which of a sprite's nine cells a pointer at `x` across a tile of `width` shows (hover scrub). */
export function labScrubCell(x: number, width: number, cells = 9): number {
  if (!(width > 0)) return 0;
  return Math.max(0, Math.min(cells - 1, Math.floor((x / width) * cells)));
}

/**
 * ONE TAKE ON THE RAIL: its poster (a clip's own frame, read from its file; a still's picture), its state, seed and
 * age over the picture, and its words under it. A take still on the GPU says so instead of a poster. The pointer
 * across a clip's poster scrubs it: its nine-frame sprite, already held, moved by a transform (no request).
 */
export function LabRunRailTile({ run, selected, now, onSelect }: { run: LabRunListing; selected: boolean; now: number | null; onSelect: (runId: string) => void }) {
  const terminal = isLabTerminal(run.status);
  const tone = LAB_STATUS_TONE[run.status] ?? "text-muted";
  const since = !terminal && run.startedAt && now !== null ? labAgeText(run.startedAt, now) : null;
  const [cell, setCell] = useState<number | null>(null);
  const clip = run.output?.mediaKind === "video";
  const scrub = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setCell(labScrubCell(event.clientX - box.left, box.width));
  };
  return (
    <button
      type="button"
      data-rail-run={run.runId}
      aria-pressed={selected}
      aria-label={`Run ${run.runId.slice(0, 8)}, ${run.status}, seed ${run.seed}: ${run.prompt.slice(0, 80) || "no words"}`}
      onClick={() => onSelect(run.runId)}
      className={cn("focusable group block w-full min-w-0 overflow-hidden rounded-lg border text-left transition-colors", selected ? cn("border-accent", ACCENT_WASH) : "border-line bg-panel/60 hover:border-accent/50")}
    >
      <span
        data-rail-scrub={clip ? (cell ?? "rest") : undefined}
        onPointerMove={clip ? scrub : undefined}
        onPointerLeave={clip ? () => setCell(null) : undefined}
        className={cn(MEDIA_TILE, "relative flex aspect-video w-full items-center justify-center")}
      >
        {run.output && run.output.mediaKind === "video" ? (
          <LabTakePoster runId={run.runId} mode={run.mode} cell={cell} alt={`Lab clip ${run.runId.slice(0, 8)}`} className="pointer-events-none h-full w-full bg-black" />
        ) : run.output && run.output.mediaKind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={labMediaUrl(run.output.ref, 320)} alt={`Lab result ${run.runId.slice(0, 8)}`} className="h-full w-full object-contain" />
        ) : (
          <span className={cn("text-2xs uppercase tracking-wider", tone, !terminal && "zb-prod-pulse")}>
            {run.status === "failed" ? "failed" : terminal ? "no picture" : run.status === "running" || run.status === "claimed" ? `on the GPU${since ? ` · ${since}` : ""}` : `${run.status}…`}
          </span>
        )}
        <span className={cn("absolute left-1 top-1 rounded bg-black/70 px-1 text-3xs font-semibold uppercase leading-4 tracking-wider", tone)}>{run.status === "succeeded" ? "done" : run.status}</span>
        {run.starred && <span aria-hidden className="absolute right-1 top-1 rounded bg-black/70 px-1 text-3xs leading-4 text-warm">★</span>}
        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-3xs leading-4 text-fg/80">{now === null ? "" : labAgeText(run.createdAt, now)}</span>
        {cell !== null && <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-black/50"><span className="block h-full bg-accent" style={{ width: `${((cell + 1) / 9) * 100}%` }} /></span>}
      </span>
      {/* Small tiles are posters only: the words are in the tile's name and the search. */}
      <span className="block space-y-0.5 px-2 py-1.5 [[data-rail-size=s]_&]:hidden">
        <span className="line-clamp-2 text-2xs leading-snug text-fg/90 [[data-rail-size=l]_&]:line-clamp-4">{run.prompt || "no words"}</span>
        <span className="flex items-baseline gap-2 text-3xs text-muted">
          <span className="font-mono">seed {run.seed}</span>
          {run.relation && <span className="truncate text-accent">{run.relation === "retry-of" ? "reproduction" : `varied ${run.variedKnob ?? "one knob"}`}</span>}
        </span>
      </span>
    </button>
  );
}
