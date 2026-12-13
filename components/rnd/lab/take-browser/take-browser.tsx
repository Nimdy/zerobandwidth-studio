"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/overlay";
import { Segmented, buttonClass, chipClass } from "@/components/ui/primitives";
import { isLabTerminal } from "@/lib/lab/lab-view";
import { labCompareStageHeight, labCompareStageWatch } from "@/lib/lab/lab-compare-view";
import {
  LAB_TAKE_CAPTION_H,
  LAB_TAKE_HEADER_H,
  columnsFor,
  dayRailTicks,
  flatIndexOf,
  layoutSections,
  locateFlat,
  mountedRange,
  rowAt as layoutRowAt,
  rowOfTile,
  rowPitch,
  tileAt,
  tileWidth,
  visibleRange,
  type LabTakeDensity,
  type LabTakeLayout,
} from "@/lib/lab/lab-take-layout";
import { labTakeKeyAction, type LabTakeKeyAction } from "@/lib/lab/lab-take-keys";
import { labTakeCaptionText, labTakeTermMatches, labTakeToggleValue, labTakeTrash, labTakeWithout, parseLabTakeQuery, type LabTakeQueryContext } from "@/lib/lab/lab-take-query";
import { labRunsHref, parseRunsLink } from "@/lib/lab/lab-take-url";
import { labZonedDay } from "@/lib/lab/lab-take-time";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import type { LabInputView } from "@/components/rnd/lab/use-lab-run-actions";
import { patchLabRunCuration, readLabError } from "@/components/rnd/lab/use-lab-run-actions";
import { useTakeFacets } from "@/components/rnd/lab/take-browser/use-take-facets";
import { useTakeLibrary } from "@/components/rnd/lab/take-browser/use-take-library";
import { LabTakeGrid } from "@/components/rnd/lab/take-browser/take-grid";
import { LabTakeHighlighted, LabTakeTile } from "@/components/rnd/lab/take-browser/take-tile";
import { LabTakeListRow } from "@/components/rnd/lab/take-browser/take-list-row";
import { LabTakeSearch, LabTakeSearchExamples, rememberSearch, type LabTakeSearchProblem } from "@/components/rnd/lab/take-browser/take-search";
import { labTab, labTabHref, type LabTabId } from "@/lib/lab/lab-tabs";
import { LabTakeFacets } from "@/components/rnd/lab/take-browser/take-facets";
import { LabTakeDayRail, labDayText } from "@/components/rnd/lab/take-browser/take-day-rail";
import { LabTakeInspector } from "@/components/rnd/lab/take-browser/take-inspector";
import { LabTakeQuickLook } from "@/components/rnd/lab/take-browser/take-quick-look";
import { LabTakeTray } from "@/components/rnd/lab/take-browser/take-tray";
import { LabTakeKeySheet } from "@/components/rnd/lab/take-browser/take-key-sheet";
import { LabTakePoster, type LabPosterRest } from "@/components/rnd/lab/take-browser/take-poster";
import { LabTakeDeleteDialog } from "@/components/rnd/lab/take-browser/take-delete-dialog";
import { useTakeDelete, type LabDeleteOutcome } from "@/components/rnd/lab/take-browser/use-take-delete";
import { labBytesText } from "@/lib/lab/lab-delete-view";

/**
 * THE TAKE BROWSER (owner, 2026-09-28: "there is no pagination on any of the
 * R&D pages that need it and search filter type of ui for the past
 * renders/takes... we need a cutting edge ui for that and UX").
 *
 * Every take the Lab ever made, in one virtual grid of local-day sections,
 * found by one search language (the box, the facet rail and the URL all edit
 * the same text), read in pages only where the viewer looks, with posters read
 * from each take's own file and no player until a take is opened. It is the
 * Runs tab (`variant="library"`: the rail, the grid, the day rail, the docked
 * inspector, Quick look, the selection tray, the URL) and every picker that
 * chooses a take (`variant="picker"`: Compare's slots, Ladders' bases, the
 * picture well, the tools' source), so no take is out of reach anywhere.
 *
 * Hydration: the first render (the server's and the one that hydrates it)
 * prints nothing from the clock, the dice, the time zone or the locale: the
 * search box and the toolbar only. The zone is read after mount, and the
 * facets, the sections and the takes follow.
 *
 * No layout churn: every size is arithmetic from the scroller's width (one
 * ResizeObserver); the column count moves 24 px past a threshold; the scroller
 * keeps a stable gutter; anything that reflows above the view keeps the first
 * visible take where it was, while a NEW search opens at the top of its own
 * results; and new takes wait behind a pill unless the viewer is at the top.
 *
 * Reviewed 2026-09-28 (tests/lab-take-browser-review.test.mjs): Tag… reads
 * each selected take's own tags before it writes, "select day" reads the whole
 * day, a picker's Escape clears a choice before it closes anything, a take
 * opened from outside the search says so, posters in view are asked for
 * before the rows mounted around them, and a search that finds nothing says
 * which word emptied it.
 *
 * DELETE (owner, 2026-09-28): Delete… in the tray and the inspector, or the
 * Delete key, moves takes to the Trash through a dialog that reads the
 * server's manifest first; the toolbar's Trash shows `is:trashed`, where the
 * tray and the inspector offer Restore and Delete permanently…, and the
 * banner Empty the Trash…. A picker locks `-is:trashed` on the server, so no
 * search typed in it can offer a trashed take.
 *
 * FOR SOMEONE WHO HAS NEVER SEEN IT (owner, 2026-11-15: "brand new users are able to easily do everything ...
 * and the advanced users ... can get laser focus"). The library shows its search by example (take-search.tsx
 * LabTakeSearchExamples: chips that name what they find and the text they type), an empty Lab says where takes
 * come from with a link to each tool that makes one, and a search that finds nothing says how to widen it: take
 * one term out, or clear it, beside the server's own hints. The rail keeps every facet; the ones that need the
 * engines' names (Engine, Engine family, Made from, Note) wait behind "More filters" (take-facets.tsx).
 */

/** The tools a first take comes from, named on the empty Runs page with a link to each. */
const FIRST_TAKE_TOOLS: readonly { readonly id: LabTabId; readonly does: string }[] = [
  { id: "image", does: "makes a picture from words" },
  { id: "i2v", does: "turns a picture into a clip" },
  { id: "t2v", does: "makes a clip from words" },
];

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** `GET /api/lab/runs?ids=` reads at most this many rows at once (LAB_TAKE_IDS_MAX on the server). */
const LAB_TAKE_READ_IDS = 120;
/** The most takes one selection holds (a day past it is selected to this many, and says so). */
const LAB_TAKE_SELECT_MAX = 500;
const DENSITY_KEY = "zb.rnd.lab.takes.density";
const REST_KEY = "zb.rnd.lab.takes.rest";
const SELECTION_KEY = "zb.rnd.lab.takes.selection";
const DEBOUNCE_MS = 250;
const STAGE_FIT = "(width >= 80rem) and (height >= 43rem)";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = globalThis.localStorage?.getItem(key);
    return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* a blocked store costs only the convenience */
  }
}

/** "Sat 27 Sep 2026", from the day string alone (no locale, no zone). */
export function labDayHeading(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()]} ${labDayText(day)}`;
}

export interface LabTakeChooseRows {
  (rows: readonly LabTakeRow[]): void;
}

export interface LabTakeBrowserProps {
  readonly variant: "library" | "picker";
  /** The search: the URL's for the library, the picker's starting one. */
  readonly query: string;
  readonly onQueryChange?: (query: string, commit: boolean) => void;
  /** The library's open take (the URL's `take`). */
  readonly openTake?: string | null;
  readonly onOpenTake?: (runId: string | null, commit: boolean) => void;
  /** A second search the server ANDs in (a picker's), drawn as chips that cannot be removed. */
  readonly lock?: string | null;
  readonly lockLabel?: string | null;
  /** How many a picker may choose. */
  readonly max?: number;
  /** Takes already chosen elsewhere (a picker marks them). */
  readonly picked?: readonly string[];
  readonly eligible?: (row: LabTakeRow) => string | null;
  readonly onChoose?: LabTakeChooseRows;
  readonly onCancel?: () => void;
  readonly quickChips?: readonly { readonly label: string; readonly q: string }[];
  /** Write the search and the open take to the address bar (the library on the Runs tab). */
  readonly syncUrl?: boolean;
  readonly onUseAsInput?: (input: LabInputView) => void;
  readonly onSendToVideo?: (input: LabInputView) => void;
  readonly onSendClip?: (tool: "upscale" | "v2v" | "retake" | "extend", choice: LabSourceChoice) => void;
  readonly onVisualize?: (runId: string) => void;
  readonly onCompare?: (a: string | null, b: string) => void;
  readonly onCompareMany?: (runIds: readonly string[]) => void;
  readonly onLadderMany?: (runIds: readonly string[]) => void;
}

type LabTakeOpenPlace = { readonly state: "in" | "finding" } | { readonly state: "out"; readonly show: string };

interface Focus {
  readonly day: string;
  readonly index: number;
  readonly runId: string | null;
}

export function LabTakeBrowser(props: LabTakeBrowserProps) {
  const { variant, lock = null, lockLabel = null, max = 1, picked = [], eligible, syncUrl = false } = props;
  const picker = variant === "picker";
  /* What the server ANDs in: a picker never offers a take in the Trash, whatever is typed (the lock's shelf wins). */
  const serverLock = picker ? [lock, "-is:trashed"].filter(Boolean).join(" ") : lock;
  const [mounted, setMounted] = useState(false);
  const [tz, setTz] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [text, setText] = useState(props.query);
  const [query, setQuery] = useState(props.query);
  const [density, setDensity] = useState<LabTakeDensity>("M");
  const [rest, setRest] = useState<LabPosterRest>("auto");
  const [stageFit, setStageFit] = useState(false);
  const [pointerFine, setPointerFine] = useState(false);
  const [openTake, setOpenTakeState] = useState<string | null>(props.openTake ?? null);
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [scrub, setScrub] = useState<{ runId: string; cell: number } | null>(null);
  const [quickLook, setQuickLook] = useState<string | null>(null);
  /* Quick look's last curation answer (its note), for the inspector when it holds the same take. */
  const [quickCurated, setQuickCurated] = useState<LabRunListing | null>(null);
  const [keySheet, setKeySheet] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ what: "tag" | "note"; at: number } | null>(null);
  const [batch, setBatch] = useState<{ progress: string | null; message: string | null }>({ progress: null, message: null });
  const [announce, setAnnounce] = useState("");
  const [gridWidth, setGridWidth] = useState(0);
  /* The mounted rows (first..last, the view and a little either side) and the rows actually in view (vFirst..vLast). */
  const [range, setRange] = useState({ first: 0, last: -1, vFirst: 0, vLast: -1, sticky: null as number | null, top: 0, height: 0 });
  /* The scroll has rested 250 ms: the rows mounted outside the view may ask for their posters too. */
  const [scrollIdle, setScrollIdle] = useState(true);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stageTop, setStageTop] = useState<number | null>(null);
  const [extraRows, setExtraRows] = useState<Record<string, LabTakeRow>>({});
  const [selectingDay, setSelectingDay] = useState<string | null>(null);
  /* The last move to the Trash, with its Undo (Restore), or the last permanent delete, said in the toolbar. */
  const [deleted, setDeleted] = useState<{ action: LabDeleteOutcome["action"]; ids: readonly string[]; error: string | null; kept?: number } | null>(null);
  /* Takes deleted before whose purge left something on disk (the Trash offers to finish them), and when to read that again. */
  const [leftovers, setLeftovers] = useState<{ ids: readonly string[]; files: number; bytes: number } | null>(null);
  const [trashRead, setTrashRead] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const colsRef = useRef<number | null>(null);
  const seen = useRef(new Map<string, LabTakeRow>());
  const selectionAnchor = useRef<string | null>(null);
  const anchor = useRef<{ day: string; index: number; runId: string | null; delta: number } | null>(null);
  const pointerY = useRef<number | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fromHistory = useRef(false);

  const ctx: LabTakeQueryContext = useMemo(() => ({ tz: tz ?? "UTC", now: new Date(now ?? 0) }), [tz, now === null]);

  /* ── mount: the zone, the clock, the viewer's conveniences ── */
  useEffect(() => {
    setMounted(true);
    try {
      setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    } catch {
      setTz("UTC");
    }
    setNow(Date.now());
    setDensity(readStored<LabTakeDensity>(DENSITY_KEY, ["S", "M", "L", "List"], "M"));
    setRest(readStored<LabPosterRest>(REST_KEY, ["auto", "first", "mid", "last"], "auto"));
    if (!picker) {
      try {
        const kept = JSON.parse(globalThis.sessionStorage?.getItem(SELECTION_KEY) ?? "[]") as unknown;
        if (Array.isArray(kept)) setSelected(kept.filter((entry): entry is string => typeof entry === "string").slice(0, LAB_TAKE_SELECT_MAX));
      } catch {
        /* a convenience only */
      }
    }
    const view = globalThis.window;
    if (!view?.matchMedia) return;
    const fit = view.matchMedia(STAGE_FIT);
    const fine = view.matchMedia("(pointer: fine)");
    const read = () => { setStageFit(fit.matches); setPointerFine(fine.matches); };
    read();
    fit.addEventListener?.("change", read);
    return () => fit.removeEventListener?.("change", read);
  }, []);

  useEffect(() => {
    if (picker) return;
    try {
      globalThis.sessionStorage?.setItem(SELECTION_KEY, JSON.stringify(selected));
    } catch {
      /* a convenience only */
    }
  }, [selected.join(",")]);

  /* The search and the open take follow the caller (the shell, after a hand-off or Back). */
  useEffect(() => {
    if (props.query === query) return;
    setText(props.query);
    setQuery(props.query);
  }, [props.query]);
  /* A take opened from outside the grid (a link, "Open in Runs", Back) is found in its day and brought into view. */
  const revealTake = useRef<string | null>(props.openTake ?? null);
  useEffect(() => {
    if (picker) return;
    setOpenTakeState(props.openTake ?? null);
    if (props.openTake && props.openTake !== openTake) revealTake.current = props.openTake;
  }, [props.openTake]);

  /* ── the address bar (the library) ── */
  const writeUrl = (next: { q: string; take: string | null }, push: boolean) => {
    if (!syncUrl || fromHistory.current) return;
    const view = globalThis.window;
    if (!view?.history) return;
    const href = labRunsHref(next);
    if (push) view.history.pushState(view.history.state, "", href);
    else view.history.replaceState(view.history.state, "", href);
  };
  useEffect(() => {
    if (!syncUrl) return;
    const view = globalThis.window;
    if (!view) return;
    const back = () => {
      const link = parseRunsLink(Object.fromEntries(new URLSearchParams(view.location.search)));
      if (new URLSearchParams(view.location.search).get("tab") !== "runs") return;
      fromHistory.current = true;
      setText(link.q ?? "");
      setQuery(link.q ?? "");
      setOpenTakeState(link.take);
      props.onQueryChange?.(link.q ?? "", false);
      props.onOpenTake?.(link.take, false);
      fromHistory.current = false;
    };
    view.addEventListener("popstate", back);
    return () => view.removeEventListener("popstate", back);
  }, [syncUrl]);

  /* ── the search: typed text is debounced; a commit is at once and pushes history ── */
  const parsedText = useMemo(() => parseLabTakeQuery(text, ctx), [text, ctx]);
  const textErrors = parsedText.diagnostics.filter((entry) => entry.severity === "error");
  const applyQuery = (next: string, commit: boolean) => {
    if (debounce.current) clearTimeout(debounce.current);
    const valid = !parseLabTakeQuery(next, ctx).diagnostics.some((entry) => entry.severity === "error");
    const go = () => {
      if (!valid) return;
      setQuery(next);
      props.onQueryChange?.(next, commit);
      writeUrl({ q: next, take: openTake }, commit);
    };
    if (commit) go();
    else debounce.current = setTimeout(go, DEBOUNCE_MS);
  };
  const onText = (next: string, commit: boolean) => {
    setText(next);
    applyQuery(next, commit);
    if (commit) rememberSearch(next);
  };
  const edit = (next: string) => onText(next, true);

  const facetsState = useTakeFacets({ query, lock: serverLock, tz, enabled: mounted });
  const facets = facetsState.facets;
  const reloadFacets = facetsState.reload;
  const queryTerms = useMemo(() => parseLabTakeQuery(query, ctx).terms, [query, ctx]);

  const scrollTopNow = () => range.top;
  const atTop = () => {
    if (quickLook) return false;
    const top = scrollTopNow();
    if (top >= 8) return false;
    const pitchNow = layoutRef.current?.pitch ?? 0;
    if (pointerY.current !== null && pointerY.current < LAB_TAKE_HEADER_H + 2 * pitchNow) return false;
    return true;
  };
  const library = useTakeLibrary({ query, lock: serverLock, tz, enabled: mounted, facets, facetsVersion: facetsState.version, reloadFacets, atTop });
  const libraryRef = useRef(library);
  libraryRef.current = library;

  /* ── geometry ── */
  const cols = gridWidth > 0 ? columnsFor(gridWidth, density, colsRef.current) : 1;
  colsRef.current = gridWidth > 0 ? cols : colsRef.current;
  const pitch = gridWidth > 0 ? rowPitch(gridWidth, cols, density) : 200;
  const mediaH = density === "List" ? 54 : Math.round((tileWidth(gridWidth || 1, cols) * 9) / 16);
  const captionH = density === "List" ? 0 : LAB_TAKE_CAPTION_H[density];
  const sectionsKey = library.sections.map((entry) => `${entry.day}:${entry.count}`).join(",");
  const layout: LabTakeLayout = useMemo(() => layoutSections({ days: library.sections, cols, pitch, headerH: LAB_TAKE_HEADER_H }), [sectionsKey, cols, pitch]);
  const layoutRef = useRef<LabTakeLayout | null>(null);

  /* The scroll source: the grid pane from stage-fit up, the window below it. */
  const readScroll = useCallback((): { top: number; height: number } => {
    const view = globalThis.window;
    const scroller = scrollerRef.current;
    /* The picker always scrolls its own box; the library its pane from stage-fit up, the window below. */
    if ((stageFit || picker) && scroller) return { top: scroller.scrollTop, height: scroller.clientHeight };
    const grid = gridRef.current;
    if (!view || !grid) return { top: 0, height: 800 };
    return { top: Math.max(0, -grid.getBoundingClientRect().top), height: view.innerHeight };
  }, [stageFit, picker]);
  const writeScroll = (top: number) => {
    const view = globalThis.window;
    const scroller = scrollerRef.current;
    if ((stageFit || picker) && scroller) scroller.scrollTop = top;
    else if (view && gridRef.current) view.scrollTo({ top: gridRef.current.getBoundingClientRect().top + view.scrollY + top });
    /* The held anchor and the mounted rows follow at once, not a frame later: a layout landing in between (new
       takes merging after the pill took the view to the top) must hold the NEW position, not the old one. */
    measureRangeRef.current();
  };

  const measureRange = useCallback(() => {
    const current = layoutRef.current;
    if (!current) return;
    const { top, height } = readScroll();
    const { first, last } = mountedRange(current, top, height, density);
    const { first: vFirst, last: vLast } = visibleRange(current, top, height, 0);
    let sticky: number | null = null;
    if (current.rows.length && top > 1) {
      const at = current.rows[layoutRowAt(current.offsets, current.rows.length, top)];
      sticky = at ? at.section : null;
    }
    /* Remember the first visible take, to hold it in place across a relayout. */
    const firstRow = layoutRowAt(current.offsets, current.rows.length, top);
    let anchorRow = firstRow;
    while (anchorRow < current.rows.length && current.rows[anchorRow]?.kind !== "tiles") anchorRow += 1;
    const entry = current.rows[anchorRow];
    if (entry && top >= 8) {
      const day = current.sections[entry.section].day;
      anchor.current = { day, index: entry.first, runId: libraryRef.current.rowAt(entry.section, entry.first)?.runId ?? null, delta: current.offsets[anchorRow] - top };
    } else anchor.current = null;
    setRange((previous) => (previous.first === first && previous.last === last && previous.vFirst === vFirst && previous.vLast === vLast && previous.sticky === sticky && Math.abs(previous.top - top) < 1 && previous.height === height ? previous : { first, last, vFirst, vLast, sticky, top, height }));
  }, [readScroll, density]);

  const measureRangeRef = useRef(measureRange);
  measureRangeRef.current = measureRange;

  /*
   * A NEW SEARCH OPENS AT THE TOP OF ITS RESULTS (review, 2026-09-28). The held anchor is for relayouts of ONE
   * search (columns, count re-reads, merges); carried across a change of search, it opened "salt flat" at the
   * old pixel offset, on Wed 23 Sep, with 17 newer matches above the view and nothing saying so. When the
   * search, the lock or the zone changes, the anchor is dropped and the view goes to the top, now and again
   * when the new search's facets lay it out.
   */
  const identity = `${query}\u0000${serverLock ?? ""}\u0000${tz ?? ""}`;
  const fresh = useRef<{ identity: string; version: number } | null>(null);
  useLayoutEffect(() => {
    anchor.current = null;
    fresh.current = { identity, version: facetsState.version };
    if (readScroll().top > 0) writeScroll(0);
  }, [identity]);
  useEffect(() => {
    if (fresh.current && facetsState.version > fresh.current.version) fresh.current = null;
  }, [facetsState.version]);

  /* Hold the first visible take in place when the layout changes above it (columns, counts, merges). */
  useLayoutEffect(() => {
    const previous = layoutRef.current;
    layoutRef.current = layout;
    if (fresh.current && facetsState.version > fresh.current.version) {
      /* The new search's first layout: its top, whatever was held while it loaded. */
      fresh.current = null;
      anchor.current = null;
      if (readScroll().top > 0) writeScroll(0);
    } else if (previous && previous !== layout && anchor.current) {
      const held = anchor.current;
      const located = held.runId ? library.locate(held.runId) : null;
      const section = located?.section ?? layout.sections.findIndex((entry) => entry.day === held.day);
      if (section >= 0) {
        const index = Math.min(located?.index ?? held.index, Math.max(0, layout.sections[section].count - 1));
        const row = rowOfTile(layout, section, index);
        if (row >= 0) writeScroll(Math.max(0, layout.offsets[row] - held.delta));
      }
    }
    measureRange();
  }, [layout]);

  /* Scroll and width: one listener, a frame at a time; one ResizeObserver. */
  useEffect(() => {
    if (!mounted) return;
    const view = globalThis.window;
    const scroller = scrollerRef.current;
    let frame = 0;
    const onScroll = () => {
      /* The rest timer lives in a ref, outside this effect's life: re-running the effect never strands it. */
      setScrollIdle(false);
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => { idleTimer.current = null; setScrollIdle(true); }, 250);
      if (frame) return;
      frame = (view?.requestAnimationFrame ?? ((callback: FrameRequestCallback) => setTimeout(() => callback(0), 16) as unknown as number))(() => { frame = 0; measureRange(); });
    };
    const target: EventTarget | undefined = (stageFit || picker) && scroller ? scroller : view;
    target?.addEventListener("scroll", onScroll, { passive: true });
    view?.addEventListener("resize", onScroll);
    const grid = gridRef.current;
    const observer = grid && typeof globalThis.ResizeObserver === "function" ? new globalThis.ResizeObserver(() => {
      const width = Math.floor(grid.clientWidth);
      setGridWidth((current) => (current === width ? current : width));
      onScroll();
    }) : null;
    if (grid && observer) observer.observe(grid);
    if (grid) setGridWidth(Math.floor(grid.clientWidth));
    measureRange();
    return () => {
      target?.removeEventListener("scroll", onScroll);
      view?.removeEventListener("resize", onScroll);
      observer?.disconnect();
    };
  }, [mounted, stageFit, measureRange]);
  useEffect(() => () => { if (idleTimer.current) clearTimeout(idleTimer.current); }, []);

  /* The stage fits the window from stage-fit up (Compare's rule): measured where it starts, again when anything above moves. */
  useEffect(() => {
    if (picker || !mounted) return;
    const stage = stageRef.current;
    const view = globalThis.window;
    if (!stage || !view) return;
    const measure = () => {
      const top = Math.round(stage.getBoundingClientRect().top + view.scrollY);
      setStageTop((current) => (current === top ? current : top));
    };
    measure();
    view.addEventListener("resize", measure);
    const observer = typeof globalThis.ResizeObserver === "function" ? new globalThis.ResizeObserver(measure) : null;
    if (observer) for (const element of labCompareStageWatch<Element>(stage)) observer.observe(element);
    return () => { view.removeEventListener("resize", measure); observer?.disconnect(); };
  }, [mounted, picker]);

  /* Load what the view is near: the mounted rows and one screen more. */
  useEffect(() => {
    if (!mounted || !layout.rows.length) return;
    const screen = Math.max(1, Math.ceil((range.height || 800) / Math.max(1, layout.pitch)));
    const first = Math.max(0, range.first - screen);
    const last = Math.min(layout.rows.length - 1, Math.max(range.last, 0) + screen);
    for (let at = first; at <= last; at += 1) {
      const entry = layout.rows[at];
      if (entry?.kind === "tiles") library.ensure(entry.section, entry.first + entry.count - 1);
    }
    if (focus) {
      const section = layout.sections.findIndex((entry) => entry.day === focus.day);
      if (section >= 0) library.ensure(section, focus.index);
    }
  }, [range.first, range.last, layout, library.version, mounted]);

  /* A running take's time, and the ages at L: the clock ticks only while something needs it. */
  const anyRunning = useMemo(() => {
    for (let section = 0; section < layout.sections.length; section += 1) {
      for (let index = 0; index < Math.min(layout.sections[section].count, 400); index += 1) {
        if (library.rowAt(section, index)?.status === "running") return true;
      }
    }
    return false;
  }, [library.version, layout]);
  useEffect(() => {
    if (!mounted) return;
    const timer = setInterval(() => setNow(Date.now()), anyRunning ? 1_000 : 60_000);
    return () => clearInterval(timer);
  }, [mounted, anyRunning]);

  /* Remember every row seen, for the selection and the inspector of a take the search no longer holds. */
  const rowOf = (runId: string): LabTakeRow | undefined => library.rowById(runId) ?? seen.current.get(runId) ?? extraRows[runId];
  for (let at = range.first; at <= range.last; at += 1) {
    const entry = layout.rows[at];
    if (entry?.kind !== "tiles") continue;
    for (let column = 0; column < entry.count; column += 1) {
      const row = library.rowAt(entry.section, entry.first + column);
      if (row) seen.current.set(row.runId, row);
    }
  }

  /* Selected takes the page has not read (a selection kept across a new search or a reload): read their rows, 120 at a time. */
  const unknownSelected = picker ? "" : selected.filter((id) => RUN_ID.test(id) && !rowOf(id)).slice(0, LAB_TAKE_READ_IDS).join(",");
  useEffect(() => {
    if (!mounted || !unknownSelected) return;
    const controller = new AbortController();
    fetch(`/api/lab/runs?ids=${unknownSelected}&fields=tile`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const rows = ((await response.json()) as { runs: LabTakeRow[] }).runs;
        if (rows.length) setExtraRows((current) => ({ ...current, ...Object.fromEntries(rows.map((row) => [row.runId, row])) }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [mounted, unknownSelected]);

  const openRow = openTake ? rowOf(openTake) ?? null : null;

  /* A take opened by link that the grid has not read: read that one row. */
  useEffect(() => {
    if (!mounted || !openTake || rowOf(openTake)) return;
    const controller = new AbortController();
    fetch(`/api/lab/runs?ids=${openTake}&fields=tile`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const [row] = ((await response.json()) as { runs: LabTakeRow[] }).runs;
        if (row) setExtraRows((current) => ({ ...current, [row.runId]: row }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [mounted, openTake]);

  /*
   * WHERE THE OPEN TAKE IS (review, 2026-09-28: a take handed over by "Open in Runs" sat beside a grid it was
   * not in, and ‹ › did nothing, silently). Its day's pages are read until it is found, and a take the search
   * does not hold says so in the inspector, with ‹ › off and the way to show it.
   */
  const openDay = openRow && tz ? labZonedDay(openRow.createdAt, tz) : null;
  const openSection = openDay ? layout.sections.findIndex((entry) => entry.day === openDay) : -1;
  const openLocated = openTake ? library.locate(openTake) : null;
  useEffect(() => {
    if (!mounted || picker || !openTake || openLocated || openSection < 0 || library.complete(openSection)) return;
    library.ensure(openSection, layout.sections[openSection].count - 1);
  }, [mounted, openTake, openSection, openLocated === null, library.version, layout]);
  useEffect(() => {
    if (!openLocated || revealTake.current !== openTake) return;
    revealTake.current = null;
    focusAt(openLocated.section, openLocated.index);
  }, [openLocated?.section, openLocated?.index, openTake]);
  const openPlace: LabTakeOpenPlace = !openTake ? { state: "in" } : openLocated ? { state: "in" }
    : !facets || (openSection >= 0 && !library.complete(openSection)) ? { state: "finding" }
    : { state: "out", show: query.trim() ? "" : "is:any" };

  /* ── focus, open, select ── */
  const focusedPosition = (): { section: number; index: number } | null => {
    if (!focus) return null;
    if (focus.runId) {
      const located = library.locate(focus.runId);
      if (located) return located;
    }
    const section = layout.sections.findIndex((entry) => entry.day === focus.day);
    return section >= 0 ? { section, index: Math.min(focus.index, layout.sections[section].count - 1) } : null;
  };
  const focusAt = (section: number, index: number, reveal = true) => {
    const entry = layout.sections[section];
    if (!entry || index < 0 || index >= entry.count) return;
    const row = library.rowAt(section, index);
    setFocus({ day: entry.day, index, runId: row?.runId ?? null });
    setScrub(null);
    library.ensure(section, index);
    if (row) setAnnounce(`${row.runId.slice(0, 8)} · ${row.mode} · ${row.status}${selected.includes(row.runId) ? " · selected" : ""}`);
    if (!reveal) return;
    const at = rowOfTile(layout, section, index);
    const top = layout.offsets[at];
    const bottom = top + layout.pitch;
    const { top: viewTop, height } = readScroll();
    const held = LAB_TAKE_HEADER_H;
    if (top < viewTop + held) writeScroll(Math.max(0, top - held));
    else if (bottom > viewTop + height) writeScroll(Math.max(0, bottom - height));
    const tile = rootRef.current?.querySelector<HTMLElement>(`[data-take-tile="${row?.runId ?? ""}"]`);
    tile?.focus({ preventScroll: true });
  };
  /* With a take open, keyboard focus carries the inspector with it (§5.5.2): the open take follows at
     once, in place in the address (replace, never a history entry per key), and the inspector's own
     300 ms dwell decides when its detail is read. A picker has no inspector to carry. */
  const follow = (section: number, index: number) => {
    if (picker || !openTake) return;
    const row = library.rowAt(section, index);
    if (row && row.runId !== openTake) open(row.runId, false);
  };
  const focusByKey = (section: number, index: number) => {
    focusAt(section, index);
    follow(section, index);
  };
  const open = (runId: string | null, commit = true) => {
    setOpenTakeState(runId);
    props.onOpenTake?.(runId, commit);
    writeUrl({ q: query, take: runId }, commit);
  };
  const choose = (rows: readonly LabTakeRow[]) => {
    const usable = rows.filter((row) => !(eligible?.(row)) && !picked.includes(row.runId));
    if (usable.length) props.onChoose?.(usable.slice(0, max));
  };
  const toggleSelect = (runId: string, range_ = false) => {
    if (range_ && selectionAnchor.current) {
      const from = library.locate(selectionAnchor.current);
      const to = library.locate(runId);
      if (from && to) {
        const a = flatIndexOf(layout, from.section, from.index);
        const b = flatIndexOf(layout, to.section, to.index);
        const ids: string[] = [];
        for (let flat = Math.min(a, b); flat <= Math.max(a, b); flat += 1) {
          const at = locateFlat(layout, flat);
          const row = at ? library.rowAt(at.section, at.index) : undefined;
          if (row) ids.push(row.runId);
        }
        setSelected((current) => [...current, ...ids.filter((id) => !current.includes(id))].slice(0, picker ? max : LAB_TAKE_SELECT_MAX));
        return;
      }
    }
    selectionAnchor.current = runId;
    setSelected((current) => (current.includes(runId) ? current.filter((id) => id !== runId) : picker && current.length >= max ? (max === 1 ? [runId] : current) : [...current, runId]));
  };
  const activate = useCallback((runId: string, how: { toggle: boolean; range: boolean; double: boolean }) => {
    const located = library.locate(runId);
    if (located) focusAt(located.section, located.index, false);
    if (how.toggle || how.range || selectMode) {
      toggleSelect(runId, how.range);
      return;
    }
    if (picker) {
      const row = rowOf(runId);
      if (max > 1 && !how.double) toggleSelect(runId);
      else if (row && how.double) choose([row]);
      else selectionAnchor.current = runId;
      return;
    }
    open(runId, true);
  }, [library, layout, selectMode, picker, max, selected, query, openTake]);
  const onToggleSelect = useCallback((runId: string, range_: boolean) => toggleSelect(runId, range_), [library, layout, selected, picker, max]);

  /* ── curation in bulk: one PATCH at a time, the first refusal stops it, nothing retried ── */
  const applyRow = (run: LabRunListing) => {
    const known = rowOf(run.runId);
    if (!known) return;
    const next = { ...known, starred: run.starred, tags: run.tags, hasNote: run.note !== "" };
    seen.current.set(next.runId, next);
    library.patchRow(next);
  };
  const runBatch = async (ids: readonly string[], patchOf: (row: LabTakeRow | undefined, runId: string) => { starred?: boolean; tags?: readonly string[] } | { refused: string } | null) => {
    setBatch({ progress: `0 / ${ids.length}`, message: null });
    let done = 0;
    for (const runId of ids) {
      const row = rowOf(runId);
      const patch = patchOf(row, runId);
      if (!patch) { done += 1; continue; }
      if ("refused" in patch) {
        setBatch({ progress: `${done} / ${ids.length}`, message: `${runId.slice(0, 8)}: ${patch.refused}` });
        reloadFacets();
        return;
      }
      try {
        await patchLabRunCuration(runId, patch);
        const known = rowOf(runId) ?? row;
        if (known) {
          const next = { ...known, ...(patch.starred !== undefined ? { starred: patch.starred } : {}), ...(patch.tags ? { tags: patch.tags } : {}) };
          seen.current.set(runId, next);
          library.patchRow(next);
        }
        done += 1;
        setBatch({ progress: `${done} / ${ids.length}`, message: null });
      } catch (cause) {
        setBatch({ progress: `${done} / ${ids.length}`, message: `${runId.slice(0, 8)}: ${cause instanceof Error ? cause.message : String(cause)}` });
        reloadFacets();
        return;
      }
    }
    setBatch({ progress: null, message: null });
    reloadFacets();
  };
  const star = (value: boolean, ids: readonly string[]) => void runBatch(ids, () => ({ starred: value }));
  /*
   * TAG… ADDS ONE TAG TO EACH SELECTED TAKE'S OWN TAGS, READ FRESH (review, 2026-09-28). The PATCH replaces a
   * take's whole tag list, and a selected take the page has not loaded (a selection kept in this tab across a
   * new search, a remount or a reload) was sent `{tags:[newTag]}`, wiping its "keeper". Every selected take's
   * current tags are read first (`ids=`, which ignores the search, 120 at a time), so a take never loaded here,
   * or tagged since in another tab, keeps what it has; a take that is gone stops the batch in words.
   */
  const tagAll = (tag: string) => void (async () => {
    const ids = [...selected];
    setBatch({ progress: `reading ${ids.length}…`, message: null });
    const current = new Map<string, LabTakeRow>();
    try {
      for (let at = 0; at < ids.length; at += LAB_TAKE_READ_IDS) {
        const chunk = ids.slice(at, at + LAB_TAKE_READ_IDS).filter((id) => RUN_ID.test(id));
        if (!chunk.length) continue;
        const response = await fetch(`/api/lab/runs?ids=${chunk.join(",")}&fields=tile`, { cache: "no-store" });
        if (!response.ok) throw new Error(await readLabError(response));
        for (const row of ((await response.json()) as { runs: LabTakeRow[] }).runs) current.set(row.runId, row);
      }
    } catch (cause) {
      setBatch({ progress: null, message: `The selected takes' tags could not be read, so none was written: ${cause instanceof Error ? cause.message : String(cause)}` });
      return;
    }
    for (const row of current.values()) {
      seen.current.set(row.runId, row);
      library.patchRow(row);
    }
    await runBatch(ids, (_row, runId) => {
      const row = current.get(runId);
      if (!row) return { refused: "this take is no longer in the Lab; nothing was written to it or after it." };
      return row.tags.some((entry) => entry.toLowerCase() === tag.toLowerCase()) ? null : { tags: [...row.tags, tag] };
    });
  })();

  /*
   * ── delete: the Trash, Restore, Delete permanently ──
   * The dialog reads the server's manifest before anything moves (use-take-delete.ts). What moved leaves the
   * grid, the selection and the inspector at once, and the counts are read again; a move to the Trash is
   * said in the toolbar with its Undo.
   */
  const deletion = useTakeDelete((outcome) => {
    const gone = new Set(outcome.ids);
    setSelected((current) => current.filter((id) => !gone.has(id)));
    library.dropRows(outcome.ids);
    if (openTake && gone.has(openTake)) open(null, true);
    if (quickLook && gone.has(quickLook)) setQuickLook(null);
    setDeleted({ action: outcome.action, ids: outcome.ids, error: null, kept: outcome.kept });
    const n = outcome.ids.length;
    const stayed = outcome.kept ? ` ${outcome.kept} file${outcome.kept === 1 ? "" : "s"} of them could not be removed.` : "";
    setAnnounce(outcome.action === "trash" ? `${n} moved to the Trash.` : outcome.action === "restore" ? `${n} restored.` : `${n} deleted permanently.${stayed}`);
    reloadFacets();
    setTrashRead((value) => value + 1);
  });
  const trashView = !picker && labTakeTrash(queryTerms) === "trashed";
  /* In the Trash: what earlier deletes left on disk (a file its purge could not remove), read from the server. */
  useEffect(() => {
    if (!trashView || !mounted) { setLeftovers(null); return; }
    const controller = new AbortController();
    fetch("/api/lab/runs/delete-manifest?leftovers=1", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const manifest = (await response.json()) as { takes?: { runId: string; refusal: unknown; remove: { files: { files: number; bytes: number }[] } }[] };
        const takes = (manifest.takes ?? []).filter((take) => !take.refusal && take.remove.files.length > 0);
        const files = takes.flatMap((take) => take.remove.files);
        setLeftovers(takes.length ? { ids: takes.map((take) => take.runId), files: files.reduce((sum, file) => sum + file.files, 0), bytes: files.reduce((sum, file) => sum + file.bytes, 0) } : null);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [trashView, mounted, trashRead]);
  const askDelete = (ids: readonly string[]) => { if (ids.length) void deletion.open(trashView ? "purge" : "trash", ids); };
  const restoreTakes = (ids: readonly string[]) => void deletion.restore(ids).then((error) => { if (error) setDeleted({ action: "restore", ids, error }); });
  const undoTrash = () => { if (deleted?.action === "trash") restoreTakes(deleted.ids); };

  /* ── keys ── */
  const flatCount = layout.sections.reduce((sum, entry) => sum + entry.count, 0);
  const perform = (action: LabTakeKeyAction) => {
    const position = focusedPosition();
    const focusedRow = position ? library.rowAt(position.section, position.index) : undefined;
    switch (action.kind) {
      case "focus-search": inputRef.current?.focus(); return;
      case "escape":
        if (quickLook) setQuickLook(null);
        else if (selected.length) setSelected([]);
        else if (!picker && openTake) open(null, true);
        else inputRef.current?.blur();
        return;
      case "move": {
        if (!position) { if (flatCount) focusByKey(0, 0); return; }
        let target: { section: number; index: number } | null = null;
        if (action.dx) target = locateFlat(layout, flatIndexOf(layout, position.section, position.index) + action.dx);
        else {
          const row = rowOfTile(layout, position.section, position.index);
          const column = position.index % layout.columns;
          let next = row + action.dy;
          while (next >= 0 && next < layout.rows.length && layout.rows[next].kind !== "tiles") next += action.dy;
          const entry = layout.rows[next];
          if (entry) target = tileAt(layout, next, Math.min(column, entry.count - 1));
        }
        if (target) {
          focusByKey(target.section, target.index);
          const row = library.rowAt(target.section, target.index);
          if (action.extend && row) toggleSelect(row.runId, true);
        }
        return;
      }
      case "page": {
        if (!position) return;
        const rows = Math.max(1, Math.floor((range.height || 600) / layout.pitch));
        const flat = flatIndexOf(layout, position.section, position.index) + action.direction * rows * layout.columns;
        const target = locateFlat(layout, Math.max(0, Math.min(flatCount - 1, flat)));
        if (target) focusByKey(target.section, target.index);
        return;
      }
      case "edge": {
        if (action.to === "home") {
          if (library.pending) library.mergeNew();
          writeScroll(0);
          if (flatCount) focusByKey(0, 0);
        } else if (flatCount) {
          const target = locateFlat(layout, flatCount - 1);
          if (target) focusByKey(target.section, target.index);
        }
        return;
      }
      case "day": {
        const section = position ? position.section + action.direction : 0;
        if (layout.sections[section]) {
          writeScroll(layout.offsets[layout.sectionRow[section]]);
          focusAt(section, 0, false);
          follow(section, 0);
        }
        return;
      }
      case "open":
        if (!focusedRow) return;
        if (picker) choose(selected.length && max > 1 ? selected.map(rowOf).filter((row): row is LabTakeRow => Boolean(row)) : [focusedRow]);
        else open(focusedRow.runId, true);
        return;
      case "quick-look": if (focusedRow && focusedRow.status === "succeeded" && focusedRow.output) setQuickLook(focusedRow.runId); return;
      case "toggle-select": if (focusedRow) toggleSelect(focusedRow.runId); return;
      case "star": {
        if (selected.length) star(!selected.every((id) => rowOf(id)?.starred), selected);
        else if (focusedRow) star(!focusedRow.starred, [focusedRow.runId]);
        return;
      }
      case "tag":
      case "note":
        if (!openTake && focusedRow) open(focusedRow.runId, true);
        setFocusRequest({ what: action.kind, at: Date.now() });
        return;
      case "compare":
        if (selected.length >= 2 && selected.length <= 4) props.onCompareMany?.(selected);
        else if (focusedRow) props.onCompare?.(focusedRow.parentRunId, focusedRow.runId);
        return;
      case "visualize":
        if (focusedRow && focusedRow.status === "succeeded" && focusedRow.output?.mediaKind === "video") props.onVisualize?.(focusedRow.runId);
        return;
      case "receipt": if (focusedRow) globalThis.window?.open(`/runs/${focusedRow.runId}`, "_blank", "noopener"); return;
      case "scrub":
        if (focusedRow) setScrub((current) => ({ runId: focusedRow.runId, cell: Math.max(0, Math.min(8, (current?.runId === focusedRow.runId ? current.cell : 4) + action.direction)) }));
        return;
      case "density": setDensity(action.density); store(DENSITY_KEY, action.density); return;
      case "delete":
        /* It only asks: the dialog says what would move and nothing does until its button is pressed. */
        if (picker) return;
        askDelete(selected.length ? selected : focusedRow ? [focusedRow.runId] : openTake ? [openTake] : []);
        return;
      case "help": setKeySheet(true); return;
      default: return;
    }
  };
  const performRef = useRef(perform);
  performRef.current = perform;
  const onKey = (event: KeyboardEvent | ReactKeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const root = rootRef.current;
    /*
     * A picker's Escape with takes chosen clears them and goes no further, from anywhere in it (the search box
     * too), so the dialog's own Escape does not close it and throw them away (review, 2026-09-28: three of four
     * chosen from deep history, lost to one key). Only an empty picker closes on Escape. Quick look's own
     * Escape is left to Quick look.
     */
    if (picker && event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !quickLook && selected.length) {
      event.preventDefault();
      event.stopPropagation();
      setSelected([]);
      setAnnounce("Nothing chosen.");
      return;
    }
    if (!picker && target && target !== globalThis.document?.body && !root?.contains(target)) return;
    const action = labTakeKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target }, picker ? "picker" : "browser");
    if (!action) return;
    event.preventDefault();
    performRef.current(action);
  };
  useEffect(() => {
    if (picker || !mounted) return;
    const view = globalThis.window;
    const listener = (event: KeyboardEvent) => onKey(event);
    view?.addEventListener("keydown", listener);
    return () => view?.removeEventListener("keydown", listener);
  }, [picker, mounted]);

  /* ── what the page draws ── */
  const problems: LabTakeSearchProblem[] = [
    ...parsedText.diagnostics.map((entry) => ({ ...entry })),
    ...(facetsState.problem && facetsState.problem.at && !textErrors.length
      ? [{ start: facetsState.problem.at.start, end: facetsState.problem.at.end, severity: "error" as const, message: facetsState.problem.message, suggestion: facetsState.problem.suggestion ?? undefined, inLock: facetsState.problem.at.in === "lock" }]
      : facetsState.problem && !textErrors.length ? [{ start: 0, end: 0, severity: "error" as const, message: facetsState.problem.message }] : []),
  ];
  const dim = textErrors.length > 0 || Boolean(facetsState.problem) || (facetsState.loading && !facets);
  const quickRow = quickLook ? rowOf(quickLook) ?? null : null;
  /* Where the Quick look's take sits among the grid's takes, for its "n / N". */
  const quickLocated = quickLook ? library.locate(quickLook) : null;
  const quickPosition = quickLocated ? { index: flatIndexOf(layout, quickLocated.section, quickLocated.index), total: layout.sections.reduce((sum, section) => sum + section.count, 0) } : null;
  const focusedRunId = focus?.runId ?? (() => { const at = focusedPosition(); return at ? library.rowAt(at.section, at.index)?.runId ?? null : null; })();
  const staleSet = library.stale;
  const tagSuggestions = facets?.facets.tags.map((entry) => entry.value) ?? [];
  const hidden = selected.filter((id) => { const row = rowOf(id); return row ? !queryTerms.every((term) => labTakeTermMatches({ ...row, noted: row.hasNote }, term)) : false; }).length;

  const renderTile = (section: number, index: number): ReactNode => {
    const row = library.rowAt(section, index);
    const runId = row?.runId ?? "";
    const common = {
      focused: runId !== "" && runId === focusedRunId,
      selected: runId !== "" && selected.includes(runId),
      open: runId !== "" && runId === openTake,
      stale: runId !== "" && staleSet.has(runId),
      rest,
      terms: queryTerms,
      ineligible: row ? (picked.includes(row.runId) ? "already chosen" : eligible?.(row) ?? null) : null,
      onActivate: activate,
      onToggleSelect,
    };
    if (density === "List") return <LabTakeListRow row={row} now={now} {...common} />;
    /* A tile mounted outside the view waits for the scroll to rest before asking for its poster: the view's first. */
    const at = rowOfTile(layout, section, index);
    const inView = at >= range.vFirst && at <= range.vLast;
    return (
      <LabTakeTile
        row={row}
        density={density}
        mediaH={mediaH}
        captionH={captionH}
        cell={scrub && scrub.runId === runId ? scrub.cell : null}
        now={row && (row.status === "running" || density === "L") ? now : null}
        scrub={pointerFine}
        waitPoster={!inView && !scrollIdle}
        {...common}
      />
    );
  };
  const dayRows = (section: number): LabTakeRow[] => {
    const rows: LabTakeRow[] = [];
    for (let index = 0; index < (layout.sections[section]?.count ?? 0); index += 1) {
      const row = library.rowAt(section, index);
      if (row) rows.push(row);
    }
    return rows;
  };
  /* "Select day" selects the WHOLE day (review, 2026-09-28: it took the loaded 120 of 246, and a batch ★ or Tag… then wrote half the day): its pages are read first. */
  useEffect(() => {
    if (!selectingDay) return;
    const section = layout.sections.findIndex((entry) => entry.day === selectingDay);
    if (section < 0) { setSelectingDay(null); return; }
    if (!library.complete(section)) {
      library.ensure(section, layout.sections[section].count - 1);
      return;
    }
    const ids = dayRows(section).map((row) => row.runId);
    setSelected((current) => [...current, ...ids.filter((id) => !current.includes(id))].slice(0, LAB_TAKE_SELECT_MAX));
    setSelectingDay(null);
    setAnnounce(`${Math.min(ids.length, LAB_TAKE_SELECT_MAX).toLocaleString("en-US")} takes of ${labDayHeading(selectingDay)} selected.`);
  }, [selectingDay, library.version, layout]);

  const renderHeader = (section: number, sticky: boolean): ReactNode => {
    const entry = layout.sections[section];
    if (!entry) return null;
    const loadedRows = dayRows(section);
    const complete = loadedRows.length === entry.count;
    const stars = loadedRows.filter((row) => row.starred).length;
    const flying = loadedRows.filter((row) => !isLabTerminal(row.status)).length;
    const allSelected = complete && loadedRows.length > 0 && loadedRows.every((row) => selected.includes(row.runId));
    const selecting = selectingDay === entry.day;
    const capped = entry.count > LAB_TAKE_SELECT_MAX;
    return (
      <div data-take-day={entry.day} className={cn("flex h-8 items-center gap-2 border-b border-line/50 px-1 text-meta", sticky && "bg-bg")}>
        <span className="font-semibold uppercase tracking-wider text-fg/90">{labDayHeading(entry.day)}</span>
        <span className="text-muted">· {entry.count.toLocaleString("en-US")} take{entry.count === 1 ? "" : "s"}{complete && stars ? ` · ${stars} ★` : ""}{complete && flying ? ` · ${flying} in flight` : ""}</span>
        {!picker && (
          <button
            type="button"
            aria-pressed={allSelected}
            disabled={selecting}
            title={capped ? `A selection holds at most ${LAB_TAKE_SELECT_MAX} takes; this day has ${entry.count.toLocaleString("en-US")}.` : undefined}
            onClick={() => (allSelected ? setSelected((current) => current.filter((id) => !loadedRows.some((row) => row.runId === id))) : setSelectingDay(entry.day))}
            className="focusable ml-auto rounded px-1.5 text-2xs text-muted hover:text-fg disabled:opacity-70"
          >
            {selecting ? `selecting ${Math.min(entry.count, LAB_TAKE_SELECT_MAX).toLocaleString("en-US")}…` : allSelected ? "☑ unselect day" : capped ? `☐ select ${LAB_TAKE_SELECT_MAX} of the day` : "☐ select day"}
          </button>
        )}
      </div>
    );
  };

  const total = facets?.total ?? null;
  const universe = facets?.universe ?? null;
  const asOf = facets ? new Date(facets.asOf).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  const sortOld = queryTerms.some((term) => term.key === "sort" && term.values[0] === "old");
  const setSort = (old: boolean) => {
    const parsed = parseLabTakeQuery(text, ctx);
    const cleared = labTakeWithout(text, parsed, (term) => term.key === "sort");
    edit(old ? `${cleared} sort:old`.trim() : cleared);
  };
  const starredOn = queryTerms.some((term) => term.key === "is" && !term.negated && term.values.length === 1 && term.values[0] === "starred");
  const filtersCount = parsedText.terms.filter((term) => term.key !== "word" && term.key !== "phrase" && term.key !== "sort").length;
  const ticks = dayRailTicks(layout);
  const currentSection = range.sticky ?? 0;
  const jumpToDay = (day: string) => {
    const section = layout.sections.findIndex((entry) => entry.day === day);
    if (section >= 0) { writeScroll(layout.offsets[layout.sectionRow[section]]); focusAt(section, 0, false); }
  };
  const countLine = (
    <span className="min-w-0 truncate text-meta text-muted" aria-live="polite">
      {total === null ? "…" : (
        <>
          <span className="font-semibold tabular-nums text-fg">{total.toLocaleString("en-US")}</span>
          {universe !== null && universe !== total ? <> of <span className="tabular-nums">{universe.toLocaleString("en-US")}</span></> : null}{` take${total === 1 ? "" : "s"}`}
          {facets && facets.inFlight > 0 ? <> · {facets.inFlight} in flight</> : null}
          {asOf ? <> · as of {asOf}</> : null}
        </>
      )}
    </span>
  );
  const pill = library.pending > 0 && (
    <button type="button" onClick={() => { writeScroll(0); library.mergeNew(); }} className={chipClass(true, "xs", "shrink-0")}>
      {`▲ ${library.pendingMore ? "200+" : library.pending} new take${library.pending === 1 && !library.pendingMore ? "" : "s"}`}
    </button>
  );
  const densityControl = (
    <Segmented label="Density" value={density} onChange={(value) => { setDensity(value); store(DENSITY_KEY, value); }}
      options={[{ id: "S", label: "S", title: "small (1)" }, { id: "M", label: "M", title: "medium (2)" }, { id: "L", label: "L", title: "large (3)" }, { id: "List", label: "≡", title: "list (4)" }]} />
  );
  const sortControl = <Segmented label="Order" value={sortOld ? "old" : "new"} onChange={(value) => setSort(value === "old")} options={[{ id: "new", label: "New" }, { id: "old", label: "Old" }]} />;
  const restControl = (
    <Segmented label="A clip rests on" value={rest} onChange={(value) => { setRest(value); store(REST_KEY, value); }}
      options={[{ id: "auto", label: "Auto", title: "an i2v take on its last frame, anything else on its middle" }, { id: "first", label: "First" }, { id: "mid", label: "Mid" }, { id: "last", label: "Last" }]} />
  );
  const suggestFacets = facets?.facets ? { ...facets.facets, days: facets.days } : null;
  const search = (
    <LabTakeSearch id={picker ? "take-picker-search" : "take-search"} text={text} onText={onText} lock={lock} lockLabel={lockLabel} facets={suggestFacets} problems={problems} inputRef={inputRef} />
  );
  const rail = <LabTakeFacets text={text} ctx={ctx} facets={facets} onEdit={edit} onJumpDay={jumpToDay} />;
  const inspectorHandoffs = {
    onUseAsInput: props.onUseAsInput,
    onSendToVideo: props.onSendToVideo,
    onSendClip: props.onSendClip ? (tool: "upscale" | "v2v" | "retake" | "extend", row: LabTakeRow) => props.onSendClip!(tool, { descriptor: { kind: "lab-run", runId: row.runId }, label: `Lab ${row.mode} · ${row.runId.slice(0, 8)}`, mediaKind: "video", preview: row.output ? row.output.ref : null }) : undefined,
    onVisualize: props.onVisualize,
    onCompare: props.onCompare,
    onLadder: props.onLadderMany,
    onDelete: (runId: string) => void deletion.open("trash", [runId]),
    onRestore: (runId: string) => restoreTakes([runId]),
    onPurge: (runId: string) => void deletion.open("purge", [runId]),
  };
  const stepOpen = (direction: 1 | -1) => {
    if (!openTake) return;
    const located = library.locate(openTake);
    if (!located) return;
    const target = locateFlat(layout, flatIndexOf(layout, located.section, located.index) + direction);
    const row = target ? library.rowAt(target.section, target.index) : undefined;
    if (target) focusAt(target.section, target.index);
    if (row) open(row.runId, false);
  };
  /* A note written in Quick look: the grid's row and the facets, as the inspector's own writes do, and the inspector. */
  const quickChanged = (run: LabRunListing) => {
    applyRow(run);
    reloadFacets();
    setQuickCurated(run);
  };
  const neighbour = (direction: 1 | -1) => {
    if (!quickLook) return;
    const located = library.locate(quickLook);
    if (!located) return;
    const target = locateFlat(layout, flatIndexOf(layout, located.section, located.index) + direction);
    const row = target ? library.rowAt(target.section, target.index) : undefined;
    if (target) focusAt(target.section, target.index);
    if (row && row.status === "succeeded" && row.output) setQuickLook(row.runId);
  };
  const inspector = openRow && (
    <LabTakeInspector
      row={openRow}
      tagSuggestions={tagSuggestions}
      focusRequest={focusRequest}
      paused={quickLook !== null}
      onClose={() => open(null, true)}
      onStep={stepOpen}
      place={openPlace.state === "out" ? { state: "out", onShow: () => edit(openPlace.show) } : { state: openPlace.state }}
      rest={rest}
      onQuickLook={() => setQuickLook(openRow.runId)}
      onOpen={(runId) => open(runId, true)}
      onSearch={(q) => edit(q)}
      onChanged={(run) => { applyRow(run); reloadFacets(); }}
      curated={quickCurated}
      onAdmitted={() => reloadFacets()}
      handoffs={inspectorHandoffs}
      className="h-full"
    />
  );

  const gridStyle = { "--take-stage-h": labCompareStageHeight(stageTop) } as CSSProperties;
  const grid = (
    <div
      ref={gridRef}
      className={cn("relative min-w-0", dim && "opacity-60 transition-opacity", selected.length > 0 && !picker && "pb-16")}
      onPointerMove={(event) => { pointerY.current = event.clientY - event.currentTarget.getBoundingClientRect().top; }}
      onPointerLeave={() => { pointerY.current = null; }}
    >
      {mounted && facets && trashView && total === 0 && !facetsState.problem ? (
        <p data-take-trash-empty className="px-2 py-8 text-center text-xs text-muted">The Trash is empty.</p>
      ) : mounted && facets && layout.rows.length > 0 ? (
        <LabTakeGrid layout={layout} range={range} label={picker ? "Takes to choose from" : "The Lab's takes"} renderTile={renderTile} renderHeader={renderHeader} stickySection={stageFit || picker ? range.sticky : null} announce={announce} windowScroll={!stageFit && !picker} />
      ) : mounted && facets && !facetsState.problem && total === 0 && query.trim() ? (
        /*
         * A search that finds nothing says which of its words no take has, and offers what would find takes (the
         * route's `zero`); then how to widen it by hand: every term has to match, so each can be taken out on its
         * own (the rest kept as typed), or the whole search cleared.
         */
        <div data-take-zero className="space-y-2 px-2 py-8 text-center text-xs text-muted">
          <p>
            No take matches this search.
            {facets.zero?.absent.length ? <> No take has {facets.zero.absent.map((entry, index) => <span key={entry.start}>{index ? ", " : ""}<span className="font-mono text-fg">{`“${entry.text}”`}</span></span>)}.</> : null}
          </p>
          {facets.zero && facets.zero.hints.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span>Try</span>
              {facets.zero.hints.map((hint) => (
                <button key={hint.q} type="button" onClick={() => edit(hint.q)} title={`Search: ${hint.q}`} className={chipClass(false, "xs")}>
                  {hint.label} <span className="font-mono tabular-nums text-muted">{hint.count.toLocaleString("en-US")}</span>
                </button>
              ))}
            </div>
          )}
          {(() => {
            const parsedQuery = parseLabTakeQuery(query, ctx);
            const narrowing = parsedQuery.terms.filter((term) => term.key !== "sort");
            return (
              <div data-take-widen className="flex flex-wrap items-center justify-center gap-1.5">
                <span>{narrowing.length > 1 ? "Every word and filter has to match. Take one out:" : "To see more:"}</span>
                {narrowing.length > 1 && narrowing.slice(0, 8).map((term) => {
                  const typed = query.slice(term.start, term.end);
                  return (
                    <button key={`${term.start}:${typed}`} type="button" data-take-widen-term={typed} aria-label={`Search without ${typed}`} title={`Search without ${typed}, keeping the rest`} onClick={() => edit(labTakeWithout(query, parsedQuery, (entry) => entry === term))} className={chipClass(false, "xs", "font-mono")}>
                      ✕ {typed}
                    </button>
                  );
                })}
                <button type="button" data-take-clear-search onClick={() => edit("")} className={buttonClass("subtle", "xs")}>Clear the search</button>
              </div>
            );
          })()}
          {!picker && <p className="text-2xs">Deleted takes wait in the 🗑 Trash, which a search leaves out.</p>}
        </div>
      ) : mounted && facets && !facetsState.problem && total === 0 && !picker ? (
        /* No take at all: where takes come from, with a link to each tool that makes a first one. */
        <div data-take-empty className="mx-auto max-w-xl space-y-2 px-2 py-10 text-center text-meta text-muted">
          <p className="text-sm font-semibold text-fg">No takes yet</p>
          <p>Everything you make in the Lab lands here, newest first, with the recipe that made it.</p>
          <ul className="space-y-1">
            {FIRST_TAKE_TOOLS.map((tool) => (
              <li key={tool.id}>
                <a href={labTabHref(tool.id)} className="focusable font-semibold text-accent hover:underline">{labTab(tool.id).label}</a> {tool.does}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="px-2 py-8 text-center text-xs text-muted">
          {!mounted || (facetsState.loading && !facets) ? "Reading the takes…" : facetsState.problem ? "The search above has a problem; the last good results are kept." : total === 0 ? (lockLabel ? `Nothing to choose yet: this picker shows only ${lockLabel}.` : "No take yet: make one in Image, Image → Video or Text → Video first.") : "…"}
        </p>
      )}
    </div>
  );

  /* ── the picker: search, quick chips, a row of facet chips, the grid, a preview, the footer ── */
  if (picker) {
    const focusedRow = focusedRunId ? rowOf(focusedRunId) : undefined;
    const chosenRows = (selected.length ? selected : focusedRunId ? [focusedRunId] : []).map(rowOf).filter((row): row is LabTakeRow => Boolean(row));
    const reason = focusedRow ? (picked.includes(focusedRow.runId) ? "already chosen" : eligible?.(focusedRow) ?? null) : null;
    const modeChips = (facets?.facets.mode ?? []).filter((entry) => entry.count > 0 || queryTerms.some((term) => term.key === "mode" && term.values.includes(entry.value)));
    /* "finished only" (is:succeeded) as a chip, unless the picker's lock already says so. */
    const finishedOn = queryTerms.some((term) => term.key === "is" && !term.negated && term.values.length === 1 && term.values[0] === "succeeded");
    const lockFinished = parseLabTakeQuery(lock ?? "", ctx).terms.some((term) => term.key === "is" && !term.negated && term.values.includes("succeeded"));
    return (
      <div ref={rootRef} data-take-browser="picker" onKeyDown={(event) => onKey(event)} className="flex h-full min-h-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          {search}
          <span className="pt-2">{countLine}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {(props.quickChips ?? []).map((chip) => <button key={chip.q} type="button" onClick={() => edit(chip.q)} className={chipClass(parseLabTakeQuery(chip.q, ctx).canonical === parsedText.canonical, "xs")}>{chip.label}</button>)}
          {modeChips.map((entry) => {
            const on = queryTerms.some((term) => term.key === "mode" && !term.negated && term.values.includes(entry.value));
            return <button key={entry.value} type="button" aria-pressed={on} onClick={() => edit(labTakeToggleValue(text, ctx, "mode", entry.value))} className={chipClass(on, "xs")}>{entry.value} <span className="font-mono text-muted">{entry.count}</span></button>;
          })}
          <button type="button" aria-pressed={starredOn} onClick={() => edit(labTakeToggleValue(text, ctx, "is", "starred", "toggle", ["starred"]))} className={chipClass(starredOn, "xs")}>★</button>
          {!lockFinished && (
            <button type="button" aria-pressed={finishedOn} title={finishedOn ? "Finished takes only; press to see queued, running and failed ones too" : "Show finished takes only"} onClick={() => edit(labTakeToggleValue(text, ctx, "is", "succeeded", "toggle", ["succeeded"]))} className={chipClass(finishedOn, "xs")}>finished only</button>
          )}
          <span className="ml-auto flex items-center gap-1">{sortControl}{densityControl}</span>
        </div>
        <div className="grid min-h-0 flex-1 gap-2 md:grid-cols-[minmax(0,1fr)_16rem]">
          {/* The day rail moves through time as the Runs tab's does (review, 2026-09-28: 15,000 px of wheel reached two days back). */}
          <div className="flex h-full min-h-0 min-w-0 gap-1.5">
            <div ref={scrollerRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]" style={{ height: "100%" }}>{grid}</div>
            <LabTakeDayRail ticks={ticks} current={currentSection} onJump={(section) => jumpToDay(layout.sections[section]?.day ?? "")} className="h-full" />
          </div>
          <aside className="hidden min-h-0 space-y-1.5 overflow-y-auto md:block">
            {focusedRow ? (
              <>
                <div className="aspect-video overflow-hidden rounded-md bg-bg ring-1 ring-inset ring-line">
                  {focusedRow.status === "succeeded" && focusedRow.output ? <LabTakePoster runId={focusedRow.runId} mode={focusedRow.mode} width={640} rest={rest} alt={`Take ${focusedRow.runId.slice(0, 8)}`} /> : <span className="flex h-full items-center justify-center text-2xs uppercase text-muted">{focusedRow.status}</span>}
                </div>
                <p className="font-mono text-2xs text-muted">{focusedRow.runId.slice(0, 8)} · {focusedRow.mode} · {focusedRow.packageId} · seed {focusedRow.seed}</p>
                <p className="line-clamp-3 text-meta text-fg/85">
                  {(() => {
                    const caption = labTakeCaptionText(focusedRow.promptPreview, queryTerms);
                    return <>{focusedRow.promptCut.start || caption.cutStart ? "…" : ""}<LabTakeHighlighted text={caption.text} terms={queryTerms} /></>;
                  })()}
                </p>
                {reason && <p className="text-2xs text-warm">{reason}</p>}
              </>
            ) : <p className="text-2xs text-muted">Arrows move, Space looks, Enter chooses.</p>}
          </aside>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line/60 pt-2">
          {max > 1 && <span className="mr-auto text-meta text-muted">{selected.length} of {max} chosen{selected.length ? ` · ${selected.map((id) => id.slice(0, 8)).join(", ")}` : ""}</span>}
          {reason && max === 1 && <span className="mr-auto text-meta text-warm">{reason}</span>}
          <button type="button" onClick={() => props.onCancel?.()} className={buttonClass("ghost", "sm")}>Cancel (Esc)</button>
          <button type="button" onClick={() => choose(chosenRows)} disabled={!chosenRows.length || chosenRows.every((row) => picked.includes(row.runId) || Boolean(eligible?.(row)))} className={buttonClass("primary", "sm")}>
            {max > 1 ? `Choose ${Math.min(chosenRows.length, max)} of ${max} (Enter)` : chosenRows[0] ? `Choose ${chosenRows[0].runId.slice(0, 8)} (Enter)` : "Choose (Enter)"}
          </button>
        </div>
        <LabTakeQuickLook row={quickRow} open={quickLook !== null} position={quickPosition} onClose={() => setQuickLook(null)} onNeighbour={neighbour} onChanged={quickChanged} onOpenInInspector={(runId) => { setQuickLook(null); const row = rowOf(runId); if (row) choose([row]); }} />
      </div>
    );
  }

  /* ── the library: toolbar, then rail · grid + day rail · inspector ── */
  return (
    <div ref={rootRef} data-take-browser="library" className="min-w-0 space-y-2" style={gridStyle}>
      <div className="sticky top-(--header-h) z-20 flex min-w-0 flex-wrap items-start gap-2 bg-bg py-1 stage-fit:static stage-fit:py-0">
        {search}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
          <button type="button" onClick={() => setFiltersOpen(true)} className={cn(buttonClass("subtle", "xs"), "stage-fit:hidden")}>Filters{filtersCount ? ` (${filtersCount})` : ""}</button>
          <button type="button" aria-pressed={starredOn} aria-label="Starred takes only" title="Starred takes only (starred)" onClick={() => edit(labTakeToggleValue(text, ctx, "is", "starred", "toggle", ["starred"]))} className={cn(chipClass(starredOn, "xs"), "stage-fit:hidden")}>★</button>
          <button type="button" aria-pressed={selectMode} onClick={() => setSelectMode((value) => !value)} className={cn(chipClass(selectMode, "xs"), "sm:hidden")}>Select</button>
          {countLine}
          <button type="button" aria-label="Read the takes again" title="Read the counts and the takes again" onClick={() => reloadFacets()} className={buttonClass("ghost", "xs")}>⟳</button>
          <button type="button" data-take-trash-toggle aria-pressed={trashView} title={trashView ? "Back to the takes" : "The Trash: deleted takes, not yet emptied (is:trashed)"} onClick={() => edit(labTakeToggleValue(text, ctx, "is", "trashed", "toggle", ["trashed"]))} className={chipClass(trashView, "xs")}>🗑 Trash</button>
          {deleted && (
            <span data-take-deleted className={cn("text-2xs", deleted.error ? "text-danger" : "text-muted")} aria-live="polite">
              {deleted.error ?? (deleted.action === "trash" ? `${deleted.ids.length} moved to the Trash` : deleted.action === "restore" ? `${deleted.ids.length} restored` : `${deleted.ids.length} deleted permanently${deleted.kept ? `; ${deleted.kept} file${deleted.kept === 1 ? "" : "s"} stayed on disk` : ""}`)}
              {!deleted.error && deleted.action === "trash" && <> · <button type="button" onClick={undoTrash} className="focusable text-accent hover:underline">Undo</button></>}
              {" "}<button type="button" aria-label="Dismiss" onClick={() => setDeleted(null)} className="focusable text-muted hover:text-fg">✕</button>
            </span>
          )}
          {pill}
          {sortControl}
          {densityControl}
          <span className="hidden xl:inline-flex">{restControl}</span>
          <button type="button" aria-label="Keys and filters" title="Keys and filters (?)" onClick={() => setKeySheet(true)} className={cn(buttonClass("ghost", "xs"), "hidden sm:inline-flex")}>?</button>
        </div>
        <div className="hidden min-w-0 basis-full sm:block"><LabTakeSearchExamples text={text} ctx={ctx} facets={suggestFacets} onText={onText} onHelp={() => setKeySheet(true)} /></div>
      </div>
      {trashView && (
        <div data-take-trash-banner className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warm/40 bg-warm/10 px-3 py-2 text-meta">
          <span className="font-semibold text-warm">The Trash</span>
          <span className="text-fg/85">
            {total === null ? "…" : total === 0
              ? "Deleted takes wait here, in no listing or picker and with nothing removed, until you restore them or delete them permanently."
              : `${total.toLocaleString("en-US")} take${total === 1 ? "" : "s"}: in no listing or picker, and nothing of ${total === 1 ? "it" : "them"} removed yet. Restore puts a take back; Delete permanently removes it and everything that goes with it.`}
          </span>
          {leftovers && (
            <span data-take-trash-leftovers className="flex flex-wrap items-center gap-x-2 text-warm">
              {`${leftovers.ids.length} take${leftovers.ids.length === 1 ? "" : "s"} deleted before left ${leftovers.files} file${leftovers.files === 1 ? "" : "s"} on disk (${labBytesText(leftovers.bytes)}).`}
              <button type="button" data-take-finish-deleting onClick={() => void deletion.open("purge", leftovers.ids)} className={buttonClass("danger", "xs")}>Finish deleting…</button>
            </span>
          )}
          <span className="ml-auto flex items-center gap-1">
            <button type="button" onClick={() => edit(labTakeToggleValue(text, ctx, "is", "trashed", "toggle", ["trashed"]))} className={buttonClass("ghost", "xs")}>Back to the takes</button>
            <button type="button" data-take-empty-trash onClick={() => void deletion.open("purge", "trash")} disabled={!total} className={buttonClass("danger", "xs")}>Empty the Trash…</button>
          </span>
        </div>
      )}
      <div
        ref={stageRef}
        data-take-stage
        className={cn(
          "grid min-w-0 gap-3 stage-fit:h-(--take-stage-h)",
          openRow && stageFit ? "stage-fit:grid-cols-[13rem_minmax(0,1fr)_26rem] 2xl:stage-fit:grid-cols-[15rem_minmax(0,1fr)_30rem]" : "stage-fit:grid-cols-[13rem_minmax(0,1fr)] 2xl:stage-fit:grid-cols-[15rem_minmax(0,1fr)]",
        )}
      >
        <aside className="hidden min-h-0 overflow-y-auto pr-1 stage-fit:block">{rail}</aside>
        <section className="relative flex min-h-0 min-w-0 gap-1.5">
          <div ref={scrollerRef} className="min-h-0 min-w-0 flex-1 stage-fit:overflow-y-auto stage-fit:[scrollbar-gutter:stable]">
            {grid}
          </div>
          <LabTakeDayRail ticks={ticks} current={currentSection} onJump={(section) => jumpToDay(layout.sections[section]?.day ?? "")} className="sticky top-[calc(var(--header-h)_+_3rem)] hidden h-[60dvh] sm:block stage-fit:relative stage-fit:top-0 stage-fit:h-full" />
          <LabTakeTray
            ids={selected}
            rowOf={rowOf}
            hidden={hidden}
            unknown={selected.filter((id) => !rowOf(id)).length}
            progress={batch.progress}
            message={batch.message}
            onCompare={props.onCompareMany}
            onLadder={props.onLadderMany}
            onStar={(value) => star(value, selected)}
            onTag={tagAll}
            onClear={() => { setSelected([]); setBatch({ progress: null, message: null }); }}
            trash={trashView}
            onDelete={(ids) => void deletion.open("trash", ids)}
            onRestore={restoreTakes}
            onPurge={(ids) => void deletion.open("purge", ids)}
            className="fixed inset-x-2 bottom-[calc(var(--transport-h)_+_0.5rem)] z-30 stage-fit:absolute stage-fit:inset-x-0 stage-fit:bottom-0 stage-fit:z-20"
          />
        </section>
        {openRow && stageFit && <aside className="min-h-0 min-w-0 overflow-hidden rounded-lg border border-line bg-panel">{inspector}</aside>}
      </div>
      {openRow && !stageFit && mounted && (
        <Modal open onClose={() => open(null, true)} className="max-w-3xl! p-0">
          <div className="h-[85vh]">{inspector}</div>
        </Modal>
      )}
      <Modal open={filtersOpen} onClose={() => setFiltersOpen(false)} className="max-w-md!">
        <div className="max-h-[80vh] space-y-3 overflow-y-auto p-3">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Filters</h2><button type="button" onClick={() => setFiltersOpen(false)} className={buttonClass("ghost", "xs")}>✕</button></div>
          {filtersOpen && <LabTakeSearchExamples text={text} ctx={ctx} facets={suggestFacets} onText={onText} />}
          {rail}
          <button type="button" onClick={() => setFiltersOpen(false)} className={buttonClass("primary", "sm", "w-full")}>Show {total === null ? "the" : total.toLocaleString("en-US")} takes</button>
        </div>
      </Modal>
      <LabTakeQuickLook row={quickRow} open={quickLook !== null} position={quickPosition} onClose={() => setQuickLook(null)} onNeighbour={neighbour} onChanged={quickChanged} onOpenInInspector={(runId) => { setQuickLook(null); open(runId, true); }} />
      <LabTakeKeySheet open={keySheet} onClose={() => setKeySheet(false)} />
      <LabTakeDeleteDialog state={deletion.state} onConfirm={() => void deletion.confirm()} onClose={deletion.close} onRetry={(ids) => void deletion.open("purge", ids)} />
    </div>
  );
}
