"use client";

import { useEffect, useRef, useState } from "react";
import { isLabTerminal } from "@/lib/lab/lab-view";
import { labZonedDayBounds } from "@/lib/lab/lab-take-time";
import { LAB_TAKE_SINCE_EVERYTHING, labTakeTermMatches, parseLabTakeQuery } from "@/lib/lab/lab-take-query";
import type { LabTakeFacetsResponse, LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { labTakeSearchParams, readLabTakeProblem } from "@/components/rnd/lab/take-browser/use-take-facets";

/**
 * THE RUNS BROWSER'S ROWS: every take a search holds, in day sections, loaded
 * only where the viewer looks.
 *
 *  - The sections are the local days the facets counted (newest first, or
 *    oldest for `sort:old`), so the grid lays out every take from the first
 *    paint and an unloaded day is exact skeletons.
 *  - A section loads pages of 120 (`fields=tile&from=<dayStart>&to=<nextDay>`,
 *    keyset cursor) once the grid asks for an index in it (`ensure`), and its
 *    rows sit at their index. When a section comes back holding a different
 *    number than its facet count, the facets are read again and the grid keeps
 *    the view anchored (layout.anchorScroll), never jumping.
 *  - At most 3,000 rows are kept: the sections the viewer saw longest ago are
 *    dropped and load again when seen.
 *  - New takes: `since=<head>` every 10 s while the page is visible (5 s while a
 *    loaded take is in flight), never while it is hidden; a search that found
 *    nothing (no head) polls `since=0`. At the top they merge
 *    (the facets are read again; a changed section reloads in place, its old
 *    rows shown until the new ones land); anywhere else they wait behind a pill.
 *  - In flight: every 4 s, `ids=<the loaded unfinished takes>` refreshes those
 *    rows in place. A status change never moves a tile; a take that no longer
 *    matches the search stays, dimmed, until the search changes. This replaces
 *    re-reading the whole first page every 5 s (25 × 160 KB in two minutes).
 *  - Every request has an AbortController, aborted when superseded or unmounted.
 */

const PAGE = 120;
const KEEP = 3_000;
const IN_FLIGHT_MS = 4_000;
const SINCE_MS = 10_000;
const SINCE_ACTIVE_MS = 5_000;

interface SectionState {
  rows: LabTakeRow[];
  nextCursor: string | null;
  complete: boolean;
  loading: boolean;
  /** The facet count the rows were loaded against. */
  count: number;
  /** A newer count arrived: page 1 is read again and replaces the rows when it lands. */
  dirty: boolean;
  /**
   * Bumped by every count change. A load clears `dirty` only when it was a fresh read asked at the current
   * generation: a count that moved while a read was in flight (a second take landing a few seconds after
   * the first) must start another read when that one lands, never be cleared by it (review, 2026-09-28:
   * the newest take never appeared and its slot stayed a skeleton).
   */
  generation: number;
  /** The count a complete section was last re-read for because its rows disagreed with it (one re-read per count). */
  reconciled: number | null;
  seen: number;
  error: string | null;
}

export interface LabTakeLibrary {
  /** The day sections, in display order, with their facet counts. */
  readonly sections: readonly { readonly day: string; readonly count: number }[];
  /** Bumped whenever a row changes, so the grid redraws. */
  readonly version: number;
  readonly rowAt: (section: number, index: number) => LabTakeRow | undefined;
  /** Make sure the rows up to `index` of `section` are loaded (or loading). */
  readonly ensure: (section: number, index: number) => void;
  /** Where a take is, when it is loaded. */
  readonly locate: (runId: string) => { readonly section: number; readonly index: number } | null;
  readonly rowById: (runId: string) => LabTakeRow | undefined;
  /** Newer takes waiting behind the pill, and whether there are more than the 200 read. */
  readonly pending: number;
  readonly pendingMore: boolean;
  readonly mergeNew: () => void;
  /** Takes an in-flight refresh moved out of the search: drawn at half opacity until the search changes. */
  readonly stale: ReadonlySet<string>;
  readonly loadedCount: number;
  readonly error: string | null;
  /** Put a changed row (a curation write's answer) in place. */
  readonly patchRow: (row: LabTakeRow) => void;
  /**
   * Take rows out at once (moved to the Trash, restored out of it, deleted): each day holds that many fewer
   * until the facets, read again by the caller, say what it holds now.
   */
  readonly dropRows: (runIds: readonly string[]) => void;
  /** Whether every row of a section is loaded (its last page read and its count met). */
  readonly complete: (section: number) => boolean;
}

export function useTakeLibrary({
  query,
  lock,
  tz,
  enabled,
  facets,
  facetsVersion,
  reloadFacets,
  atTop,
}: {
  query: string;
  lock?: string | null;
  tz: string | null;
  enabled: boolean;
  facets: LabTakeFacetsResponse | null;
  facetsVersion: number;
  reloadFacets: () => void;
  /** True while the viewer is at the top of the grid with nothing near it held (new takes merge then). */
  atTop: () => boolean;
}): LabTakeLibrary {
  const store = useRef(new Map<string, SectionState>());
  const controllers = useRef(new Set<AbortController>());
  const stale = useRef(new Set<string>());
  const clock = useRef(0);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState({ count: 0, more: false });
  const [error, setError] = useState<string | null>(null);
  const bump = () => setVersion((value) => value + 1);
  const identity = `${query}\u0000${lock ?? ""}\u0000${tz ?? ""}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const live = useRef({ facets, reloadFacets, atTop, query, lock, tz });
  live.current = { facets, reloadFacets, atTop, query, lock, tz };

  const sort = facets?.query.sort ?? "new";
  /*
   * A take an in-flight refresh moved out of the search keeps its place (a
   * status change never moves a tile): its day holds one more slot than the
   * facets now count, until the search changes.
   */
  const heldStale = (day: string) => store.current.get(day)?.rows.filter((row) => stale.current.has(row.runId)).length ?? 0;
  const counted = !facets ? [] : facets.days.map((entry) => ({ day: entry.day, count: entry.count + heldStale(entry.day) }));
  const sections = sort === "old" ? [...counted].reverse() : counted;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  const abortAll = () => {
    for (const controller of controllers.current) controller.abort();
    controllers.current.clear();
  };

  /* A new search: nothing of the old one is kept. */
  useEffect(() => {
    abortAll();
    store.current.clear();
    stale.current.clear();
    setPending({ count: 0, more: false });
    setError(null);
    bump();
  }, [identity]);
  useEffect(() => () => abortAll(), []);

  /* New counts: a section whose count moved reloads in place; a day that left the search is dropped. */
  useEffect(() => {
    if (!facets) return;
    const days = new Map(facets.days.map((entry) => [entry.day, entry.count]));
    let changed = false;
    for (const [day, state] of store.current) {
      const counted = days.get(day);
      const count = counted === undefined ? undefined : counted + state.rows.filter((row) => stale.current.has(row.runId)).length;
      if (count === undefined) {
        store.current.delete(day);
        changed = true;
      } else if (count !== state.count) {
        state.count = count;
        state.dirty = true;
        state.generation += 1;
        changed = true;
        if (!state.loading) void loadPage(day, true);
      } else if (state.complete && !state.loading && state.rows.length !== count && state.reconciled !== count) {
        /* The facets were read again for a section whose rows disagree, and say the same: read its rows again, once for this count. */
        state.reconciled = count;
        void loadPage(day, true);
      }
    }
    if (changed) bump();
  }, [facetsVersion]);

  const params = () => {
    const current = live.current;
    return labTakeSearchParams({ q: current.query, lock: current.lock, tz: current.tz ?? "UTC" });
  };

  const request = async (search: URLSearchParams): Promise<{ ok: true; body: { runs: LabTakeRow[]; nextCursor: string | null; more?: boolean } } | { ok: false; code: string; message: string } | null> => {
    const controller = new AbortController();
    controllers.current.add(controller);
    const asked = identityRef.current;
    try {
      const response = await fetch(`/api/lab/runs?${search.toString()}`, { cache: "no-store", signal: controller.signal });
      if (asked !== identityRef.current) return null;
      if (!response.ok) {
        const problem = await readLabTakeProblem(response);
        return { ok: false, code: problem.code, message: problem.message };
      }
      return { ok: true, body: await response.json() };
    } catch (cause) {
      if (controller.signal.aborted || asked !== identityRef.current) return null;
      return { ok: false, code: "error", message: cause instanceof Error ? cause.message : String(cause) };
    } finally {
      controllers.current.delete(controller);
    }
  };

  /** Read the next page of a day (or, when `fresh`, page 1 again, as many rows as were loaded, to replace them). */
  async function loadPage(day: string, fresh = false): Promise<void> {
    const state = store.current.get(day);
    const tz = live.current.tz;
    if (!state || !tz || state.loading) return;
    state.loading = true;
    const generation = state.generation;
    const search = params();
    const bounds = labZonedDayBounds(day, tz);
    search.set("fields", "tile");
    search.set("from", bounds.from);
    search.set("to", bounds.to);
    search.set("limit", String(fresh ? Math.min(500, Math.max(PAGE, state.rows.length)) : PAGE));
    if (!fresh && state.nextCursor) search.set("cursor", state.nextCursor);
    const answer = await request(search);
    const now = store.current.get(day);
    if (!answer || now !== state) {
      state.loading = false;
      return;
    }
    state.loading = false;
    if (!answer.ok) {
      /* A cursor from before a change of search: start this day again. */
      if (answer.code === "cursor-mismatch") {
        state.rows = [];
        state.nextCursor = null;
        state.complete = false;
      } else {
        state.error = answer.message;
        setError(answer.message);
      }
      bump();
      return;
    }
    state.rows = fresh ? answer.body.runs : [...state.rows, ...answer.body.runs];
    state.nextCursor = answer.body.nextCursor;
    state.complete = !answer.body.nextCursor;
    state.error = null;
    const current = fresh && generation === state.generation;
    if (current) state.dirty = false;
    evict();
    bump();
    /* The count moved while this read was out (or it was a next page): read page 1 again now. */
    if (state.dirty && store.current.get(day) === state) {
      void loadPage(day, true);
      return;
    }
    if (state.complete && state.rows.length !== state.count) live.current.reloadFacets();
  }

  function evict(): void {
    let total = 0;
    for (const state of store.current.values()) total += state.rows.length;
    if (total <= KEEP) return;
    const byAge = [...store.current.entries()].sort((a, b) => a[1].seen - b[1].seen);
    for (const [day, state] of byAge) {
      if (total <= KEEP) break;
      /* What the grid asked for in its last passes is never dropped. */
      if (clock.current - state.seen < 32) continue;
      total -= state.rows.length;
      store.current.delete(day);
    }
  }

  const ensure = (section: number, index: number) => {
    const entry = sectionsRef.current[section];
    if (!entry || !enabled || !live.current.tz) return;
    clock.current += 1;
    let state = store.current.get(entry.day);
    if (!state) {
      state = { rows: [], nextCursor: null, complete: false, loading: false, count: entry.count, dirty: false, generation: 0, reconciled: null, seen: clock.current, error: null };
      store.current.set(entry.day, state);
    }
    state.seen = clock.current;
    if (state.loading || state.error) return;
    if (state.dirty) {
      void loadPage(entry.day, true);
      return;
    }
    if (state.complete || state.rows.length > Math.min(index, entry.count - 1)) return;
    void loadPage(entry.day);
  };

  const rowAt = (section: number, index: number) => {
    const entry = sectionsRef.current[section];
    return entry ? store.current.get(entry.day)?.rows[index] : undefined;
  };

  const locate = (runId: string) => {
    const list = sectionsRef.current;
    for (let section = 0; section < list.length; section += 1) {
      const index = store.current.get(list[section].day)?.rows.findIndex((row) => row.runId === runId) ?? -1;
      if (index >= 0) return { section, index };
    }
    return null;
  };

  const complete = (section: number) => {
    const entry = sectionsRef.current[section];
    const state = entry ? store.current.get(entry.day) : undefined;
    return Boolean(entry && state && !state.dirty && (state.complete || state.rows.length >= entry.count));
  };

  const rowById = (runId: string) => {
    for (const state of store.current.values()) {
      const found = state.rows.find((row) => row.runId === runId);
      if (found) return found;
    }
    return undefined;
  };

  const patchRow = (row: LabTakeRow) => {
    for (const state of store.current.values()) {
      const index = state.rows.findIndex((entry) => entry.runId === row.runId);
      if (index >= 0) state.rows[index] = row;
    }
    bump();
  };

  const dropRows = (runIds: readonly string[]) => {
    const gone = new Set(runIds);
    let changed = false;
    for (const state of store.current.values()) {
      const kept = state.rows.filter((row) => !gone.has(row.runId));
      if (kept.length === state.rows.length) continue;
      state.count = Math.max(0, state.count - (state.rows.length - kept.length));
      state.rows = kept;
      changed = true;
    }
    for (const runId of runIds) stale.current.delete(runId);
    if (changed) bump();
  };

  const loaded = () => [...store.current.values()].flatMap((state) => state.rows);
  const activeIds = loaded().filter((row) => !isLabTerminal(row.status)).map((row) => row.runId).slice(0, 120);
  const activeKey = activeIds.join(",");

  /* In flight: the loaded unfinished takes, in place, every 4 s while any exist. */
  useEffect(() => {
    if (!enabled || !activeKey) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const search = new URLSearchParams({ ids: activeKey, fields: "tile" });
      void request(search).then((answer) => {
        if (!answer || !answer.ok) return;
        const parsed = parseLabTakeQuery(live.current.query, { tz: live.current.tz ?? "UTC", now: new Date() });
        let landed = false;
        for (const fresh of answer.body.runs) {
          const before = rowById(fresh.runId);
          if (before && before.status !== fresh.status) landed = true;
          const facetRow = { ...fresh, noted: fresh.hasNote };
          if (!parsed.terms.every((term) => labTakeTermMatches(facetRow, term))) stale.current.add(fresh.runId);
          patchRowQuiet(fresh);
        }
        bump();
        if (landed) live.current.reloadFacets();
      });
    }, IN_FLIGHT_MS);
    return () => clearInterval(timer);
  }, [activeKey, enabled]);

  const patchRowQuiet = (row: LabTakeRow) => {
    for (const state of store.current.values()) {
      const index = state.rows.findIndex((entry) => entry.runId === row.runId);
      if (index >= 0) state.rows[index] = row;
    }
  };

  /*
   * New takes: since the head, every 10 s while visible (5 s while a loaded take is in flight). A search that
   * found nothing has no head, and polls from the beginning (`since=0`), so an empty `status:failed on:today`
   * or a brand-new Lab shows its first take when it lands (review, 2026-09-28: it stayed empty until edited).
   */
  const head = facets?.head ?? null;
  const nothing = facets !== null && facets.head === null;
  useEffect(() => {
    if (!enabled || (!head && !nothing)) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const search = params();
      search.set("since", head ?? LAB_TAKE_SINCE_EVERYTHING);
      search.set("fields", "tile");
      void request(search).then((answer) => {
        if (!answer || !answer.ok) return;
        if (!answer.body.runs.length) return;
        if (live.current.atTop()) {
          setPending({ count: 0, more: false });
          live.current.reloadFacets();
        } else {
          setPending({ count: answer.body.runs.length, more: Boolean(answer.body.more) });
        }
      });
    }, activeKey ? SINCE_ACTIVE_MS : SINCE_MS);
    return () => clearInterval(timer);
  }, [head, nothing, enabled, Boolean(activeKey)]);

  const mergeNew = () => {
    setPending({ count: 0, more: false });
    live.current.reloadFacets();
  };

  let loadedCount = 0;
  for (const state of store.current.values()) loadedCount += state.rows.length;

  return {
    sections,
    version,
    rowAt,
    ensure,
    locate,
    rowById,
    pending: pending.count,
    pendingMore: pending.more,
    mergeNew,
    stale: stale.current,
    loadedCount,
    error,
    patchRow,
    dropRows,
    complete,
  };
}
