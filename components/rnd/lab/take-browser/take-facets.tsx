"use client";

import { useEffect, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SectionLabel, optionTone } from "@/components/ui/primitives";
import {
  labTakeToggleSet,
  labTakeToggleValue,
  labTakeWithout,
  parseLabTakeQuery,
  type LabTakeQualifier,
  type LabTakeQueryContext,
  type LabTakeTerm,
} from "@/lib/lab/lab-take-query";
import { LAB_TAKE_LANE_LABEL, labTakeMiddleCut, labTakeShortPackage, type LabTakeLaneId } from "@/lib/lab/lab-take-lanes";
import type { LabTakeFacetsResponse } from "@/lib/lab/lab-take-search-server";
import { labDayText } from "@/components/rnd/lab/take-browser/take-day-rail";

/**
 * THE FACET RAIL. Every control EDITS THE SEARCH TEXT (the text is the only
 * source of truth): a click toggles a value into that key's comma list,
 * "only" solos it, and Shift-click adds `-key:value`. Counts are disjunctive
 * (a facet's own choices never shrink its own counts); a value with none stays
 * visible, dimmed, and so does every engine and lane of the whole Lab (or the
 * picker's lock) when the search finds none of it. Views first (a view replaces the search), then Tool,
 * Status, Engine (searchable past eight; a long id cut in its middle, so the
 * words that tell two apart stay), Lane, Starred, Tags (and Untagged),
 * Lineage, Note, and Days (a histogram: a click jumps to that day, Shift-click
 * adds `on:` it). "Clear all" empties the search (a picker's lock stays).
 *
 * MORE FILTERS (2026-11-15, for someone new): Engine, Engine family (the lanes), Made from (the lineage) and Note
 * read package ids and Lab words a first visit has no use for, so they wait behind one button, every value and
 * count unchanged. They open by themselves while one of them is in the search (so a chosen filter is never
 * hidden), and stay open once opened (remembered in this browser after mount; a convenience, inside try/catch).
 */

const RELATION = ["original", "variant", "reproduction"] as const;
const RELATION_LABEL: Readonly<Record<(typeof RELATION)[number], string>> = {
  original: "originals",
  variant: "variations of another take",
  reproduction: "remakes of another take",
};
const MORE_KEY = "zb.rnd.lab.takes.more-filters";

/** Whether the search uses a filter that lives under More filters, so that section must show. */
export function labTakeMoreFiltersInUse(terms: readonly LabTakeTerm[]): boolean {
  return terms.some((term) => term.key === "pkg"
    || (term.key === "is" && term.values.some((value) => (RELATION as readonly string[]).includes(value)))
    || (term.key === "has" && term.values.includes("note")));
}

export interface LabTakeView {
  readonly id: string;
  readonly label: string;
  readonly glyph: string;
  readonly query: string;
  readonly count: number | null;
}

/** The views (lenses): each replaces the search. Counts only where the facets hold them, never guessed. */
export function labTakeViews(facets: LabTakeFacetsResponse | null, searchEmpty: boolean): LabTakeView[] {
  const status = (value: string) => facets?.facets.status.find((entry) => entry.value === value)?.count ?? null;
  const prism = facets?.facets.lane.find((entry) => entry.value === "prism");
  const known = (count: number | null) => (searchEmpty ? count : null);
  return [
    { id: "all", label: "Everything", glyph: "●", query: "", count: facets ? facets.universe : null },
    { id: "starred", label: "Starred", glyph: "★", query: "starred", count: known(facets?.facets.starred.yes ?? null) },
    { id: "clips", label: "Clips", glyph: "▶", query: "is:video", count: null },
    { id: "stills", label: "Stills", glyph: "▣", query: "is:image", count: null },
    { id: "failed", label: "Failed", glyph: "✖", query: "status:failed", count: known(status("failed")) },
    { id: "active", label: "In flight", glyph: "◔", query: "status:active", count: searchEmpty && facets ? facets.inFlight : null },
    ...(prism ? [{ id: "prism", label: "Prism", glyph: "⎘", query: `pkg:${prism.packages.map((id) => `=${id}`).join(",")}`, count: known(prism.count) }] : []),
  ];
}

const number = (value: number) => value.toLocaleString("en-US");

function termState(terms: readonly LabTakeTerm[], key: LabTakeQualifier, value: string, group?: readonly string[]): "in" | "out" | null {
  const inGroup = (term: LabTakeTerm) => !group || term.values.every((entry) => group.includes(entry));
  if (terms.some((term) => term.key === key && !term.negated && inGroup(term) && term.values.includes(value))) return "in";
  if (terms.some((term) => term.key === key && term.negated && term.values.includes(value))) return "out";
  return null;
}

/**
 * An engine's id cut in its middle (review, 2026-09-28: the rail cut "lab-prism-i2v-two-stage-br…" at its end,
 * where the words that tell two engines apart are): the head gives way with an ellipsis, the tail stays whole.
 */
function MiddleCut({ text }: { text: string }) {
  const { head, tail } = labTakeMiddleCut(text);
  return (
    <span className="flex min-w-0">
      <span className="min-w-0 truncate">{head}</span>
      {tail && <span className="shrink-0">{tail}</span>}
    </span>
  );
}

function Value({
  label, name, count, state, onPick, onOnly, title, mono = false,
}: {
  label: ReactNode; name?: string; count: number | null; state: "in" | "out" | null;
  onPick: (event: ReactMouseEvent<HTMLButtonElement>) => void; onOnly: () => void; title?: string; mono?: boolean;
}) {
  const empty = count === 0 && state === null;
  return (
    <li className="group/value flex min-w-0 items-center gap-0.5">
      <button
        type="button"
        aria-pressed={state === "in" ? true : state === "out" ? "mixed" : false}
        title={title ?? "click: toggle · Shift-click: exclude"}
        onClick={onPick}
        className={cn("focusable flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-meta", optionTone(state === "in"), state === "out" && "text-danger line-through decoration-danger/60", empty && "opacity-45")}
      >
        <span className={cn("min-w-0 flex-1 truncate", mono && "font-mono text-2xs")}>{label}</span>
        {count !== null && <span className="shrink-0 font-mono text-2xs tabular-nums text-muted">{number(count)}</span>}
      </button>
      <button type="button" onClick={onOnly} aria-label={`only ${name ?? (typeof label === "string" ? label : "this")}`} className="focusable shrink-0 rounded px-1 text-3xs uppercase tracking-wider text-muted opacity-0 hover:text-fg focus:opacity-100 group-hover/value:opacity-100">only</button>
    </li>
  );
}

function Group({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2 px-1.5">
        <SectionLabel as="h3">{title}</SectionLabel>
        {action}
      </div>
      <ul className="space-y-px">{children}</ul>
    </section>
  );
}

export function LabTakeFacets({
  text,
  ctx,
  facets,
  onEdit,
  onJumpDay,
  className,
}: {
  text: string;
  ctx: LabTakeQueryContext;
  facets: LabTakeFacetsResponse | null;
  onEdit: (next: string) => void;
  onJumpDay: (day: string) => void;
  className?: string;
}) {
  const [engineFilter, setEngineFilter] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    try {
      setMoreOpen(globalThis.localStorage?.getItem(MORE_KEY) === "1");
    } catch {
      /* a convenience only */
    }
  }, []);
  const parsed = parseLabTakeQuery(text, ctx);
  const terms = parsed.terms;
  const moreInUse = labTakeMoreFiltersInUse(terms);
  const showMore = moreOpen || moreInUse;
  const toggleMore = () => {
    const next = !moreOpen;
    setMoreOpen(next);
    try {
      globalThis.localStorage?.setItem(MORE_KEY, next ? "1" : "0");
    } catch {
      /* a convenience only */
    }
  };
  const toggle = (key: LabTakeQualifier, value: string, group?: readonly string[]) => (event: ReactMouseEvent<HTMLButtonElement>) => onEdit(labTakeToggleValue(text, ctx, key, value, event.shiftKey ? "exclude" : "toggle", group));
  const only = (key: LabTakeQualifier, value: string, group?: readonly string[]) => () => onEdit(labTakeToggleValue(text, ctx, key, value, "only", group));
  const f = facets?.facets;
  const views = labTakeViews(facets, !text.trim());
  const packages = (f?.package ?? []).filter((entry) => !engineFilter || entry.value.includes(engineFilter.toLowerCase()));
  const days = facets ? [...facets.days].reverse() : [];
  const most = Math.max(1, ...days.map((entry) => entry.count));
  const laneTerms = (packagesOfLane: readonly string[]) => packagesOfLane.map((id) => `=${id}`);
  const laneOn = (packagesOfLane: readonly string[]) => {
    const wanted = laneTerms(packagesOfLane).sort().join(",");
    return terms.some((term) => term.key === "pkg" && !term.negated && [...term.values].sort().join(",") === wanted);
  };
  return (
    <nav aria-label="Filters" className={cn("space-y-3 text-meta", className)}>
      <div className="flex items-center justify-between gap-2 px-1.5">
        <SectionLabel as="h2">Views</SectionLabel>
        <button type="button" onClick={() => onEdit("")} disabled={!text.trim()} className="focusable rounded px-1 text-2xs text-muted hover:text-fg disabled:opacity-40">Clear all</button>
      </div>
      <ul className="space-y-px">
        {views.map((view) => {
          const on = parseLabTakeQuery(view.query, ctx).canonical === parseLabTakeQuery(text, ctx).canonical;
          return (
            <li key={view.id}>
              <button type="button" aria-pressed={on} onClick={() => onEdit(view.query)} className={cn("focusable flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-meta", optionTone(on))}>
                <span aria-hidden className="w-3 shrink-0 text-center text-2xs">{view.glyph}</span>
                <span className="min-w-0 flex-1 truncate">{view.label}</span>
                {view.count !== null && <span className="shrink-0 font-mono text-2xs tabular-nums text-muted">{number(view.count)}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      <Group title="Tool">
        {(f?.mode ?? []).map((entry) => <Value key={entry.value} label={entry.value} count={entry.count} state={termState(terms, "mode", entry.value)} onPick={toggle("mode", entry.value)} onOnly={only("mode", entry.value)} />)}
      </Group>
      <Group title="Status">
        {(f?.status ?? []).map((entry) => <Value key={entry.value} label={entry.value} count={entry.count} state={termState(terms, "status", entry.value)} onPick={toggle("status", entry.value)} onOnly={only("status", entry.value)} />)}
      </Group>
      <Group title="Starred">
        <Value label="★ starred" count={f?.starred.yes ?? null} state={termState(terms, "is", "starred", ["starred"])} onPick={toggle("is", "starred", ["starred"])} onOnly={only("is", "starred", ["starred"])} />
      </Group>
      <Group title="Tags">
        {(f?.tags ?? []).map((entry) => <Value key={entry.value} label={`#${entry.value}`} count={entry.count} state={termState(terms, "tag", entry.value)} onPick={toggle("tag", entry.value)} onOnly={only("tag", entry.value)} />)}
        <Value label="Untagged" count={f?.untagged ?? null} state={terms.some((term) => term.key === "has" && term.negated && term.values.includes("tags")) ? "in" : null} onPick={() => onEdit(labTakeToggleValue(text, ctx, "has", "tags", "exclude", ["tags"]))} onOnly={() => onEdit(`${labTakeWithout(text, parsed, (term) => term.key === "tag" || (term.key === "has" && term.values.includes("tags")))} -has:tags`.trim())} />
      </Group>
      <section data-take-more-filters className="space-y-3">
        <button type="button" aria-expanded={showMore} onClick={toggleMore} disabled={moreInUse} title={moreInUse ? "Shown while one of them is in the search" : undefined} className="focusable flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-2xs font-semibold uppercase tracking-wider text-muted hover:text-fg disabled:cursor-default disabled:hover:text-muted">
          <span>{showMore ? "Fewer filters" : "More filters"}</span>
          <span aria-hidden className="font-normal normal-case tracking-normal">{showMore ? "−" : "engine, made from, note +"}</span>
        </button>
        {showMore && (
          <>
            <Group title="Engine" action={(f?.package.length ?? 0) > 8 ? (
              <input aria-label="Find an engine" value={engineFilter} onChange={(event) => setEngineFilter(event.target.value)} placeholder="find…" className="focusable h-5 w-20 rounded border border-line bg-panel-2 px-1 text-2xs text-fg placeholder:text-muted" />
            ) : undefined}>
              {packages.map((entry) => <Value key={entry.value} mono label={<MiddleCut text={labTakeShortPackage(entry.value)} />} name={labTakeShortPackage(entry.value)} title={`${entry.value} · click: toggle · Shift-click: exclude`} count={entry.count} state={termState(terms, "pkg", `=${entry.value}`)} onPick={toggle("pkg", `=${entry.value}`)} onOnly={only("pkg", `=${entry.value}`)} />)}
              {(f?.packageOther ?? 0) > 0 && <li className="px-1.5 text-2xs text-muted">and {f!.packageOther} more (type pkg: to find one)</li>}
            </Group>
            <Group title="Engine family">
              {(f?.lane ?? []).map((entry) => (
                <Value
                  key={entry.value}
                  label={LAB_TAKE_LANE_LABEL[entry.value as LabTakeLaneId] ?? entry.value}
                  count={entry.count}
                  state={laneOn(entry.packages) ? "in" : null}
                  title={entry.packages.join(", ")}
                  onPick={() => onEdit(labTakeToggleSet(text, ctx, "pkg", laneTerms(entry.packages)))}
                  onOnly={() => onEdit(labTakeToggleSet(text, ctx, "pkg", laneTerms(entry.packages), "only"))}
                />
              ))}
            </Group>
            <Group title="Made from">
              {RELATION.map((value) => <Value key={value} label={RELATION_LABEL[value]} name={value} title={`is:${value} · click: toggle · Shift-click: exclude`} count={f ? f.relation[value] : null} state={termState(terms, "is", value, RELATION)} onPick={toggle("is", value, RELATION)} onOnly={only("is", value, RELATION)} />)}
            </Group>
            <Group title="Note">
              <Value label="has a note" count={f?.noted.yes ?? null} state={termState(terms, "has", "note", ["note"])} onPick={toggle("has", "note", ["note"])} onOnly={only("has", "note", ["note"])} />
            </Group>
          </>
        )}
      </section>
      <section className="space-y-1">
        <div className="px-1.5"><SectionLabel as="h3">Days</SectionLabel></div>
        {days.length ? (
          <div className="flex h-12 items-end gap-px px-1.5">
            {days.map((entry) => (
              <button
                key={entry.day}
                type="button"
                title={`${labDayText(entry.day)} · ${entry.count} take${entry.count === 1 ? "" : "s"} (click: go there · Shift-click: only this day)`}
                aria-label={`${labDayText(entry.day)}, ${entry.count} takes`}
                aria-pressed={termState(terms, "on", entry.day) === "in"}
                onClick={(event) => (event.shiftKey ? onEdit(labTakeToggleValue(text, ctx, "on", entry.day, "toggle")) : onJumpDay(entry.day))}
                className={cn("focusable min-w-px flex-1 rounded-t-sm", termState(terms, "on", entry.day) === "in" ? "bg-accent" : "bg-line-strong/70 hover:bg-accent/70")}
                style={{ height: `${Math.max(8, (entry.count / most) * 100)}%` }}
              />
            ))}
          </div>
        ) : (
          <p className="px-1.5 text-2xs text-muted">{facets ? "no takes" : "…"}</p>
        )}
      </section>
    </nav>
  );
}
