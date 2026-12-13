"use client";

import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import type { LabProvenanceKind } from "@/lib/lab/viz/provenance";
import type { CaptionLintFinding } from "@/lib/training/training-contract";

/**
 * The Train tab's small shared pieces: a card with a caps title and its
 * provenance tag, a held line (one line, truncated, the full text in its
 * title, so a long value never moves the row under it), and a caption drawn
 * with its lint underlined (advice, hover for why).
 */

export function TrainCard({ title, tag, tagDetail, right, className, children, as: Tag = "section", ref, ...rest }: {
  /** The card's own element (the Set scrolls its inspector into view by it). */
  ref?: Ref<HTMLElement>;
  title: ReactNode;
  tag?: LabProvenanceKind;
  tagDetail?: string;
  right?: ReactNode;
  className?: string;
  children?: ReactNode;
  as?: "section" | "div" | "article";
} & Record<`data-${string}`, string | undefined>) {
  return (
    <Tag ref={ref as Ref<HTMLDivElement>} className={cn("min-w-0 rounded-lg border border-line bg-panel/60 px-2.5 py-2", className)} {...rest}>
      <header className="flex min-w-0 items-center gap-2">
        <h3 className="min-w-0 truncate text-2xs font-semibold uppercase tracking-wider text-fg/85">{title}</h3>
        {right && <div className="ml-auto flex shrink-0 items-center gap-1.5">{right}</div>}
        {tag && <span className={cn(!right && "ml-auto")}><ProvenanceTag kind={tag} detail={tagDetail} /></span>}
      </header>
      {children !== undefined && <div className="mt-1 min-w-0">{children}</div>}
    </Tag>
  );
}

/**
 * YOU ARE HERE (owner, 2026-11-15: "brand new users are able to easily do everything and it's helpful"). One line
 * above a stop: its number of five, what it is for, and what comes after it. Words only: the move itself is the
 * status line's button or the stop's own, so a page never offers two buttons to one place.
 */
export function StopGuide({ number, of, name, purpose, then }: { number: number; of: number; name: string; purpose: string; then: string | null }) {
  return (
    <p data-train-stop-guide={number} className="max-w-6xl text-meta leading-relaxed text-fg/90">
      <span className="mr-1.5 whitespace-nowrap rounded bg-panel-2 px-1.5 py-px text-2xs font-semibold uppercase tracking-wider text-fg">{`Step ${number} of ${of} · ${name}`}</span>
      {purpose}
      {then && <span className="text-muted">{` ${then}`}</span>}
    </p>
  );
}

/** A caption with the lint's findings underlined: advice, never a refusal. */
export function LintedCaption({ caption, lint, className }: { caption: string; lint: readonly CaptionLintFinding[]; className?: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  lint.filter((finding) => finding.end > finding.start).forEach((finding, index) => {
    if (finding.start < at) return;
    if (finding.start > at) parts.push(caption.slice(at, finding.start));
    parts.push(
      <mark key={index} title={`${finding.kind}: ${finding.note}`} data-lint={finding.kind} className="bg-transparent text-fg underline decoration-warm decoration-wavy underline-offset-2">
        {caption.slice(finding.start, finding.end)}
      </mark>,
    );
    at = finding.end;
  });
  if (at < caption.length) parts.push(caption.slice(at));
  return <span className={cn("break-words", className)}>{parts}</span>;
}

export const TONE_TEXT: Readonly<Record<"accent" | "warm" | "danger" | "good" | "muted", string>> = Object.freeze({
  accent: "text-accent",
  warm: "text-warm",
  danger: "text-danger",
  good: "text-good",
  muted: "text-muted",
});

export const TONE_DOT: Readonly<Record<"accent" | "warm" | "danger" | "good" | "muted", string>> = Object.freeze({
  accent: "bg-accent",
  warm: "bg-warm",
  danger: "bg-danger",
  good: "bg-good",
  muted: "bg-muted",
});

/** A small chip naming where a value came from, or what it is (typed, from take, this build). */
export function Chip({ children, tone = "muted", title }: { children: ReactNode; tone?: "muted" | "accent" | "warm" | "good" | "danger"; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-px text-2xs leading-4",
      tone === "accent" ? "border-accent/40 text-accent" : tone === "warm" ? "border-warm/40 text-warm" : tone === "good" ? "border-good/40 text-good" : tone === "danger" ? "border-danger/40 text-danger" : "border-line text-muted")}
    >
      {children}
    </span>
  );
}

/** "UNJUDGED": a preview is a depiction until the artist judges Lab takes (Judge, next pass). */
export function Unjudged() {
  return <span data-unjudged className="shrink-0 rounded border border-warm/40 px-1 font-mono text-3xs uppercase leading-4 tracking-wider text-warm">unjudged</span>;
}

/** The URL of one recorded preview, by the SHA-256 samples.jsonl recorded for it (re-hashed by the route). */
export function sampleUrl(runId: string, sha256: string): string {
  return `/api/training/runs/${runId}/samples/${sha256}`;
}
