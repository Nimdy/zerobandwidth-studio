"use client";
import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, PanelTitle, Select, Spinner, TextInput } from "@/components/ui/primitives";
import { brainBranchWords } from "@/lib/director/brain-story";
import { BRAIN_LABEL, BrainStatus, type BrainGlyph, type BrainKitTone } from "@/components/director-brain/brain-ui";
import {
  BRAIN_NO_FILTER, BRAIN_NO_MODEL, BRAIN_STATE_WORDS, BRAIN_SURFACE_WORDS, brainFilterCount, brainFilterRows,
  type BrainTurnFilter, type DirectorBrainRow,
} from "@/lib/director/turn-trace-view";
import type { DirectorTraceEvent, DirectorTraceOrigin, DirectorTurnTrace } from "@/lib/director/turn-trace";

/**
 * THE TURN HISTORY (Director Brain redesign, 2026-12-01): the chosen scope's Director turns, newest first, running ones
 * on top as the stream reports them. Each row says when, how it ended, who made it (origin), whether it was captured live,
 * and the artist's words whole and wrapped where the list may carry them; otherwise it says why they are not shown, in
 * the row, never behind a hover. Search and filters work over the rows read; "Older turns" reads further back.
 * Keyboard: one tab stop for the rows; ↑ ↓ Home End move, Enter opens.
 */

export interface BrainRunningTurn { readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly events: readonly DirectorTraceEvent[] }

export const BRAIN_ORIGIN_WORDS: Readonly<Record<DirectorTraceOrigin, { readonly label: string; readonly tone: BrainKitTone }>> = {
  production: { label: "Artist", tone: "good" }, evaluation: { label: "Evaluation", tone: "warm" }, experiment: { label: "Experiment", tone: "warm" },
  unknown: { label: "Origin not recorded", tone: "muted" },
};
export const BRAIN_STATE_GLYPH: Readonly<Record<DirectorTurnTrace["state"], BrainGlyph>> = {
  running: "clock", complete: "check", failed: "cross", abandoned: "slash", "recorded-only": "dots",
};

/**
 * WHAT THE ROW SAYS IN PLACE OF THE ARTIST'S WORDS. A null preview does not mean the turn had none: the list carries
 * words only for a production project turn, so a row from the stream, from every captured turn or from the header chat
 * has none here even when the turn does. Only a turn with no user message has no artist words; a replay returned a
 * stored answer and bound no message.
 */
export function brainRowWords(row: Pick<DirectorBrainRow, "preview" | "userMessageId" | "origin" | "projectId" | "summary">): { readonly text: string; readonly shown: boolean; readonly why?: string } {
  if (row.summary.branch === "replay") return { text: "Replayed request: the stored answer was returned again", shown: false, why: "A retried request is answered from the request ledger; no message was written." };
  if (row.preview) return { text: row.preview, shown: true };
  if (row.origin === "unknown") return { text: "Words not shown", shown: false, why: "Recorded before live capture, so who made it was never recorded; its words are withheld." };
  if (row.origin !== "production") return { text: "Words not shown", shown: false, why: "Evaluation and experiment turns never show their words." };
  if (row.userMessageId === null) return { text: "No artist words", shown: false, why: "This turn recorded no artist message." };
  return { text: "Words not shown in the list", shown: false, why: row.projectId ? "This list does not carry the words for this turn; open the turn to read them." : "The header chat's words are not stored with a project and are not shown here." };
}

const when = (iso: string) => { const date = new Date(iso); return Number.isFinite(date.getTime()) ? date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : iso; };
const distinct = (values: readonly (string | null)[]) => [...new Set(values.filter((value): value is string => !!value))].sort();

export function BrainTurnList({ rows, running, selectedId, compareId, state, error, next, windowCut, loadingMore, onSelect, onCompare, onMore, onRetry, otherOrigins = null, onShowOthers, projectNames, showProject, header, footer, technical = false }: {
  rows: readonly DirectorBrainRow[];
  running: readonly BrainRunningTurn[];
  selectedId: string | null;
  compareId: string | null;
  state: "idle" | "loading" | "ready" | "error";
  error: string | null;
  next: string | null;
  windowCut: { readonly messages: number } | null;
  loadingMore: boolean;
  onSelect: (id: string) => void;
  onCompare: (id: string | null) => void;
  onMore: () => void;
  onRetry: () => void;
  /** When the production list is empty: how many other-origin turns this scope holds (read once). */
  otherOrigins?: { readonly count: number; readonly more: boolean } | null;
  onShowOthers?: () => void;
  projectNames?: ReadonlyMap<string, string>;
  /** The every-turn scope: each row names its project, and the project filter appears. */
  showProject?: boolean;
  /** The scope and origin controls, above the search. */
  header?: React.ReactNode;
  /** A note under the list (the capture's retention). */
  footer?: React.ReactNode;
  /** The developer trace inspector's list: branch ids and event counts. Otherwise the plain words. */
  technical?: boolean;
}) {
  const [filter, setFilter] = useState<BrainTurnFilter>(BRAIN_NO_FILTER);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const set = <K extends keyof BrainTurnFilter>(key: K, value: BrainTurnFilter[K]) => setFilter(now => ({ ...now, [key]: value }));
  const shown = useMemo(() => brainFilterRows(rows, filter), [rows, filter]);
  const models = useMemo(() => distinct(rows.map(row => row.summary.model)), [rows]);
  const branches = useMemo(() => distinct(rows.map(row => row.summary.branch)), [rows]);
  const projects = useMemo(() => distinct(rows.map(row => row.projectId)), [rows]);
  const active = brainFilterCount(filter), filtering = active > 0 || !!filter.words.trim();

  const refs = useRef(new Map<string, HTMLButtonElement>());
  const ids = [...running.map(row => row.traceId), ...shown.map(row => row.id)];
  const tabId = selectedId && ids.includes(selectedId) ? selectedId : ids[0] ?? null;
  const onKey = (id: string, event: React.KeyboardEvent) => {
    const index = ids.indexOf(id);
    const target = event.key === "ArrowDown" ? ids[index + 1] : event.key === "ArrowUp" ? ids[index - 1] : event.key === "Home" ? ids[0] : event.key === "End" ? ids.at(-1) : undefined;
    if (!target) return;
    event.preventDefault();
    refs.current.get(target)?.focus();
  };
  const remember = (id: string) => (element: HTMLButtonElement | null) => { if (element) refs.current.set(id, element); else refs.current.delete(id); };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-line/70 px-4 py-3">
        <div className="flex items-baseline justify-between gap-2">
          <PanelTitle as="h2" id="brain-turns-heading" className="text-base">{technical ? "Turns" : "Conversations"}</PanelTitle>
          <span className="text-xs text-muted" data-brain-turn-count="">{filtering ? `${shown.length} of ${rows.length} read` : rows.length ? `${rows.length} read` : "none yet"}{next ? ", more older" : ""}</span>
        </div>
        {header}
        <label className="block">
          <span className="sr-only">Search turns</span>
          <TextInput value={filter.words} onChange={(event) => set("words", event.target.value)} placeholder="Search words, branch, model, id" aria-label="Search turns" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="chip" selected={filtersOpen} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)} data-brain-filters-toggle="">
            {active ? `Filters · ${active} set` : "Filters"}
          </Button>
          {filtering && <Button size="sm" variant="ghost" onClick={() => setFilter(BRAIN_NO_FILTER)} data-brain-filters-clear="">Clear</Button>}
        </div>
        {filtersOpen && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5" data-brain-filters="">
            <label className="col-span-2 flex flex-col gap-1 sm:col-span-1"><span className={BRAIN_LABEL}>Outcome</span>
              <Select size="sm" value={filter.state} onChange={(event) => set("state", event.target.value as BrainTurnFilter["state"])}>
                <option value="any">Any outcome</option>
                {(["complete", "running", "failed", "abandoned", "recorded-only"] as const).map(row => <option key={row} value={row}>{BRAIN_STATE_WORDS[row].label}</option>)}
              </Select>
            </label>
            <label className="col-span-2 flex flex-col gap-1 sm:col-span-1"><span className={BRAIN_LABEL}>Capture</span>
              <Select size="sm" value={filter.capture} onChange={(event) => set("capture", event.target.value as BrainTurnFilter["capture"])}>
                <option value="any">Live or recorded</option><option value="live">Captured live</option><option value="recorded">Recorded only</option>
              </Select>
            </label>
            <label className="col-span-2 flex flex-col gap-1"><span className={BRAIN_LABEL}>Model</span>
              <Select size="sm" value={filter.model} onChange={(event) => set("model", event.target.value)}>
                <option value="">Any model</option><option value={BRAIN_NO_MODEL}>No conversation model</option>
                {models.map(model => <option key={model} value={model}>{model}</option>)}
              </Select>
            </label>
            <label className="col-span-2 flex flex-col gap-1"><span className={BRAIN_LABEL}>Branch or operation that answered</span>
              <Select size="sm" value={filter.branch} onChange={(event) => set("branch", event.target.value)}>
                <option value="">Any branch</option>
                {branches.map(branch => <option key={branch} value={branch}>{branch}</option>)}
              </Select>
            </label>
            {showProject && (
              <label className="col-span-2 flex flex-col gap-1"><span className={BRAIN_LABEL}>Project</span>
                <Select size="sm" value={filter.project} onChange={(event) => set("project", event.target.value)}>
                  <option value="">Any project</option>
                  {projects.map(id => <option key={id} value={id}>{projectNames?.get(id) ?? id}</option>)}
                </Select>
              </label>
            )}
            <label className="flex flex-col gap-1"><span className={BRAIN_LABEL}>From day</span>
              <TextInput type="date" value={filter.from} onChange={(event) => set("from", event.target.value)} aria-label="From day" />
            </label>
            <label className="flex flex-col gap-1"><span className={BRAIN_LABEL}>To day</span>
              <TextInput type="date" value={filter.to} onChange={(event) => set("to", event.target.value)} aria-label="To day" />
            </label>
            <p className="col-span-2 text-xs leading-5 text-muted">Filters apply to the turns read so far; read older turns to search further back.</p>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
        {state === "loading" && rows.length === 0 && <p className="flex items-center gap-2 px-4 py-4 text-sm text-muted" role="status"><Spinner /> Reading the turns…</p>}
        {state === "error" && (
          <div role="alert" className="space-y-2 px-4 py-4">
            <p className="text-sm text-warm">{error ?? "The turns could not be read."}</p>
            <Button size="xs" variant="subtle" onClick={onRetry}>Try again</Button>
          </div>
        )}
        {state === "ready" && rows.length === 0 && running.length === 0 && (
          otherOrigins && otherOrigins.count > 0 ? (
            <div className="space-y-2 px-4 py-4" data-brain-empty="other-origins">
              <p className="text-sm text-muted">{`No artist turns captured here; ${otherOrigins.count}${otherOrigins.more ? "+" : ""} turn${otherOrigins.count === 1 && !otherOrigins.more ? "" : "s"} of other or unrecorded origin.`}</p>
              {onShowOthers && <Button size="xs" variant="subtle" onClick={onShowOthers}>Show them</Button>}
            </div>
          ) : <p className="px-4 py-4 text-sm text-muted" data-brain-empty="">No Director turns in this scope yet. A turn appears here as soon as the Director answers one.</p>
        )}
        {state === "ready" && rows.length > 0 && shown.length === 0 && running.length === 0 && <p className="px-4 py-4 text-sm text-muted" data-brain-empty="filtered">No turn read so far matches the search and filters.</p>}
        <ul aria-label="Director turns, newest first" aria-labelledby="brain-turns-heading" className="divide-y divide-line/50">
          {running.map(turn => (
            <li key={turn.traceId} className={cn("px-2 py-1", selectedId === turn.traceId && "bg-accent/5")}>
              <button type="button" ref={remember(turn.traceId)} tabIndex={tabId === turn.traceId ? 0 : -1} aria-current={selectedId === turn.traceId ? "true" : undefined}
                onClick={() => onSelect(turn.traceId)} onKeyDown={(event) => onKey(turn.traceId, event)} data-brain-running={turn.traceId}
                className="focusable w-full rounded-md px-2 py-2 text-left hover:bg-panel-2/50">
                <span className="flex flex-wrap items-center gap-2">
                  <BrainStatus tone="accent" glyph="clock">Running now</BrainStatus>
                  <span className="text-xs text-muted">{`${turn.events.length} event${turn.events.length === 1 ? "" : "s"} so far`}</span>
                  {turn.origin !== "production" && <BrainStatus tone={BRAIN_ORIGIN_WORDS[turn.origin].tone}>{BRAIN_ORIGIN_WORDS[turn.origin].label}</BrainStatus>}
                </span>
                <span className="mt-1.5 block whitespace-pre-wrap break-words text-sm leading-6 text-fg">{turn.events.at(-1)?.label ?? "Started"}</span>
              </button>
            </li>
          ))}
          {shown.map(row => {
            const selected = selectedId === row.id, compared = compareId === row.id, words = BRAIN_STATE_WORDS[row.state], said = brainRowWords(row);
            return (
              <li key={row.id} className={cn("relative flex items-start gap-1 px-2 py-1", selected && "bg-accent/5")} data-brain-row={row.id}>
                {selected && <span aria-hidden className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent" />}
                <button type="button" ref={remember(row.id)} tabIndex={tabId === row.id ? 0 : -1} aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(row.id)} onKeyDown={(event) => onKey(row.id, event)}
                  className="focusable block min-w-0 flex-1 rounded-md px-2 py-2 text-left hover:bg-panel-2/50">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <time dateTime={row.startedAt} className="text-xs tabular-nums text-muted">{when(row.startedAt)}</time>
                    <BrainStatus tone={words.tone === "violet" ? "accent" : words.tone} glyph={BRAIN_STATE_GLYPH[row.state]}>{words.label}</BrainStatus>
                    {row.origin !== "production" && <BrainStatus tone={BRAIN_ORIGIN_WORDS[row.origin].tone}>{BRAIN_ORIGIN_WORDS[row.origin].label}</BrainStatus>}
                    {row.capture.source !== "live" && row.state !== "recorded-only" && <span className="text-xs text-muted">not captured live</span>}
                    {row.summary.branch === "replay" && <span className="text-xs text-muted">replay</span>}
                    {row.capture.dropped > 0 && <span className="text-xs text-warm">{`${row.capture.dropped} events dropped`}</span>}
                  </span>
                  <span className={cn("mt-1.5 block whitespace-pre-wrap break-words text-sm leading-6", said.shown ? "text-fg" : "italic text-muted")} data-brain-row-words={said.shown ? "shown" : said.text}>{said.text}</span>
                  {!said.shown && said.why && <span className="mt-0.5 block break-words text-xs leading-5 text-muted">{said.why}</span>}
                  <span className="mt-1 block break-words text-xs leading-5 text-muted">
                    {(technical
                      ? [showProject && row.projectId ? projectNames?.get(row.projectId) ?? row.projectId : showProject ? "Header chat" : null, BRAIN_SURFACE_WORDS[row.surface], row.summary.branch, row.summary.model, `${row.capture.events} event${row.capture.events === 1 ? "" : "s"}`]
                      : [showProject && row.projectId ? projectNames?.get(row.projectId) ?? row.projectId : showProject ? "Header chat" : null, `answered by ${brainBranchWords(row.summary.branch)}`]).filter(Boolean).join(" · ")}
                  </span>
                </button>
                {!selected && selectedId && (
                  <Button size="xs" variant="chip" selected={compared} className="mt-2 shrink-0" aria-label={compared ? "Stop comparing this turn" : "Compare this turn with the selected one"}
                    onClick={() => onCompare(compared ? null : row.id)}>
                    {compared ? "Comparing" : "Compare"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {next && (
          <div className="border-t border-line/60 px-4 py-3">
            <Button size="sm" variant="subtle" onClick={onMore} disabled={loadingMore}>{loadingMore ? "Reading…" : "Older turns"}</Button>
          </div>
        )}
        {windowCut && <p className="border-t border-line/60 px-4 py-3 text-xs leading-5 text-warm">Only the newest {windowCut.messages} stored messages are read; older turns are past that window and not listed.</p>}
        {footer && <div className="border-t border-line/60 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
