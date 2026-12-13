"use client";
import * as React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, Spinner, PanelTitle, PANEL_1 } from "@/components/ui/primitives";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import {
  BRAIN_DIVIDE, BRAIN_LABEL, BRAIN_MONO, BrainBar, BrainDisclosure, BrainFacts, BrainNote, BrainSection, BrainStat, BrainStatus,
} from "@/components/director-brain/brain-ui";
import {
  LEDGER_CLASSES, LEDGER_CLASS_WORDS, MATURITY_CLASS_WORDS, isLedgerRowUnparsed, isUnparsed, ledgerCharts, ledgerCount, parseMarkdownTable,
  maturityCitation, maturityStatementText, maturityTableText, maturityUnparsedText,
  type BrainMaturity as BrainMaturityBody, type LedgerCharts, type LedgerCite, type LedgerClass, type LedgerClassDefinition, type LedgerDecision,
  type LedgerQualificationGroup, type LedgerResult, type MaturityLedger, type LedgerRowUnparsed, type LedgerSeries, type MaturityClassification, type MaturityDocumentMeta,
  type MaturityEvidenceClass, type MaturityGapGroup, type MaturitySource, type MaturityStatement, type MaturityStatusCounts, type MaturityTable,
  type MaturityTableRow, type MaturityUnparsed, type Parsed,
} from "@/lib/director/brain-maturity";

/**
 * THE DIRECTOR'S MATURITY (Director Brain, redesigned 2026-11-30): a research and development dashboard over the Studio's
 * own versioned engineering records, read from `GET /api/director/brain/maturity`. It leads with where the Director stands
 * (the build serving this page, the qualification status in the documents' words, the latest independent evaluation,
 * software verification and capability coverage), then charts the evaluation ledger (`docs/DIRECTOR_EVALUATIONS.md`), each
 * series against its own denominator and each run marked by its class, then the known limitations and the work under way,
 * and keeps every verbatim table and statement below as supporting evidence with its file, heading, line and date.
 *
 * It computes no score, no percentage and no aggregate: every figure shown is a count the documents wrote, beside its own
 * denominator. A bar's length is that count over that denominator and is always labelled with both. Read-only and local.
 */

type Load = { readonly state: "loading" } | { readonly state: "error"; readonly message: string } | { readonly state: "ready"; readonly body: BrainMaturityBody };

const ENDPOINT = "/api/director/brain/maturity";

/* ───────────────────────────── the documents' markup, rendered (never shortened) ───────────────────────────── */

const INLINE = /(\*\*[\s\S]+?\*\*|~~[\s\S]+?~~|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/;

/** The documents' inline markdown (bold, strike-through, code, links) as elements; the words are untouched. */
function inline(text: string, keyPrefix = "i"): React.ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (index % 2 === 0) return part;
    if (part.startsWith("**")) return <strong key={key} className="font-semibold text-fg">{inline(part.replace(/^\*\*|\*\*$/g, ""), key)}</strong>;
    if (part.startsWith("~~")) return <del key={key} className="text-muted decoration-muted">{inline(part.replace(/^~~|~~$/g, ""), key)}</del>;
    if (part.startsWith("`")) return <code key={key} className="rounded bg-panel-2 px-1 font-mono text-[0.92em] text-fg [overflow-wrap:anywhere]">{part.replace(/^`|`$/g, "")}</code>;
    const link = LINK.exec(part);
    return link ? <span key={key}>{inline(link[1], key)} <span className="font-mono text-xs text-muted [overflow-wrap:anywhere]">({link[2]})</span></span> : part;
  });
}

/** A run of table lines drawn as a table: hairlines only, no box; wide tables scroll inside their own frame. */
function TableFrame({ header, rows, firstSticky = false, extra }: {
  header: readonly React.ReactNode[]; rows: readonly { key: React.Key; cells: readonly React.ReactNode[] }[]; firstSticky?: boolean; extra?: React.ReactNode;
}) {
  return (
    <div className="max-w-full overflow-x-auto border-y border-line/60">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr>{header.map((cell, index) => (
            <th key={index} scope="col" className={cn("border-b border-line/60 px-2.5 py-2 align-bottom font-semibold text-fg", firstSticky && index === 0 && "sticky left-0 z-[1] bg-panel")}>{cell}</th>
          ))}{extra}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.key} className="border-b border-line/40 last:border-b-0">
              {row.cells.map((cell, index) => (
                <td key={index} className={cn("min-w-[7rem] max-w-[34rem] whitespace-pre-wrap break-words px-2.5 py-2 align-top leading-5 text-fg/90",
                  firstSticky && index === 0 && "sticky left-0 z-[1] bg-panel font-medium text-fg")}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Md({ text, className }: { text: string; className?: string }) {
  /* A table inside an item (a run of "|" lines) is drawn as a table; one that does not parse is shown as its lines. */
  const runs: { table: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const table = /^\s*\|/.test(line);
    const last = runs[runs.length - 1];
    if (last && last.table === table) last.lines.push(line); else runs.push({ table, lines: [line] });
  }
  return (
    <div className={cn("min-w-0 space-y-1.5 text-sm leading-6 text-fg/90", className)}>
      {runs.map((run, index) => {
        const parsed = run.table ? parseMarkdownTable(run.lines.map((line, n) => ({ n: n + 1, text: line }))) : null;
        if (!parsed || "reason" in parsed) return <div key={index} className="whitespace-pre-wrap break-words">{inline(run.lines.join("\n"), `p${index}`)}</div>;
        return <TableFrame key={index} header={parsed.header.map((cell, n) => inline(cell, `h${n}`))} rows={parsed.rows.map(row => ({ key: row.line, cells: row.cells.map((cell, n) => inline(cell, `c${n}`)) }))} />;
      })}
    </div>
  );
}

/* ───────────────────────────── citations and unread parts ───────────────────────────── */

function Citation({ source }: { source: MaturitySource }) {
  return (
    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs leading-5 text-muted">
      <PathLine file={source.file} line={source.line} />
      {source.headings.length ? <span className="min-w-0 break-words">§ {source.headings.join(" › ")}</span> : null}
      {source.context ? <span className="min-w-0 break-words">under “{inline(source.context)}”</span> : null}
      <span>{source.evidenceDate ? <>dated {source.evidenceDate}</> : "no date written beside it"}</span>
    </p>
  );
}

const citeText = (cite: LedgerCite) => `${cite.file}:${cite.start}${cite.end > cite.start ? `–${cite.end}` : ""}`;

/** A repository path and line that wraps only after a "/" or before the ":line", never inside a file name. */
function PathLine({ file, line }: { file: string; line: number | string }) {
  const parts = file.split("/");
  return (
    <span className="font-mono text-xs text-muted [overflow-wrap:normal] [word-break:normal]">
      {parts.map((part, index) => <React.Fragment key={index}>{index ? <>/<wbr /></> : null}<span className="whitespace-nowrap">{part}</span></React.Fragment>)}
      <wbr /><span className="whitespace-nowrap">:{line}</span>
    </span>
  );
}

/* The line is found now, from the ledger's quote; the ledger itself writes no line number. */
function CiteRef({ cite }: { cite: LedgerCite }) {
  return <PathLine file={cite.file} line={`${cite.start}${cite.end > cite.start ? `–${cite.end}` : ""}`} />;
}

/** The citation with the exact words it was found by, each at the line it is on now. */
function CiteQuoted({ cite }: { cite: LedgerCite }) {
  return (
    <span className="block space-y-0.5">
      {cite.quotes.map((quote, index) => (
        <span key={index} className="block text-xs leading-5 text-muted">
          <PathLine file={cite.file} line={cite.lines[index]} /> <span className="break-words">“{quote}”</span>
        </span>
      ))}
    </span>
  );
}

function Unparsed({ entry }: { entry: MaturityUnparsed }) {
  /* A part whose document is not on this installation is left out, not shown as a fault (`FreshInstallation` says why). */
  if (entry.absent) return null;
  return (
    <BrainNote tone="warm" data-maturity-unparsed="">
      <p>Not read: this part of the documents could not be parsed, so nothing is shown for it.</p>
      <p className="mt-0.5 text-xs leading-5 text-fg/80 [overflow-wrap:anywhere]">
        <span className="font-mono">{entry.source.file}</span> · § {entry.source.heading}{entry.source.line ? ` · line ${entry.source.line}` : ""}. {entry.reason}
      </p>
    </BrainNote>
  );
}

/* ───────────────────────────── statements and document tables ───────────────────────────── */

function Statement({ statement }: { statement: MaturityStatement }) {
  return (
    <li className={cn("min-w-0 border-l-2 py-1 pl-3", statement.struck ? "border-line" : "border-accent/40")}>
      {statement.struck ? <p className="mb-0.5 text-xs text-muted">Struck through in the document</p> : null}
      {statement.opening !== null && statement.remainder !== null ? (
        <>
          <Md text={statement.opening} className={statement.struck ? "text-muted" : undefined} />
          <BrainDisclosure className="mt-1" summary="Read the rest of this item, as written.">
            <Md text={statement.remainder.replace(/^\n+/, "")} className={cn(statement.struck && "text-muted")} />
          </BrainDisclosure>
        </>
      ) : <Md text={statement.text} className={statement.struck ? "text-muted" : undefined} />}
      <Citation source={statement.source} />
    </li>
  );
}

function Statements({ items, empty }: { items: readonly Parsed<MaturityStatement>[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-3">
      {items.map((item, index) => isUnparsed(item)
        ? <li key={`u-${index}`}><Unparsed entry={item} /></li>
        : <Statement key={`${item.source.file}:${item.source.line}:${index}`} statement={item} />)}
    </ul>
  );
}

const WHERE_WORDS: Readonly<Record<NonNullable<MaturityClassification["where"]>, string>> = { own: "its own words", caption: "the table's caption", heading: "its heading" };

function ClassWords({ classification }: { classification: MaturityClassification }) {
  if (!classification.classes.length) return <span className="text-xs italic text-muted">No class: its words name none</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {classification.matched.map(match => <BrainStatus key={match.evidenceClass} tone="muted">{MATURITY_CLASS_WORDS[match.evidenceClass]}: “{match.words}”</BrainStatus>)}
      {classification.where && classification.where !== "own" ? <span className="text-xs text-muted">from {WHERE_WORDS[classification.where]}</span> : null}
    </span>
  );
}

/** A document table, every cell whole, with its caption and citation. */
function DocTable({ table, rows = table.rows, classColumn = false, label }: { table: MaturityTable; rows?: readonly MaturityTableRow[]; classColumn?: boolean; label?: string }) {
  return (
    <figure className="min-w-0 space-y-2">
      {label ? <div className={BRAIN_LABEL}>{label}</div> : null}
      {table.caption ? <Md text={table.caption} className="text-xs leading-5 text-muted" /> : null}
      <TableFrame firstSticky header={table.header.map((cell, index) => <React.Fragment key={index}>{inline(cell)}</React.Fragment>)}
        extra={classColumn ? <th scope="col" className="border-b border-line/60 px-2.5 py-2 align-bottom font-normal italic text-muted">Sorted by (this view, from the words shown)</th> : null}
        rows={rows.map(row => ({ key: row.line, cells: [...row.cells.map((cell, index) => <React.Fragment key={index}>{inline(cell)}</React.Fragment>), ...(classColumn ? [<ClassWords key="c" classification={row.classification} />] : [])] }))} />
      <figcaption><Citation source={table.source} /></figcaption>
    </figure>
  );
}

/* ───────────────────────────── plain text for the copy controls ───────────────────────────── */

const textOf = {
  statement: (item: Parsed<MaturityStatement>) => isUnparsed(item) ? maturityUnparsedText(item) : maturityStatementText(item),
  table: (item: Parsed<MaturityTable>, rows?: readonly MaturityTableRow[]) => isUnparsed(item) ? maturityUnparsedText(item) : maturityTableText(item, rows),
  group: (item: Parsed<MaturityGapGroup>) => isUnparsed(item) ? maturityUnparsedText(item)
    : [`${item.source.headings.join(" › ")}`, ...item.items.map(maturityStatementText)].join("\n\n"),
};
const joinText = (parts: readonly string[]) => parts.filter(Boolean).join("\n\n") || "Nothing is recorded for this section.";

const resultText = (row: LedgerResult) => `${row.series} · ${row.arm} ${row.build}: ${ledgerCount(row.result)}${row.partial !== null ? ` passed, ${ledgerCount(row.partial)} partial` : ""}${row.failed !== null ? `, ${ledgerCount(row.failed)} failed` : ""} of ${ledgerCount(row.of)} (${row.passRule}; ${LEDGER_CLASS_WORDS[row.evidenceClass]}${row.date ? `; ${row.date}` : ""}; ${citeText(row.cite)})`;

/* ───────────────────────────── class marks: shape and word, never colour alone ───────────────────────────── */

function ClassMark({ evidenceClass, className }: { evidenceClass: LedgerClass; className?: string }) {
  const shape = {
    independent: <circle cx="6" cy="6" r="4.5" fill="currentColor" />,
    exposed: <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.75" />,
    qualification: <path d="M6 0.8 L11.2 6 L6 11.2 L0.8 6 Z" fill="currentColor" />,
    live: <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="currentColor" />,
    regression: <path d="M6 1.2 L11.2 10.6 H0.8 Z" fill="currentColor" />,
  }[evidenceClass];
  return <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden className={cn("inline-block shrink-0 text-fg/80", className)}>{shape}</svg>;
}

function ClassName({ evidenceClass, names }: { evidenceClass: LedgerClass; names: ReadonlyMap<string, LedgerClassDefinition> }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <ClassMark evidenceClass={evidenceClass} />{names.get(evidenceClass)?.name ?? LEDGER_CLASS_WORDS[evidenceClass]}
    </span>
  );
}

/* ───────────────────────────── charts ───────────────────────────── */

const share = (part: number, whole: number) => `${Math.max(0, Math.min(1, whole > 0 ? part / whole : 0)) * 100}%`;

/** A graded run: passed, partial and failed cells as one bar over the set's cells, each part labelled. */
function OutcomeBar({ row }: { row: LedgerResult }) {
  const parts = [
    { key: "pass", value: row.result, tone: "bg-good", word: "passed" },
    { key: "partial", value: row.partial ?? 0, tone: "bg-warm", word: "partial" },
    { key: "fail", value: row.failed ?? 0, tone: "bg-danger", word: "failed" },
  ].filter(part => part.value > 0);
  const label = `${ledgerCount(row.result)} passed, ${ledgerCount(row.partial ?? 0)} partial, ${ledgerCount(row.failed ?? 0)} failed, of ${ledgerCount(row.of)} cells`;
  return (
    <div className="min-w-0">
      <div role="img" aria-label={label} className="flex h-6 w-full gap-[2px] overflow-hidden rounded bg-line/30">
        {parts.map(part => (
          <div key={part.key} className={cn("flex h-full items-center justify-start pl-1.5 text-xs font-semibold text-bg first:rounded-l last:rounded-r", part.tone)}
            style={{ width: share(part.value, row.of) }}>
            {part.value / row.of >= 0.1 ? ledgerCount(part.value) : null}
          </div>
        ))}
      </div>
      <p className="mt-1">
        <Meta parts={[<span key="p" className="font-semibold text-fg">{ledgerCount(row.result)} of {ledgerCount(row.of)} passed</span>,
          `${ledgerCount(row.partial ?? 0)} partial`, `${ledgerCount(row.failed ?? 0)} failed`]} />
      </p>
    </div>
  );
}

/** One count against its own denominator as a thin bar, labelled "n of N" at its tip. */
function CountBar({ row, tone }: { row: LedgerResult; tone: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div role="img" aria-label={`${ledgerCount(row.result)} of ${ledgerCount(row.of)}`} className="h-3 min-w-0 flex-1 rounded-r bg-line/30">
        <div className={cn("h-full rounded-r", tone)} style={{ width: share(row.result, row.of) }} />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-fg"><span className="font-semibold">{ledgerCount(row.result)}</span> of {ledgerCount(row.of)}</span>
    </div>
  );
}

const ARM_TONE = (row: LedgerResult) => row.evidenceClass === "exposed" ? "bg-accent/45" : /^baseline$/i.test(row.arm) ? "bg-line-strong" : "bg-accent";

function RunLabel({ row, names }: { row: LedgerResult; names: ReadonlyMap<string, LedgerClassDefinition> }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-fg">
        <ClassMark evidenceClass={row.evidenceClass} />
        <span className="font-medium capitalize">{row.arm}</span>
        <span className="font-mono text-xs text-fg/80 [overflow-wrap:anywhere]">{row.build}</span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
        <span>{names.get(row.evidenceClass)?.name ?? LEDGER_CLASS_WORDS[row.evidenceClass]}</span>
        {row.date ? <span>{row.date}</span> : null}
        <CiteRef cite={row.cite} />
      </div>
    </div>
  );
}

/* A run's label beside its bar: wide enough for a build and a citation path on their own lines. */
const RUN_GRID = "grid min-w-0 gap-x-5 gap-y-1.5 md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]";

/** A series of graded runs on one set (pass / partial / fail), each run its own row. */
function GradedSeries({ entry, names }: { entry: LedgerSeries; names: ReadonlyMap<string, LedgerClassDefinition> }) {
  return (
    <figure className="min-w-0 space-y-3" data-maturity-series={entry.series}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-fg">{entry.series}</span>
        <span className="text-xs text-muted">{entry.rows[0]?.passRule}</span>
      </figcaption>
      <div className="space-y-3">
        {entry.rows.map(row => (
          <div key={row.line} className={RUN_GRID}>
            <RunLabel row={row} names={names} />
            <OutcomeBar row={row} />
          </div>
        ))}
      </div>
    </figure>
  );
}

/** A series of counts on one set and one rule (baseline against candidate, or a rerun), as bars against the series' denominator. */
function CountSeries({ entry, names, title }: { entry: LedgerSeries; names: ReadonlyMap<string, LedgerClassDefinition>; title?: string }) {
  return (
    <figure className="min-w-0 space-y-2.5" data-maturity-series={entry.series}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-fg">{title ?? entry.series}</span>
<Meta parts={[entry.rows[0]?.passRule, entry.of !== null ? `of ${ledgerCount(entry.of)}` : null]} />
      </figcaption>
      <div className="space-y-2.5">
        {entry.rows.map(row => (
          <div key={row.line} className={cn(RUN_GRID, "md:items-center")}>
            <RunLabel row={row} names={names} />
            <CountBar row={row} tone={ARM_TONE(row)} />
          </div>
        ))}
      </div>
    </figure>
  );
}

function DecisionChip({ decision }: { decision: LedgerDecision }) {
  return (
    <BrainStatus tone={decision.qualified ? "good" : "danger"} glyph={decision.qualified ? "check" : "cross"}>
      {decision.set.split(" ")[0]} · {decision.qualified ? "Qualified" : "Not qualified"}
    </BrainStatus>
  );
}

/** What one protocol compared: one pair when every set names the same, else said to be per set. */
function protocolPair(group: LedgerQualificationGroup): { candidate: string; comparator: string } | null {
  const first = group.decisions[0];
  if (!first) return null;
  return group.decisions.every(decision => decision.candidate === first.candidate && decision.comparator === first.comparator)
    ? { candidate: first.candidate, comparator: first.comparator } : null;
}

/**
 * One protocol, folded: its name, date, what it compared and every set's verdict stay in the summary line; the press
 * opens each verdict as written with its citation, then each set's counts, baseline against candidate.
 */
function QualificationGroup({ group, names, defaultOpen }: { group: LedgerQualificationGroup; names: ReadonlyMap<string, LedgerClassDefinition>; defaultOpen: boolean }) {
  const pair = protocolPair(group);
  return (
    <BrainDisclosure defaultOpen={defaultOpen} data-maturity-protocol={group.protocol} className="border-l-2 border-line-strong/50 pl-3"
      summary={
        <span className="block space-y-1.5">
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-fg">
            <span className="inline-flex items-center gap-2 text-sm font-semibold"><ClassMark evidenceClass="qualification" />{group.protocol}</span>
            {group.date ? <span className="text-xs text-muted">{group.date}</span> : null}
            <span className="text-xs text-muted">
              {pair ? <>candidate <span className="font-mono text-fg/80">{pair.candidate}</span> against <span className="font-mono text-fg/80">{pair.comparator}</span></>
                : "each set names its own candidate and comparator"}
            </span>
          </span>
          <span className="flex flex-wrap gap-1.5">{group.decisions.map(decision => <DecisionChip key={decision.line} decision={decision} />)}</span>
        </span>
      }>
      <div className="space-y-4 pt-1">
        <ul className="space-y-2">
          {group.decisions.map(decision => (
            <li key={decision.line} className="min-w-0 text-sm leading-6 text-fg/90">
              <span className="font-medium text-fg">{decision.set}</span>: {decision.decision}
              {!pair ? <span className="block text-xs leading-5 text-muted">Candidate <span className="font-mono">{decision.candidate}</span> against <span className="font-mono">{decision.comparator}</span></span> : null}
              <CiteQuoted cite={decision.cite} />
            </li>
          ))}
        </ul>
        {group.series.length ? (
          <div className="grid min-w-0 gap-x-8 gap-y-4 lg:grid-cols-2">
            {group.series.map(entry => <CountSeries key={entry.series} entry={entry} names={names} title={entry.series.replace(`${group.protocol} · `, "")} />)}
          </div>
        ) : <p className="text-xs leading-5 text-muted">The documents record these sets&apos; results only as percentages or without a denominator, so no count is charted for them; the figures not charted are listed at the end of this section.</p>}
      </div>
    </BrainDisclosure>
  );
}

/** Live checks, run by run, each against its own count of required cells; runs of one harness size are one folded group, the latest open. */
function LiveRuns({ rows }: { rows: readonly LedgerResult[] }) {
  const groups: { of: number; rows: LedgerResult[] }[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.of === row.of) last.rows.push(row); else groups.push({ of: row.of, rows: [row] });
  }
  return (
    <div className="space-y-2">
      {[...groups].reverse().map((group, index) => {
        const first = group.rows[0], last = group.rows[group.rows.length - 1];
        return (
          <BrainDisclosure key={first.line} defaultOpen={index === 0}
            summary={`${ledgerCount(group.of)} required cells: ${group.rows.length === 1 ? `one run, ${first.build}` : `${group.rows.length} runs, from ${first.build} to ${last.build}`}; the last passed ${ledgerCount(last.result)} of ${ledgerCount(last.of)}.`}>
            <ol className="grid min-w-0 gap-x-8 gap-y-3 pt-1 xl:grid-cols-2">
              {group.rows.map(row => (
                <li key={row.line} className={cn(RUN_GRID, "md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:items-center")}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 text-sm text-fg">
                      <ClassMark evidenceClass="live" /><span className="font-mono text-xs [overflow-wrap:anywhere]">{row.build}</span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                      <span>{row.arm === "candidate" ? "private candidate" : "deploy"}</span>
                      {row.date ? <span>{row.date}</span> : null}
                      <CiteRef cite={row.cite} />
                    </div>
                  </div>
                  <div className="min-w-0">
                    <CountBar row={row} tone={row.result === row.of ? "bg-good" : "bg-warm"} />
                    {row.failed ? <p className="text-xs text-danger">{ledgerCount(row.failed)} failed</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          </BrainDisclosure>
        );
      })}
    </div>
  );
}

/** The container's width, for an SVG whose text must stay at reading size. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(entries => { const next = Math.round(entries[0]?.contentRect.width ?? 0); if (next > 0) setWidth(next); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** The full suite's size on each recorded tree, every point "n of N"; the axis counts tests, not a share. */
function RegressionChart({ rows }: { rows: readonly LedgerResult[] }) {
  const [ref, measured] = useWidth<HTMLDivElement>();
  const width = Math.max(560, measured);
  const height = 240, left = 64, right = 24, top = 20, bottom = 44;
  if (!rows.length) return <p className="text-sm text-muted">The ledger records no full-suite run.</p>;
  const values = rows.flatMap(row => [row.result, row.of]);
  const step = 500;
  const low = Math.floor(Math.min(...values) / step) * step, high = Math.ceil(Math.max(...values) / step) * step || step;
  const ticks: number[] = [];
  for (let value = low; value <= high; value += step) ticks.push(value);
  const x = (index: number) => left + (rows.length === 1 ? 0 : (index / (rows.length - 1)) * (width - left - right));
  const y = (value: number) => top + (1 - (value - low) / Math.max(1, high - low)) * (height - top - bottom);
  const path = rows.map((row, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(row.result).toFixed(1)}`).join(" ");
  const last = rows[rows.length - 1], first = rows[0];
  return (
    <div ref={ref} className="max-w-full overflow-x-auto">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" className="block"
        aria-label={`Tests passed on each recorded tree, from ${ledgerCount(first.result)} of ${ledgerCount(first.of)} on ${first.build} to ${ledgerCount(last.result)} of ${ledgerCount(last.of)} on ${last.build}.`}>
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="stroke-line/60" strokeWidth={1} />
            <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted" fontSize={12}>{ledgerCount(tick)}</text>
          </g>
        ))}
        <path d={path} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {rows.map((row, index) => (
          <circle key={row.line} cx={x(index)} cy={y(row.result)} r={4.5} strokeWidth={2}
            className={cn("stroke-panel", row.result === row.of ? "fill-accent" : "fill-danger")}>
            <title>{`${row.build}${row.date ? `, ${row.date}` : ""}: ${ledgerCount(row.result)} of ${ledgerCount(row.of)} tests passed (${citeText(row.cite)})`}</title>
          </circle>
        ))}
        <text x={x(0)} y={y(first.result) - 12} textAnchor="start" className="fill-fg" fontSize={12}>{`${ledgerCount(first.result)} of ${ledgerCount(first.of)}`}</text>
        <text x={x(rows.length - 1)} y={y(last.result) - 12} textAnchor="end" className="fill-fg" fontSize={12} fontWeight={600}>{`${ledgerCount(last.result)} of ${ledgerCount(last.of)}`}</text>
        <text x={x(0)} y={height - 22} textAnchor="start" className="fill-muted" fontSize={12}>{first.build}</text>
        <text x={x(rows.length - 1)} y={height - 22} textAnchor="end" className="fill-muted" fontSize={12}>{last.build}</text>
        <text x={(left + width - right) / 2} y={height - 4} textAnchor="middle" className="fill-muted" fontSize={12}>Merged trees, in the order the documents record them ({rows.length} runs)</text>
      </svg>
    </div>
  );
}

/* ───────────────────────────── capability coverage ───────────────────────────── */

/* Ladder position → tone, from not built (quiet) to release qualified (the strongest). Every bar is also labelled in words. */
const LADDER_TONES = ["bg-line-strong/60", "bg-muted/60", "bg-accent/45", "bg-accent", "bg-good", "bg-brand-violet"];

function CoverageBars({ counts, ladder }: { counts: MaturityStatusCounts; ladder: Parsed<MaturityTable> }) {
  const capsColumn = counts.header[1];
  const tone = (column: string) => LADDER_TONES[Math.min(LADDER_TONES.length - 1, counts.statusColumns.indexOf(column))] ?? "bg-muted";
  const meaning = (column: string) => isUnparsed(ladder) ? null : ladder.rows.find(row => row.cells[0].replace(/\*\*/g, "").trim().toLowerCase() === column.toLowerCase())?.cells[1] ?? null;
  const rows = counts.total ? [...counts.rows, counts.total] : counts.rows;
  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="The status ladder, in order">
        {counts.statusColumns.map(column => (
          <li key={column} className="inline-flex items-center gap-1.5 text-xs text-fg/90">
            <span aria-hidden className={cn("inline-block size-2.5 rounded-sm", tone(column))} />{column}
          </li>
        ))}
      </ul>
      <div className="space-y-3">
        {rows.map(row => {
          const caps = row.counts[capsColumn] ?? 0;
          const isTotal = row === counts.total;
          const present = counts.statusColumns.filter(column => (row.counts[column] ?? 0) > 0);
          return (
            <div key={row.line} className={cn("grid min-w-0 gap-x-4 gap-y-1 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:items-center", isTotal && cn(BRAIN_DIVIDE, "pt-3"))}>
              <div className={cn("min-w-0 text-sm", isTotal ? "font-semibold text-fg" : "text-fg/90")}>{inline(row.area)}</div>
              <div className="min-w-0">
                <div role="img" aria-label={`${row.area.replace(/\*\*/g, "")}: ${present.map(column => `${column} ${row.counts[column]}`).join(", ")} of ${caps} capabilities`}
                  className="flex h-3 w-full gap-[2px] overflow-hidden rounded bg-line/25">
                  {present.map(column => <div key={column} className={cn("h-full first:rounded-l last:rounded-r", tone(column))} style={{ width: share(row.counts[column], caps) }} />)}
                </div>
                <p className="mt-1 text-xs leading-5 text-muted">
                  {present.map(column => `${column} ${row.counts[column]}`).join(" · ")} <span className="text-fg/80">of {caps} {capsColumn === "Caps" ? "capabilities" : capsColumn}</span>
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <BrainDisclosure summary="What each status on the ladder means, in the matrix's words.">
        <BrainFacts wide rows={counts.statusColumns.map(column => ({ key: column, k: column, v: meaning(column) ? inline(meaning(column) as string) : "Not described on the ladder." }))} />
        {!isUnparsed(ladder) ? <Citation source={ladder.source} /> : <Unparsed entry={ladder} />}
      </BrainDisclosure>
      <Citation source={counts.source} />
    </div>
  );
}

/* ───────────────────────────── the view ───────────────────────────── */

export function BrainMaturity() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => { setLoad({ state: "loading" }); setNonce(value => value + 1); }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null) as (BrainMaturityBody & { error?: string }) | null;
        if (!response.ok || !body) throw new Error(body?.error ?? `The read failed (HTTP ${response.status}).`);
        setLoad({ state: "ready", body });
      })
      .catch(error => { if (!controller.signal.aborted) setLoad({ state: "error", message: error instanceof Error ? error.message : String(error) }); });
    return () => controller.abort();
  }, [nonce]);

  return (
    <div className={cn(PANEL_1, "min-w-0 overflow-hidden")} data-brain-maturity={load.state}>
      <BrainBar title="Development evidence"
        sub="How far the Director has come, read from the Studio's own versioned engineering records. A development record, not a live health reading."
        actions={<>
          {load.state === "ready" ? <span className="text-xs text-muted">Read {new Date(load.body.generatedAt).toLocaleString()}</span> : null}
          <Button size="xs" variant="ghost" onClick={reload} disabled={load.state === "loading"}>Read again</Button>
        </>} />
      {load.state === "loading" ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted sm:px-6"><Spinner /> Reading the documents.</p> : null}
      {load.state === "error" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-6 sm:px-6">
          <BrainNote tone="danger">The maturity read failed: {load.message}</BrainNote>
          <Button size="xs" onClick={reload}>Read again after the error</Button>
        </div>
      ) : null}
      {load.state === "ready" ? <MaturityBody body={load.body} /> : null}
    </div>
  );
}

const PART = "px-4 py-6 sm:px-6";

function MaturityBody({ body }: { body: BrainMaturityBody }) {
  const ledger = isUnparsed(body.ledger) ? null : body.ledger;
  const results = ledger && !isUnparsed(ledger.results) ? ledger.results : [];
  const decisions = ledger && !isUnparsed(ledger.decisions) ? ledger.decisions : [];
  const charts = ledgerCharts(results, decisions);
  const names = new Map<string, LedgerClassDefinition>((ledger && !isUnparsed(ledger.classes) ? ledger.classes : []).map(entry => [entry.evidenceClass, entry] as const));
  const badRows = [...results, ...decisions].filter(isLedgerRowUnparsed);
  const absent = new Set(body.documents.filter(doc => doc.absent).map(doc => doc.file));
  const none = body.documents.length > 0 && absent.size === body.documents.length;

  if (none) return <div className={PART}><FreshInstallation absent={body.documents.filter(doc => doc.absent)} all /></div>;
  return (
    <>
      {absent.size > 0 && <div className={PART}><FreshInstallation absent={body.documents.filter(doc => doc.absent)} all={false} /></div>}
      <div className={PART}><StandingSummary body={body} charts={charts} names={names} /></div>
      <div className={cn(PART, BRAIN_DIVIDE)}><History body={body} charts={charts} names={names} badRows={badRows} /></div>
      <div className={cn(PART, BRAIN_DIVIDE)}><Coverage body={body} /></div>
      <div className={cn(PART, BRAIN_DIVIDE)}><Limitations body={body} /></div>
      <div className={cn(PART, BRAIN_DIVIDE)}><Research body={body} /></div>
      <div className={cn(PART, BRAIN_DIVIDE)}><Evidence body={body} results={results} decisions={decisions} /></div>
    </>
  );
}

/**
 * A FRESH OR PUBLIC INSTALLATION (owner principle, 2026-12-01). The Studio team's development records (the completion
 * matrix, the evaluation ledger, the Director's development checkpoint and its semantic coverage matrix) are not
 * distributed, so an installation without them is normal, never a fault: this
 * says so once, leaves out what would have been read from them, and points at the evidence the user collects.
 */
function FreshInstallation({ absent, all }: { absent: readonly MaturityDocumentMeta[]; all: boolean }) {
  return (
    <div className="max-w-4xl space-y-3" data-maturity-fresh={all ? "none" : "partial"}>
      <p className="text-sm leading-6 text-fg">
        <span className="font-medium">{all ? "This installation carries no development records." : "Some development records are not on this installation."}</span>{" "}
        The Studio team&apos;s own evaluation records are not distributed, so {all ? "nothing here is read from them" : "the parts of this page read from them are left out"}. That is
        normal on a fresh installation, not a fault: the Director works the same.
      </p>
      <p className="text-sm leading-6 text-muted">
        Your own evidence is collected as you work. Every Director turn is recorded on this machine: replay it on the Director view,
        and inspect each of its events in the trace inspector; runtime health shows what is running now.
      </p>
      <p className="text-xs leading-5 text-muted">{`Not on this installation: ${absent.map(doc => doc.file).join(", ")}.`}</p>
    </div>
  );
}

/* For people reading the public release: what this system is, in three sentences, beside the state it is in. */
function Transparency() {
  return (
    <p className="max-w-4xl text-sm leading-6 text-fg/90" data-maturity-intro="">
      <span className="font-medium text-fg">The Director is an evolving, local AI filmmaking system, still under development.</span>{" "}
      Everything here comes from the Studio&apos;s own versioned engineering records, shortfalls included: each figure is a count with its
      own denominator, date and build, and there is no overall score. Whether its models are answering right now is a separate live
      reading (Runtime health); an online model does not mean the Director is qualified.
    </p>
  );
}

/* What the five kinds of result mean, in the ledger's own words; closed, one press away. */
function ReadingGuide({ names, ledger }: { names: ReadonlyMap<string, LedgerClassDefinition>; ledger: Parsed<MaturityLedger> }) {
  return (
    <BrainDisclosure summary="How to read the evidence: five kinds of result, kept apart everywhere on this page.">
        <dl className="grid max-w-4xl gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          {LEDGER_CLASSES.map(evidenceClass => (
            <React.Fragment key={evidenceClass}>
              <dt className="flex items-start gap-2 text-sm font-medium text-fg"><ClassMark evidenceClass={evidenceClass} className="mt-1" />{names.get(evidenceClass)?.name ?? LEDGER_CLASS_WORDS[evidenceClass]}</dt>
              <dd className="text-sm leading-6 text-fg/90">{names.get(evidenceClass) ? inline(names.get(evidenceClass)!.meaning) : <span className="text-muted">The ledger&apos;s own definition could not be read.</span>}</dd>
            </React.Fragment>
          ))}
        </dl>
        {isUnparsed(ledger) ? <div className="mt-2"><Unparsed entry={ledger} /></div> : <Citation source={ledger.source} />}
    </BrainDisclosure>
  );
}

/** A meta line: its parts as separate items with gaps, so a wrap never starts a line with a separator. */
function Meta({ parts }: { parts: readonly React.ReactNode[] }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs leading-5 text-muted">
      {parts.filter(part => part !== null && part !== undefined && part !== "").map((part, index) => <span key={index} className="min-w-0">{part}</span>)}
    </span>
  );
}

function SummaryCell({ label, children, id }: { label: string; children: React.ReactNode; id?: string }) {
  return (
    <div className="min-w-0 space-y-2.5" data-maturity-summary-cell={id}>
      <div className={BRAIN_LABEL}>{label}</div>
      {children}
    </div>
  );
}

function StandingSummary({ body, charts, names }: { body: BrainMaturityBody; charts: LedgerCharts; names: ReadonlyMap<string, LedgerClassDefinition> }) {
  const served = body.servedBuild;
  /* The documents' own "not qualified" statement; of several, the one dated latest (an undated one only when none is dated). */
  const headline = body.qualificationHeadlines
    .filter((item): item is MaturityStatement => !isUnparsed(item) && /\bnot qualified\b/i.test(item.text))
    .reduce<MaturityStatement | null>((best, item) => !best || (item.source.evidenceDate ?? "") > (best.source.evidenceDate ?? "") ? item : best, null);
  const counts = body.coverage;
  const total = isUnparsed(counts) ? null : counts.total;
  const column = (pattern: RegExp) => isUnparsed(counts) ? null : counts.header.find(cell => pattern.test(cell)) ?? null;
  const demonstrated = column(/^demonstrated$/i), integrated = column(/^integrated$/i), human = column(/human accepted/i), release = column(/release qualified/i);
  const caps = isUnparsed(counts) ? null : counts.header[1];
  const director = isUnparsed(counts) ? null : counts.rows.find(row => /director/i.test(row.area)) ?? null;
  const criteria = charts.qualificationOther;
  const latest = charts.latestIndependent;
  /* The latest live check, said as a private candidate or a deploy; when it is a candidate, the latest deploy's beside it. */
  const latestDeploy = [...charts.live].reverse().find(row => row.arm !== "candidate") ?? null;
  const liveRuns = [charts.latestLive, charts.latestLive?.arm === "candidate" ? latestDeploy : null].filter((row): row is LedgerResult => !!row);
  const servedText = isUnparsed(served) ? maturityUnparsedText(served) : `Build ${served.buildId ?? "not recorded"}; slot ${served.slot ?? "not recorded"}; deployed revision ${served.servedRevision ?? "not recorded"}.`;
  const copy = joinText([
    `Served build: ${servedText}`,
    `Qualification: ${headline ? maturityStatementText(headline) : "No statement that the Director is not qualified was found in the parts read."}`,
    charts.qualified.length ? `Qualified on a sealed set: ${charts.qualified.map(decision => `${decision.set}, ${decision.protocol}, ${decision.date ?? "undated"} (${citeText(decision.cite)})`).join("; ")}` : "",
    ...criteria.flatMap(entry => entry.rows.map(resultText)),
    latest ? `Latest independent evaluation:\n${latest.rows.map(resultText).join("\n")}` : "",
    charts.latestRegression ? `Full suite: ${resultText(charts.latestRegression)}` : "",
    charts.latestLive ? `Live check: ${resultText(charts.latestLive)}` : "",
    total && caps ? `Capability coverage (matrix Total row): ${[demonstrated, integrated, human, release].filter(Boolean).map(name => `${name} ${total.counts[name as string]}`).join(", ")} of ${total.counts[caps]}. ${maturityCitation((counts as MaturityStatusCounts).source)}` : "",
  ]);

  return (
    <BrainSection title="Where the Director stands" id="maturity-summary" actions={<BrainCopy text={`Where the Director stands\n\n${copy}`} label="Copy summary" />}>
      <Transparency />
      <div className="grid min-w-0 gap-x-10 gap-y-8 pt-2 md:grid-cols-2 xl:grid-cols-3">
        <SummaryCell label="Qualification" id="qualification">
          {headline ? (
            <>
              <BrainStatus tone="danger" glyph="cross" size="md">Not qualified</BrainStatus>
              <Md text={headline.text} />
              <Citation source={headline.source} />
            </>
          ) : <BrainNote>No statement of the Director&apos;s qualification was found in the parts read; the statements are under Supporting evidence.</BrainNote>}
          {charts.qualified.length ? (
            <p className="text-sm leading-6 text-fg/90">
              Qualified on a sealed set: {charts.qualified.map((decision, index) => (
                <React.Fragment key={decision.line}>{index ? "; " : ""}<span className="font-medium text-fg">{decision.set}</span> ({decision.protocol}{decision.date ? `, ${decision.date}` : ""}, <CiteRef cite={decision.cite} />)</React.Fragment>
              ))}. A qualified unit is one capability, not the whole Director.
            </p>
          ) : null}
          {criteria.length ? (
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {criteria.flatMap(entry => entry.rows).map(row => (
                <BrainStat key={row.line} value={`${ledgerCount(row.result)} of ${ledgerCount(row.of)}`} label={row.series}
                  sub={<Meta parts={[row.passRule, row.date, <CiteRef key="c" cite={row.cite} />]} />} />
              ))}
            </div>
          ) : null}
        </SummaryCell>

        <SummaryCell label="Latest independent evaluation" id="independent">
          {latest ? (
            <>
              <p className="text-sm font-semibold text-fg">{latest.series}{latest.rows[0]?.date ? <span className="ml-2 text-xs font-normal text-muted">{latest.rows[0].date}</span> : null}</p>
              <ul className="space-y-2">
                {latest.rows.map(row => (
                  <li key={row.line} className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-fg">
                      <ClassMark evidenceClass={row.evidenceClass} className="self-center" />
                      <span className="font-semibold tabular-nums">{ledgerCount(row.result)} of {ledgerCount(row.of)}</span>
                      <span className="text-fg/80">{row.partial !== null ? `passed · ${ledgerCount(row.partial)} partial · ${ledgerCount(row.failed ?? 0)} failed` : row.passRule}</span>
                    </div>
                    <Meta parts={[<span key="a"><span className="capitalize">{row.arm}</span> <span className="font-mono [overflow-wrap:anywhere]">{row.build}</span></span>, names.get(row.evidenceClass)?.name ?? LEDGER_CLASS_WORDS[row.evidenceClass]]} />
                  </li>
                ))}
              </ul>
              <p className="text-xs leading-5 text-muted">Only the first run on a set is unseen evidence; a rerun after fixes shows the fixes hold on those cells.</p>
            </>
          ) : <BrainNote>The ledger records no independent evaluation{isUnparsed(body.ledger) ? " (it could not be read)" : ""}.</BrainNote>}
        </SummaryCell>

        <SummaryCell label="Software verification" id="software">
          {charts.latestRegression ? (
            <BrainStat value={`${ledgerCount(charts.latestRegression.result)} of ${ledgerCount(charts.latestRegression.of)}`} label="automated tests passed on the full suite"
              sub={<Meta parts={[<span key="b" className="font-mono [overflow-wrap:anywhere]">{charts.latestRegression.build}</span>, charts.latestRegression.date]} />} />
          ) : null}
          {liveRuns.map(row => (
            <BrainStat key={row.line} value={`${ledgerCount(row.result)} of ${ledgerCount(row.of)}`}
              label={row.arm === "candidate" ? "required live-check cells passed on a private candidate (before deploy)" : "required live-check cells passed on a deploy"}
              sub={<Meta parts={[<span key="b" className="font-mono [overflow-wrap:anywhere]">{row.build}</span>, row.date]} />} />
          ))}
          <p className="text-xs leading-5 text-muted">These show nothing broke. They do not measure what the Director says.</p>
        </SummaryCell>

        <SummaryCell label="Capability coverage" id="coverage">
          {isUnparsed(counts) ? <Unparsed entry={counts} /> : total && caps && demonstrated ? (
            <>
              <BrainStat value={`${total.counts[demonstrated]} of ${total.counts[caps]}`} label={`capabilities ${demonstrated} (ran on named hardware with recorded evidence)`} />
              <p className="text-sm leading-6 text-fg/90">
                {[integrated, human, release].filter((name): name is string => !!name).map(name => `${name} ${total.counts[name]}`).join(" · ")}
              </p>
              {director ? <p className="text-xs leading-5 text-muted">{inline(director.area)}: {demonstrated} {director.counts[demonstrated]} of {director.counts[caps]}{human ? ` · ${human} ${director.counts[human]}` : ""}</p> : null}
            </>
          ) : <BrainNote>The status table has no Total row.</BrainNote>}
        </SummaryCell>

        <SummaryCell label="Build serving this page" id="build">
          {isUnparsed(served) ? <Unparsed entry={served} /> : (
            <BrainFacts rows={[
              { k: "Build", v: served.buildId ?? "not recorded", mono: true },
              { k: "Slot", v: served.slot ?? "not recorded", mono: true },
              { k: "Revision", v: served.servedRevision ?? "not recorded by this build", mono: true },
            ]} />
          )}
          {isUnparsed(body.baseline) ? <Unparsed entry={body.baseline} /> : (
            <BrainDisclosure summary={`The documents' baseline${body.baseline.source.evidenceDate ? ` (${body.baseline.source.evidenceDate})` : ""}: which deploy it names and how it was validated.`}>
              <Md text={body.baseline.text} />
              <Citation source={body.baseline.source} />
            </BrainDisclosure>
          )}
        </SummaryCell>

        <SummaryCell label="Limitations and work under way" id="work">
          <p className="text-sm leading-6 text-fg/90">The documents track the Director&apos;s open defects, what it cannot do yet, the limits of the image and motion models, and the next units of work in a recommended order.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a href="#maturity-limits-title" className="focusable rounded text-accent underline underline-offset-2">Known limitations</a>
            <a href="#maturity-rnd-title" className="focusable rounded text-accent underline underline-offset-2">Active development and research</a>
            <a href="#maturity-history-title" className="focusable rounded text-accent underline underline-offset-2">Evaluation history</a>
          </div>
        </SummaryCell>
      </div>
      <ReadingGuide names={names} ledger={body.ledger} />
    </BrainSection>
  );
}

function History({ body, charts, names, badRows }: { body: BrainMaturityBody; charts: LedgerCharts; names: ReadonlyMap<string, LedgerClassDefinition>; badRows: readonly LedgerRowUnparsed[] }) {
  const ledger = body.ledger;
  const graded = charts.fresh.filter(entry => entry.graded);
  const counted = [...charts.fresh.filter(entry => !entry.graded), ...charts.other];
  return (
    <BrainSection title="Evaluation history" id="maturity-history"
      sub="Each chart keeps one set and one rule; runs on different sets are never put on one scale. Every bar is a count over its own denominator, and both are printed.">
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Kinds of result">
        {LEDGER_CLASSES.map(evidenceClass => <li key={evidenceClass}><ClassName evidenceClass={evidenceClass} names={names} /></li>)}
      </ul>
      {isUnparsed(ledger) ? <Unparsed entry={ledger} /> : null}
      {ledger && !isUnparsed(ledger) && isUnparsed(ledger.results) ? <Unparsed entry={ledger.results} /> : null}
      {ledger && !isUnparsed(ledger) && isUnparsed(ledger.decisions) ? <Unparsed entry={ledger.decisions} /> : null}

      <div className="space-y-10 pt-2">
        <div className="space-y-5">
          <div>
            <PanelTitle as="h4" className="text-fg">Fresh evaluation sets, graded blind</PanelTitle>
            <p className="mt-0.5 max-w-3xl text-xs leading-5 text-muted">
              Each set was frozen before the build ran. The first run on each build is unseen evidence; a later run after fixes is an exposed rerun.
            </p>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg/90" aria-label="Grades">
              <li className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-good" />passed</li>
              <li className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-warm" />partial</li>
              <li className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-danger" />failed</li>
            </ul>
          </div>
          {graded.length ? <div className="grid min-w-0 gap-x-10 gap-y-8 xl:grid-cols-2">{[...graded].reverse().map(entry => <GradedSeries key={entry.series} entry={entry} names={names} />)}</div>
            : <p className="text-sm text-muted">The ledger records no graded fresh set.</p>}
          {counted.length ? <div className="grid min-w-0 gap-x-10 gap-y-6 xl:grid-cols-2">{counted.map(entry => <CountSeries key={entry.series} entry={entry} names={names} />)}</div> : null}
        </div>

        <div className="space-y-5">
          <div>
            <PanelTitle as="h4" className="text-fg">Formal qualification</PanelTitle>
            <p className="mt-0.5 max-w-3xl text-xs leading-5 text-muted">
              Sealed sets, each run once under a protocol written before any result, graded blind, against a named comparator. A set qualifies only under its own protocol&apos;s rule (paired comparisons and hard gates), so these counts alone do not decide it; each verdict shown is the protocol&apos;s.
            </p>
          </div>
          <div className="space-y-3">{[...charts.qualification].reverse().map((group, index) => <QualificationGroup key={group.protocol} group={group} names={names} defaultOpen={index === 0} />)}</div>
        </div>

        <div className="space-y-4">
          <div>
            <PanelTitle as="h4" className="text-fg">Live development checks</PanelTitle>
            <p className="mt-0.5 max-w-3xl text-xs leading-5 text-muted">The live-check harness on each development candidate and deploy, on disposable data. It grew over time; each group names its count of required cells.</p>
          </div>
          {charts.live.length ? <LiveRuns rows={charts.live} /> : <p className="text-sm text-muted">The ledger records no live check.</p>}
        </div>

        <div className="space-y-3">
          <div>
            <PanelTitle as="h4" className="text-fg">Full automated suite</PanelTitle>
            <p className="mt-0.5 max-w-3xl text-xs leading-5 text-muted">
              {charts.regression.length && charts.regression.every(row => row.result === row.of)
                ? "Every recorded run passed every test it ran; the line shows the suite growing as the Studio grew."
                : "Tests passed on each recorded tree; a red point is a run that did not pass every test."}
            </p>
          </div>
          <RegressionChart rows={charts.regression} />
          <BrainDisclosure summary="Every full-suite run as a table, with where each figure is written.">
            <TableFrame header={["Tree", "Date", "Passed", "Of", "Source"]}
              rows={charts.regression.map(row => ({ key: row.line, cells: [<span key="b" className="font-mono">{row.build}</span>, row.date ?? "—", ledgerCount(row.result), ledgerCount(row.of), <CiteRef key="s" cite={row.cite} />] }))} />
          </BrainDisclosure>
        </div>

        {badRows.length ? (
          <BrainNote tone="warm">
            <p>{badRows.length === 1 ? "One ledger row does" : `${badRows.length} ledger rows do`} not have the ledger&apos;s shape, so {badRows.length === 1 ? "it is" : "they are"} shown as written and not charted:</p>
            <ul className="mt-1 space-y-1 text-xs leading-5">
              {badRows.map(row => <li key={row.line}><span className="font-mono">docs/DIRECTOR_EVALUATIONS.md:{row.line}</span>: {row.reason} <span className="text-fg/70">({row.cells.join(" | ")})</span></li>)}
            </ul>
          </BrainNote>
        ) : null}

        {ledger && !isUnparsed(ledger) ? (
          <BrainDisclosure summary="Figures the documents record that are not charted here, and why.">
            {isUnparsed(ledger.notTranscribed) ? <Unparsed entry={ledger.notTranscribed} /> : <DocTable table={ledger.notTranscribed} />}
          </BrainDisclosure>
        ) : null}
      </div>
    </BrainSection>
  );
}

function Coverage({ body }: { body: BrainMaturityBody }) {
  const counts = body.coverage;
  return (
    <BrainSection title="Capability coverage" id="maturity-coverage"
      sub="The Completion Matrix's own count of tracked capabilities by area, on its status ladder. A green suite is not a demonstration, and a demonstration is not acceptance.">
      {isUnparsed(counts) ? <Unparsed entry={counts} /> : <CoverageBars counts={counts} ladder={body.ladder} />}
      {!isUnparsed(counts) && counts.total && Object.values(counts.totalAgrees).some(agrees => !agrees)
        ? <BrainNote tone="warm">The matrix&apos;s Total row does not equal the sum of its rows in: {Object.entries(counts.totalAgrees).filter(([, agrees]) => !agrees).map(([column]) => column).join(", ")}.</BrainNote> : null}
      <BrainDisclosure summary="The matrix's notes on these counts, as written.">
        {isUnparsed(body.coverageNotes) ? <Unparsed entry={body.coverageNotes} /> : <Statements items={body.coverageNotes} empty="No notes were found." />}
      </BrainDisclosure>
    </BrainSection>
  );
}

function GroupDisclosure({ summary, group, defaultOpen = false }: { summary: string; group: Parsed<MaturityGapGroup>; defaultOpen?: boolean }) {
  return (
    <BrainDisclosure defaultOpen={defaultOpen} summary={summary}>
      {isUnparsed(group) ? <Unparsed entry={group} /> : <Statements items={group.items} empty="Nothing is listed." />}
    </BrainDisclosure>
  );
}

const groupCount = (group: Parsed<MaturityGapGroup>) => isUnparsed(group) ? "could not be read" : `${group.items.length} ${group.items.length === 1 ? "item" : "items"}`;

function Limitations({ body }: { body: BrainMaturityBody }) {
  const catalogue = body.unsupported.catalogue;
  return (
    <BrainSection title="Known limitations" id="maturity-limits"
      sub="What the documents say is wrong, missing or weak, in their own words. Each item opens with its first paragraph; the rest is one click away."
      actions={<BrainCopy label="Copy as text" text={joinText(["Known limitations", textOf.group(body.directorDefects), ...body.remainingLimits.map(textOf.statement), textOf.group(body.generationModel), ...body.limitationGroups.map(textOf.group)])} />}>
      <div className="space-y-3">
        <GroupDisclosure defaultOpen group={body.directorDefects} summary={`The Director's tracked defects (Completion Matrix; ${groupCount(body.directorDefects)}).`} />
        <BrainDisclosure summary={`Remaining limits of the semantic Director (semantic coverage; ${body.remainingLimits.filter(item => !isUnparsed(item)).length} items).`}>
          <Statements items={body.remainingLimits} empty="No remaining limits were found." />
        </BrainDisclosure>
        <BrainDisclosure summary={isUnparsed(catalogue) ? "What the Director cannot start (the operation catalogue could not be read)." : `What the Director cannot start: ${catalogue.length} operations in this build's catalogue, with the reply it gives.`}>
          {isUnparsed(catalogue) ? <Unparsed entry={catalogue} /> : (
            <ul className="space-y-2.5">
              {catalogue.map(entry => (
                <li key={entry.id} className="min-w-0 border-l-2 border-line py-0.5 pl-3">
                  <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium text-fg">{entry.label}</span><BrainStatus tone="muted">{entry.elsewhere ? "Elsewhere in the Studio" : "Nowhere in the Studio"}</BrainStatus></div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-fg/90">{entry.reply}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted"><span className="font-mono">lib/director/operation-catalogue.ts</span> · read from the code this process runs.</p>
          <div className="mt-3 space-y-3">
            {isUnparsed(body.unsupported.documented) ? <Unparsed entry={body.unsupported.documented} /> : <DocTable label="Not integrated (owner identified)" table={body.unsupported.documented} />}
            <div className="space-y-2"><div className={BRAIN_LABEL}>Human-only</div><Statements items={[body.unsupported.humanOnly]} empty="" /></div>
          </div>
        </BrainDisclosure>
        <GroupDisclosure group={body.generationModel} summary={`The film itself: what the image and motion models do not yet deliver (${groupCount(body.generationModel)}).`} />
        {body.limitationGroups.map((group, index) => (
          <GroupDisclosure key={index} group={group} summary={isUnparsed(group) ? "An acceptance-gap group that could not be read." : `${group.source.heading} (${groupCount(group)}).`} />
        ))}
      </div>
    </BrainSection>
  );
}

function Research({ body }: { body: BrainMaturityBody }) {
  const units = body.outstanding.nextUnits;
  const open = isUnparsed(units) ? [] : units.items.filter(item => !item.struck);
  const done = isUnparsed(units) ? [] : units.items.filter(item => item.struck);
  return (
    <BrainSection title="Active development and research" id="maturity-rnd"
      sub="The Completion Matrix's recommended order of the next bounded units, and the decisions only the owner can make. Items the document strikes through are done, decided or withdrawn."
      actions={<BrainCopy label="Copy as text" text={joinText(["Active development and research", textOf.group(units), textOf.group(body.outstanding.ownerDecisions)])} />}>
      {isUnparsed(units) ? <Unparsed entry={units} /> : (
        <>
          <Statements items={open} empty="Every listed unit is struck through in the document." />
          {done.length ? <BrainDisclosure summary={`Units the document strikes through (${done.length}).`}><Statements items={done} empty="" /></BrainDisclosure> : null}
          <Citation source={units.source} />
        </>
      )}
      <GroupDisclosure group={body.outstanding.ownerDecisions} summary={`Decisions only the owner can make (${groupCount(body.outstanding.ownerDecisions)}).`} />
    </BrainSection>
  );
}

/* ───────────────────────────── supporting evidence ───────────────────────────── */

const EVIDENCE_CLASSES: readonly MaturityEvidenceClass[] = ["formal-qualification", "human-acceptance", "previously-unseen", "exposed-rerun", "live-check", "software-tests"];

function classRows(tables: readonly Parsed<MaturityTable>[], evidenceClass: MaturityEvidenceClass | null) {
  return tables.flatMap(table => {
    if (isUnparsed(table)) return [];
    const rows = table.rows.filter(row => evidenceClass ? row.classification.classes.includes(evidenceClass) : !row.classification.classes.length);
    return rows.length ? [{ table, rows }] : [];
  });
}

function classStatements(evidence: readonly Parsed<MaturityStatement>[], evidenceClass: MaturityEvidenceClass) {
  return evidence.filter((item): item is MaturityStatement => !isUnparsed(item) && item.classification.classes.includes(evidenceClass));
}

function DocumentRow({ doc }: { doc: MaturityDocumentMeta }) {
  return (
    <li className="min-w-0 space-y-1 border-l-2 border-line-strong/50 py-0.5 pl-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm text-fg [overflow-wrap:anywhere]">{doc.file}</span>
        {doc.error ? <BrainStatus tone="danger" glyph="cross">Not read</BrainStatus> : <BrainStatus tone="good" glyph="check">Read</BrainStatus>}
        <BrainCopy text={doc.file} label="Copy path" />
        {doc.sha256 ? <BrainCopy text={doc.sha256} label="Copy sha256" /> : null}
      </div>
      <p className={cn(BRAIN_MONO, "text-muted")}>sha256 {doc.sha256 ?? "not read"}</p>
      <p className="text-xs leading-5 text-muted">
        {doc.bytes === null ? "" : `${doc.bytes.toLocaleString()} bytes · `}{doc.modifiedAt ? `modified ${new Date(doc.modifiedAt).toLocaleString()} · ` : ""}
        {doc.newestDate ? <>newest date written: {doc.newestDate.date} (“{inline(doc.newestDate.where)}”, line {doc.newestDate.line})</> : "no date written in a heading or bold lead"}
        {doc.error ? <span className="text-danger"> · {doc.error}</span> : null}
      </p>
    </li>
  );
}

function Evidence({ body, results, decisions }: { body: BrainMaturityBody; results: readonly (LedgerResult | LedgerRowUnparsed)[]; decisions: readonly (LedgerDecision | LedgerRowUnparsed)[] }) {
  const counts = body.coverage;
  const unclassified = classRows(body.evaluationTables, null);
  const broken = [...body.evaluationTables, ...body.evidence].filter(isUnparsed);
  const servedText = isUnparsed(body.servedBuild) ? maturityUnparsedText(body.servedBuild)
    : `Build ${body.servedBuild.buildId ?? "not recorded"}; slot ${body.servedBuild.slot ?? "not recorded"}; deployed revision ${body.servedBuild.servedRevision ?? "not recorded"} (${body.servedBuild.source}).`;
  return (
    <BrainSection title="Supporting evidence" id="maturity-evidence"
      sub="Everything above, as the documents write it: tables cell for cell and statements whole, each with its file, heading, line and date. Sorted only by the documents' own words.">
      <div className="space-y-3">
        <BrainDisclosure summary="The qualification statements, as the documents state them.">
          <Statements items={body.qualificationHeadlines} empty="No qualification statement was found in the parts read." />
        </BrainDisclosure>

        <BrainDisclosure summary={`The evaluation ledger, every row as written (${results.length} results and ${decisions.length} decisions).`}>
          <div className="space-y-4">
            <TableFrame firstSticky header={["Series", "Class", "Arm", "Build", "Result", "Partial", "Failed", "Of", "Date", "Counts as a pass", "Source"]}
              rows={results.map(row => isLedgerRowUnparsed(row)
                ? { key: row.line, cells: [<span key="r" className="text-warm">Not read (line {row.line}): {row.reason}</span>, row.cells.join(" | "), "", "", "", "", "", "", "", "", ""] }
                : { key: row.line, cells: [row.series, LEDGER_CLASS_WORDS[row.evidenceClass], row.arm, <span key="b" className="font-mono">{row.build}</span>, ledgerCount(row.result), row.partial === null ? "—" : ledgerCount(row.partial), row.failed === null ? "—" : ledgerCount(row.failed), ledgerCount(row.of), row.date ?? "—", row.passRule, <CiteQuoted key="s" cite={row.cite} />] })} />
            <TableFrame firstSticky header={["Protocol", "Set", "Candidate", "Comparator", "Decision", "Date", "Source"]}
              rows={decisions.map(row => isLedgerRowUnparsed(row)
                ? { key: row.line, cells: [<span key="r" className="text-warm">Not read (line {row.line}): {row.reason}</span>, row.cells.join(" | "), "", "", "", "", ""] }
                : { key: row.line, cells: [row.protocol, row.set, <span key="c" className="font-mono">{row.candidate}</span>, <span key="p" className="font-mono">{row.comparator}</span>, row.decision, row.date ?? "—", <CiteQuoted key="s" cite={row.cite} />] })} />
            {!isUnparsed(body.ledger) ? <Citation source={body.ledger.source} /> : <Unparsed entry={body.ledger} />}
          </div>
        </BrainDisclosure>

        {EVIDENCE_CLASSES.map(evidenceClass => {
          const tables = classRows(body.evaluationTables, evidenceClass);
          const statements = classStatements(body.evidence, evidenceClass);
          return (
            <BrainDisclosure key={evidenceClass} summary={`What the documents call ${MATURITY_CLASS_WORDS[evidenceClass].toLowerCase()}: ${tables.reduce((sum, entry) => sum + entry.rows.length, 0)} table rows and ${statements.length} statements, sorted by their own words.`}>
              <div className="space-y-4">
                {tables.map(entry => <DocTable key={`${entry.table.source.file}:${entry.table.source.line}`} table={entry.table} rows={entry.rows} classColumn />)}
                {statements.length ? <Statements items={statements} empty="" /> : null}
                {!tables.length && !statements.length ? <p className="text-sm text-muted">The documents name no evidence of this kind in the parts read.</p> : null}
                {evidenceClass === "formal-qualification" && broken.length ? <div className="space-y-2">{broken.map((entry, index) => <Unparsed key={index} entry={entry} />)}</div> : null}
              </div>
            </BrainDisclosure>
          );
        })}

        <BrainDisclosure summary={`Evaluation table rows whose words name no kind of evidence (${unclassified.reduce((sum, entry) => sum + entry.rows.length, 0)}), shown as written and not sorted.`}>
          <div className="space-y-4">{unclassified.length ? unclassified.map(entry => <DocTable key={`${entry.table.source.file}:${entry.table.source.line}`} table={entry.table} rows={entry.rows} />) : <p className="text-sm text-muted">Every evaluation row read names its kind.</p>}</div>
        </BrainDisclosure>

        <BrainDisclosure summary="The Completion Matrix's status ladder and status counts by area, cell for cell.">
          <div className="space-y-4">
            {isUnparsed(body.ladder) ? <Unparsed entry={body.ladder} /> : <DocTable label="The status ladder" table={body.ladder} />}
            {isUnparsed(counts) ? <Unparsed entry={counts} /> : (
              <DocTable label="Status counts by area" table={{ source: counts.source, caption: counts.caption, header: counts.header,
                rows: [...counts.rows, ...(counts.total ? [counts.total] : [])].map(row => ({ cells: row.cells, line: row.line, classification: { classes: [], matched: [], where: null } })) }} />
            )}
          </div>
        </BrainDisclosure>

        <BrainDisclosure summary="The Director's operations and pieces: integrated, live and qualified, per the semantic coverage and the foundation.">
          <div className="space-y-4">
            {isUnparsed(body.implementationColumns) ? <Unparsed entry={body.implementationColumns} /> : <div><Md text={body.implementationColumns.text} className="text-xs leading-5 text-muted" /><Citation source={body.implementationColumns.source} /></div>}
            {body.implementationTables.map((table, index) => isUnparsed(table) ? <Unparsed key={index} entry={table} /> : <DocTable key={`${table.source.file}:${table.source.line}`} table={table} />)}
          </div>
        </BrainDisclosure>

        <div className={cn(BRAIN_DIVIDE, "space-y-3 pt-4")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <PanelTitle as="h4" className="text-fg">The versioned documents this page read</PanelTitle>
            <BrainCopy label="Copy sources" text={joinText([body.locality, `Served build: ${servedText}`, ...body.documents.map(doc => `${doc.file}: sha256 ${doc.sha256 ?? "not read"}; ${doc.bytes ?? "?"} bytes; modified ${doc.modifiedAt ?? "unknown"}${doc.error ? `; error: ${doc.error}` : ""}`)])} />
          </div>
          <p className="max-w-3xl text-sm leading-6 text-fg/90">{body.locality} Each document&apos;s sha256 identifies the exact revision of the evidence shown; every citation on this page is a path and line in one of them.</p>
          <ul className="space-y-3">{body.documents.map(doc => <DocumentRow key={doc.file} doc={doc} />)}</ul>
          <p className="text-xs leading-5 text-muted [overflow-wrap:anywhere]">Served build: {servedText}</p>
        </div>
      </div>
    </BrainSection>
  );
}
