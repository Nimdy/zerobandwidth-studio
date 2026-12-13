"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PANEL_2, SectionLabel } from "@/components/ui/primitives";
import { fetchTakeReceipts } from "@/lib/api-client";
import { compareReceiptColumns, shotWordsNow, type CompareReceiptColumn } from "@/lib/projects/take-compare";
import { takeName, type TakeReceiptReading, type TakeStackEntry } from "@/lib/projects/take-stack";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const ROWS: readonly { readonly id: string; readonly label: string; readonly value: (column: CompareReceiptColumn) => ReactNode }[] = [
  { id: "seed", label: "seed", value: (column) => <span className={cn(column.qaRetake && "text-warm")}
    title={column.qaRetake ? `The QA gate drew this take again with a new seed; the seed set was ${column.admittedSeed ?? "not recorded"}.` : undefined}>
    {column.seed}{column.qaRetake && column.admittedSeed !== null ? <span className="block text-3xs text-muted">set {column.admittedSeed}</span> : null}</span> },
  { id: "lane", label: "lane", value: (column) => <span className="break-all">{column.lane}</span> },
  { id: "words", label: "words", value: (column) => <span className={cn(column.words === "differ" && "text-warm")}>{column.words === "same" ? "= the shot's words now" : column.words === "differ" ? "≠ the shot's words now" : "not recorded"}</span> },
  { id: "head", label: "head", value: (column) => <span className={cn(column.crossAngle && "text-warm")}>{column.head}</span> },
  { id: "verdict", label: "verdict", value: (column) => column.verdict },
];

/**
 * THE RECEIPTS OF TWO TAKES (spec §3 and §6.3, P9), side by side, each line read from the take's Run and its receipt
 * (`GET …/takes/receipts`): the seed the receipt bound (marked QA retake, with the seed set under it, when the QA gate drew
 * it again, AGENTS.md §8bl), the lane that drew it, whether the words it bound are the shot's words now (and both, when they
 * are not), a head-angle reading only where a face instrument recorded one, and a verdict only where the artist recorded
 * one. Never a score, never inferred. Compare holds it beside its stage; a host may mount it alone for any two takes.
 */
export function TakeReceipts({ project, shot, lens, a, b, className }: {
  project: Project;
  shot: Shot;
  lens: "still" | "motion";
  a: TakeStackEntry | null;
  b: TakeStackEntry | null;
  className?: string;
}) {
  const kind = lens === "motion" ? "clip" : "still";
  const [receipts, setReceipts] = useState<readonly TakeReceiptReading[] | null>(null);
  const runKey = [a?.runId, b?.runId].filter(Boolean).join(",");
  useEffect(() => {
    if (!runKey) { setReceipts([]); return; }
    let live = true;
    setReceipts(null);
    void fetchTakeReceipts(project.id, shot.id, runKey.split(","))
      .then((rows) => { if (live) setReceipts(rows); })
      .catch(() => { if (live) setReceipts([]); });
    return () => { live = false; };
  }, [project.id, shot.id, runKey]);
  const wordsNow = shotWordsNow(shot, kind);
  const columns = compareReceiptColumns([a, b], receipts, wordsNow);
  const differing = columns.filter((column) => column.words === "differ" && column.boundWords);
  return (
    <aside aria-label="Receipts of the compared takes" data-compare-receipts="" className={cn(PANEL_2, "zb-edm-receipts min-h-0 min-w-0 overflow-y-auto p-3 text-xs", className)}>
      <SectionLabel as="h3" className="mb-2 text-accent">Receipts</SectionLabel>
      {!columns.length ? <p className="text-muted">Choose a take to read its Run.</p> : <table className="w-full table-fixed border-collapse">
        <thead><tr><th className="w-16" />{columns.map((column, index) => <th key={column.key} scope="col" className="pb-1.5 text-left font-mono text-2xs font-bold text-fg">
          <span className={cn("zb-edm-tag rounded px-1", index === 0 ? "zb-edm-tag-a" : "zb-edm-tag-b")}>{index === 0 ? "A" : "B"}</span> {column.name}</th>)}</tr></thead>
        <tbody>{ROWS.map((row) => <tr key={row.id} data-receipt-row={row.id} className="border-t border-line/70 align-top">
          <th scope="row" className="py-1.5 pr-2 text-left text-2xs font-semibold uppercase tracking-wider text-muted">{row.label}</th>
          {columns.map((column) => <td key={column.key} data-receipt-cell={column.name} className="min-w-0 py-1.5 pr-2 font-mono text-2xs text-fg/90">{row.value(column)}</td>)}
        </tr>)}</tbody>
      </table>}
      {differing.map((column) => <details key={column.key} className="mt-2 text-2xs">
        <summary className="focusable cursor-pointer text-warm">{column.name}&apos;s words, beside the shot&apos;s words now</summary>
        <p className="mt-1 whitespace-pre-wrap rounded bg-bg/60 p-2 text-fg/85">{column.boundWords}</p>
        <p className="mt-1 whitespace-pre-wrap rounded bg-bg/60 p-2 text-muted">{wordsNow}</p>
      </details>)}
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-2 text-2xs">
        {[a, b].map((entry, index) => entry?.runId ? <a key={entry.key} href={`/runs/${encodeURIComponent(entry.runId)}`} className="text-accent hover:underline">{index === 0 ? "A" : "B"} · open {takeName(entry)}&apos;s Run ↗</a> : null)}
      </div>
      <p className="mt-2 text-3xs leading-relaxed text-muted">Each line is what the {kind === "clip" ? "clip's" : "still's"} Run and receipt recorded. A seed marked QA retake is the one the QA gate drew again with; the seed set is under it. Head angles appear only where a face instrument recorded them, and a verdict only where you recorded one.</p>
    </aside>
  );
}
