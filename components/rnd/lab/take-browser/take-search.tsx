"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { ACCENT_WASH, OVERLAY, chipClass } from "@/components/ui/primitives";
import {
  formatLabTakeQuery,
  labTakeToggleValue,
  labTakeWithout,
  parseLabTakeQuery,
  suggestLabTakeQuery,
  type LabTakeDiagnostic,
  type LabTakeQueryContext,
  type LabTakeSuggestFacets,
  type LabTakeSuggestion,
  type LabTakeTerm,
} from "@/lib/lab/lab-take-query";

/**
 * THE SEARCH BOX: one line of the take query language, with the finished
 * qualifiers at its start drawn as chips (✕ removes one; Backspace at the
 * start of the box removes the last), a picker's lock drawn as chips that
 * cannot be removed, an autocomplete of keys (with their one line of help),
 * values (with their facet counts) and recent searches, and every diagnostic
 * under the box with its suggestion as a button. The text is the only source
 * of truth: a chip is only a way of drawing the start of it, and a facet click
 * edits it. `/` focuses it from anywhere in the browser.
 */

const RECENT_KEY = "zb.rnd.lab.takes.recent";
const RECENT_MAX = 12;

/** The box's own hint when it is empty: what plain typing finds (words in a prompt, a note or a tag; a bare number is a seed too). */
export const LAB_TAKE_SEARCH_PLACEHOLDER = "Search your takes: words from a prompt, a note or a tag, or a seed…";

/**
 * THE SEARCH, SHOWN BY EXAMPLE (owner, 2026-11-15: "brand new users are able to easily do everything ... and the
 * advanced users ... can get laser focus"). A new artist sees the box and nothing tells them it takes more than
 * words. Each example is a chip that names what it finds in plain words AND shows the exact text it types, so a
 * press both filters and teaches the language; pressed again, it takes that text out. Every one is ordinary
 * grammar (lib/lab/lab-take-query.ts), parsed with no diagnostic (tests/lab-take-search-examples.test.mjs), so
 * nothing here advertises a filter that does not exist. A clip is never also a still, and one "after:" range
 * stands at a time, so those replace their own kind rather than AND into an empty result.
 */
export interface LabTakeExample {
  readonly id: string;
  /** What it finds, in plain words. */
  readonly label: string;
  /** Exactly what it types into the box. */
  readonly q: string;
  /** One line more, for its tooltip and the key sheet. */
  readonly detail: string;
  /** Terms already in the search that this one replaces when it is turned on. */
  readonly replaces?: (term: LabTakeTerm) => boolean;
}

const isMediaKind = (term: LabTakeTerm) => term.key === "is" && !term.negated && term.values.length === 1 && (term.values[0] === "video" || term.values[0] === "image");

export const LAB_TAKE_EXAMPLES: readonly LabTakeExample[] = Object.freeze([
  { id: "starred", label: "Starred", q: "starred", detail: "the takes you starred (★)" },
  { id: "clips", label: "Clips", q: "is:video", detail: "videos only", replaces: isMediaKind },
  { id: "stills", label: "Stills", q: "is:image", detail: "pictures only", replaces: isMediaKind },
  { id: "recent", label: "Last 3 days", q: "after:3d", detail: "made in the last three days; after: also takes 6h, 2w or a date like 2026-09-27", replaces: (term: LabTakeTerm) => term.key === "after" && !term.negated },
  { id: "no-failed", label: "Hide failed", q: "-status:failed", detail: "leave out takes that failed; a minus in front of any filter turns it round" },
  { id: "noted", label: "With a note", q: "has:note", detail: "takes you wrote a note on" },
]);

/** Words the examples cannot show as a chip, said once beside them and in the key sheet. */
export const LAB_TAKE_SEARCH_TIPS = "Plain words find prompts, notes and tags; \"quote words\" to keep a phrase together; a number also finds that seed.";

const EXAMPLE_CTX: LabTakeQueryContext = { tz: "UTC", now: new Date(0) };

function exampleTerm(example: Pick<LabTakeExample, "q">): LabTakeTerm | null {
  return parseLabTakeQuery(example.q, EXAMPLE_CTX).terms[0] ?? null;
}

function sameTerm(a: LabTakeTerm, b: LabTakeTerm): boolean {
  return a.key === b.key && a.negated === b.negated && a.values.length === b.values.length && a.values.every((value, index) => value === b.values[index]);
}

/** Whether the search already holds this example's term (`starred` and `is:starred` are the same term). */
export function labTakeExampleOn(text: string, ctx: LabTakeQueryContext, example: Pick<LabTakeExample, "q">): boolean {
  const target = exampleTerm(example);
  return target !== null && parseLabTakeQuery(text, ctx).terms.some((term) => sameTerm(term, target));
}

/** The search with this example's term taken out when it is there, or added (after anything it replaces) when it is not. */
export function labTakeToggleExample(text: string, ctx: LabTakeQueryContext, example: Pick<LabTakeExample, "q" | "replaces">): string {
  const target = exampleTerm(example);
  if (!target) return text;
  const parsed = parseLabTakeQuery(text, ctx);
  if (parsed.terms.some((term) => sameTerm(term, target))) return labTakeWithout(text, parsed, (term) => sameTerm(term, target));
  const kept = example.replaces ? labTakeWithout(text, parsed, example.replaces) : text.trim();
  return `${kept} ${example.q}`.trim();
}

/** The examples, and the most used tag as one more (its value quoted by the grammar's own writer when it needs it). */
export function labTakeExamplesFor(facets: LabTakeSuggestFacets | null): LabTakeExample[] {
  const tag = facets?.tags?.find((entry) => entry.count > 0)?.value;
  return tag ? [...LAB_TAKE_EXAMPLES, { id: "tag", label: `Tagged ${tag}`, q: labTakeToggleValue("", EXAMPLE_CTX, "tag", tag), detail: "your most used tag; tag:name finds a tag by its exact name" }] : [...LAB_TAKE_EXAMPLES];
}

/**
 * The example chips, for the Runs browser's toolbar and its filters sheet. Each press edits the search text (the
 * one source of truth) and commits it, as a facet click does. "Every filter" opens the key sheet.
 */
export function LabTakeSearchExamples({
  text,
  ctx,
  facets,
  onText,
  onHelp,
  className,
}: {
  text: string;
  ctx: LabTakeQueryContext;
  facets: LabTakeSuggestFacets | null;
  onText: (next: string, commit: boolean) => void;
  onHelp?: () => void;
  className?: string;
}) {
  const examples = labTakeExamplesFor(facets);
  return (
    <div data-take-examples role="group" aria-label="Example searches" className={cn("flex min-w-0 flex-wrap items-center gap-1 text-2xs text-muted", className)}>
      <span className="shrink-0">Try</span>
      {examples.map((example) => {
        const on = labTakeExampleOn(text, ctx, example);
        return (
          <button key={example.id} type="button" data-take-example={example.id} aria-pressed={on} title={`${example.detail}. Types ${example.q}${on ? "; press again to take it out" : ""}`} onClick={() => onText(labTakeToggleExample(text, ctx, example), true)} className={chipClass(on, "xs", "gap-1")}>
            {example.label}
            <span className="font-mono text-muted">{example.q}</span>
          </button>
        );
      })}
      <span className="hidden min-w-0 2xl:inline">{LAB_TAKE_SEARCH_TIPS}</span>
      {onHelp && <button type="button" onClick={onHelp} title={LAB_TAKE_SEARCH_TIPS} className="focusable shrink-0 rounded px-1 text-accent hover:underline">Every filter (?)</button>}
    </div>
  );
}

export function readRecentSearches(): string[] {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    const next = [trimmed, ...readRecentSearches().filter((entry) => entry !== trimmed)].slice(0, RECENT_MAX);
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* A blocked store costs only the memory. */
  }
}

/** Where the chips end: the leading qualifiers that are valid and finished (a space after them). */
export function labTakeChipEnd(text: string): number {
  const parsed = parseLabTakeQuery(text, { tz: "UTC", now: new Date(0) });
  let end = 0;
  for (const token of parsed.tokens) {
    if (!token.valid || (token.kind !== "qualifier" && token.kind !== "flag")) break;
    if (!/\s/.test(text[token.end] ?? "")) break;
    if (text.slice(end, token.start).trim()) break;
    end = token.end;
  }
  return end;
}

export interface LabTakeSearchProblem {
  readonly start: number;
  readonly end: number;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly suggestion?: string;
  /** In the lock (a picker's), which the artist cannot edit. */
  readonly inLock?: boolean;
}

export function LabTakeSearch({
  id,
  text,
  onText,
  lock,
  lockLabel,
  facets,
  problems,
  inputRef,
  placeholder = LAB_TAKE_SEARCH_PLACEHOLDER,
}: {
  id: string;
  text: string;
  onText: (next: string, commit: boolean) => void;
  lock?: string | null;
  lockLabel?: string | null;
  facets: LabTakeSuggestFacets | null;
  problems: readonly LabTakeSearchProblem[];
  inputRef: RefObject<HTMLInputElement | null>;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [caret, setCaret] = useState<number | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const wantCaret = useRef<number | null>(null);

  const chipEnd = labTakeChipEnd(text);
  const chipText = text.slice(0, chipEnd);
  const inputPart = text.slice(chipEnd).replace(/^\s+/, "");
  const inputStart = text.length - inputPart.length;
  const chips = parseLabTakeQuery(chipText, { tz: "UTC", now: new Date(0) }).terms;
  const lockTerms = lock ? parseLabTakeQuery(lock, { tz: "UTC", now: new Date(0) }).terms : [];
  const suggestions: LabTakeSuggestion[] = open ? suggestLabTakeQuery(text, inputStart + (caret ?? inputPart.length), facets, recent) : [];

  useEffect(() => {
    if (wantCaret.current === null || !inputRef.current) return;
    const at = Math.max(0, wantCaret.current - (text.length - inputPart.length));
    inputRef.current.setSelectionRange(at, at);
    wantCaret.current = null;
  });

  const setInput = (value: string, commit = false) => {
    const next = chipText.trim() ? `${chipText.trimEnd()} ${value}` : value;
    onText(next, commit);
  };
  const accept = (suggestion: LabTakeSuggestion) => {
    wantCaret.current = suggestion.caret;
    onText(suggestion.text, suggestion.kind === "recent");
    setActive(-1);
    if (suggestion.kind !== "key") setOpen(false);
  };
  const removeChip = (index: number) => {
    const term = chips[index];
    onText(`${text.slice(0, term.start)}${text.slice(term.end)}`.replace(/\s{2,}/g, " ").replace(/^\s+/, ""), true);
  };
  const commit = () => {
    rememberSearch(text);
    setRecent(readRecentSearches());
    setOpen(false);
    onText(text, true);
  };
  const key = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && !open) {
      /* A closed list opens on ↓ (it is closed after a bare focus). */
      event.preventDefault();
      setOpen(true);
      setActive(-1);
    } else if (event.key === "ArrowDown" && suggestions.length) {
      event.preventDefault();
      setActive((current) => (current + 1) % suggestions.length);
    } else if (event.key === "ArrowUp" && suggestions.length) {
      event.preventDefault();
      setActive((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
    } else if ((event.key === "Enter" || event.key === "Tab") && open && active >= 0 && suggestions[active]) {
      event.preventDefault();
      accept(suggestions[active]);
    } else if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      /* Closing the list is all this Escape does: it goes no further, so a picker's dialog stays open (review, 2026-09-28). */
      if (open && suggestions.length) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      } else event.currentTarget.blur();
    } else if (event.key === "Backspace" && chips.length && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
      event.preventDefault();
      removeChip(chips.length - 1);
    }
  };

  const errors = problems.filter((problem) => problem.severity === "error");
  const listId = `${id}-suggestions`;
  return (
    <div className="relative min-w-0 flex-1">
      <div className={cn("flex h-8 min-w-0 items-center gap-1 rounded-md border bg-panel-2 px-2", errors.length ? "border-danger/60" : "border-line focus-within:border-accent/60")}>
        <span aria-hidden className="shrink-0 text-meta text-muted">⌕</span>
        {lockTerms.map((term, index) => (
          <span key={`lock-${index}`} title={lockLabel ? `set by this picker: ${lockLabel}` : "set by this picker"} className="shrink-0 rounded border border-line-strong/70 bg-bg/60 px-1.5 py-0.5 font-mono text-2xs text-muted">
            {formatLabTakeQuery([term])}
          </span>
        ))}
        {chips.map((term, index) => (
          <span key={`chip-${term.start}`} className="inline-flex shrink-0 items-center gap-0.5 rounded border border-accent/40 bg-accent/10 py-0.5 pl-1.5 pr-0.5 font-mono text-2xs text-accent">
            {text.slice(term.start, term.end)}
            <button type="button" aria-label={`Remove ${text.slice(term.start, term.end)}`} onClick={() => removeChip(index)} className="focusable rounded px-0.5 text-accent/80 hover:text-fg">✕</button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-label="Search the Lab's takes"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={errors.length > 0}
          autoComplete="off"
          spellCheck={false}
          value={inputPart}
          placeholder={chips.length || lockTerms.length ? "" : placeholder}
          onChange={(event) => { setInput(event.target.value); setCaret(event.target.selectionStart); setOpen(true); setActive(-1); }}
          /* Focus alone (a picker's autofocus, or `/`) opens nothing: a picker opens on its takes, not on a
             list of qualifiers over half of them. A click into the box, typing or ↓ opens the suggestions. */
          onFocus={() => setRecent(readRecentSearches())}
          onMouseDown={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={key}
          className="h-full min-w-[6rem] flex-1 bg-transparent font-mono text-xs text-fg outline-none placeholder:font-sans placeholder:text-muted/70"
        />
        {text.trim() && (
          <button type="button" aria-label="Clear the search" onClick={() => onText("", true)} className="focusable shrink-0 rounded px-1 text-meta text-muted hover:text-fg">✕</button>
        )}
      </div>
      {open && suggestions.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Suggestions" className={cn(OVERLAY, "absolute left-0 right-0 top-9 z-40 max-h-72 overflow-y-auto p-1")}>
          {suggestions.map((suggestion, index) => (
            <li
              key={`${suggestion.kind}:${suggestion.label}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => { event.preventDefault(); accept(suggestion); }}
              className={cn("flex cursor-pointer items-baseline gap-2 rounded px-2 py-1 text-xs", index === active ? ACCENT_WASH : "text-fg hover:bg-panel-2")}
            >
              <span className="shrink-0 font-mono">{suggestion.label}</span>
              {suggestion.detail && <span className="min-w-0 truncate text-2xs text-muted">{suggestion.detail}</span>}
              {suggestion.count !== undefined && <span className="ml-auto shrink-0 font-mono text-2xs tabular-nums text-muted">{suggestion.count.toLocaleString("en-US")}</span>}
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <div className="mt-1 space-y-0.5">
          {problems.map((problem, index) => (
            <p key={index} className={cn("flex flex-wrap items-baseline gap-x-1.5 text-2xs", problem.severity === "error" ? "text-danger" : "text-warm")}>
              {!problem.inLock && problem.end > problem.start && <code className={cn("rounded px-1 font-mono", problem.severity === "error" ? "bg-danger/15" : "bg-warm/15")}>{text.slice(problem.start, problem.end)}</code>}
              <span>{problem.message}</span>
              {problem.suggestion && !problem.inLock && (
                <button type="button" onClick={() => onText(`${text.slice(0, problem.start)}${problem.suggestion}${text.slice(problem.end)}`, true)} className="focusable rounded border border-accent/40 px-1.5 font-mono text-accent hover:bg-accent/10">
                  use {problem.suggestion}
                </button>
              )}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export type { LabTakeDiagnostic };
