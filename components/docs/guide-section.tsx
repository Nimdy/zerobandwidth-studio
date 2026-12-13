"use client";

import Link from "next/link";
import { Badge, Heading, Panel, PanelTitle, SectionLabel, WELL, panelSurface } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icon";
import { ARTIST_STAGES, type ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { SHORTCUTS } from "@/lib/projects/workspace-shortcuts";
import type { GuideEntry, GuideKey, GuideSection } from "@/lib/docs/studio-guide";
import { cn } from "@/lib/utils";

/* A section or entry lands below the sticky app header when its anchor is followed. */
export const GUIDE_ANCHOR_OFFSET = "scroll-mt-[calc(var(--header-h)_+_1.5rem)]";
const KEY_CAP = "min-w-7 shrink-0 rounded border border-line px-1.5 text-center font-mono text-2xs text-fg";

/** A stage's place on the reel, 1 to 7. */
function stageNumber(stage: ArtistStage): number {
  return ARTIST_STAGES.findIndex((label) => label.toLowerCase() === stage) + 1;
}
const twoDigits = (value: number) => String(value).padStart(2, "0");

/**
 * THE REEL, AS THE GUIDE DRAWS IT: the seven stages in the workspace's own order and names, then export, each frame a
 * link to that stage's entry below. It is the project's reel in miniature, so a reader meets the order before the words.
 */
export function GuideStageReel() {
  return (
    <ol aria-label="The stages, in order" className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
      {ARTIST_STAGES.map((label, index) => (
        <li key={label} className="min-w-0">
          <a href={`#stage-${label.toLowerCase()}`} className={cn(panelSurface(2), "focusable group relative flex h-full min-w-0 flex-col gap-1 overflow-hidden px-3 py-2.5 transition-colors hover:border-accent/50 motion-reduce:transition-none")}>
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-linear-to-r from-accent via-brand-violet to-brand-magenta opacity-40 transition-opacity group-hover:opacity-100 motion-reduce:transition-none" />
            <span className="font-mono text-meta font-semibold text-accent">{twoDigits(index + 1)}</span>
            <span className="truncate text-sm font-semibold text-fg">{label}</span>
          </a>
        </li>
      ))}
      <li className="min-w-0">
        <a href="#export" className={cn(panelSurface(2, "dashed"), "focusable flex h-full min-w-0 flex-col gap-1 px-3 py-2.5 transition-colors hover:border-accent/50 motion-reduce:transition-none")}>
          <span aria-hidden className="font-mono text-meta font-semibold text-brand-magenta">→</span>
          <span className="truncate text-sm font-semibold text-fg">Export</span>
        </a>
      </li>
    </ol>
  );
}

/** Keys the entry claims, each printed beside the table's own words for it. */
function KeyRows({ keys }: { keys: readonly GuideKey[] }) {
  return (
    <ul className="space-y-1">
      {keys.map((key) => {
        const row = SHORTCUTS.find((entry) => entry.action === key.action);
        return (
          <li key={key.action} data-guide-key={key.action} className="flex min-w-0 items-baseline gap-2 text-sm">
            <kbd className={KEY_CAP}>{key.keys}</kbd>
            <span className="min-w-0 text-muted">{row?.label ?? key.action}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** One labelled fact of a stage: what the Director does, what you accept, how a Film differs. */
function Aside({ label, tone, children }: { label: string; tone: "accent" | "good" | "violet"; children: string }) {
  return (
    <div className={cn("min-w-0 border-l-2 pl-3", tone === "accent" ? "border-accent/60" : tone === "good" ? "border-good/60" : "border-brand-violet/60")}>
      <SectionLabel>{label}</SectionLabel>
      <p className="mt-0.5 text-sm leading-relaxed text-fg/85">{children}</p>
    </div>
  );
}

/** One entry of the guide: its words, steps, the UI's own button labels, keys and links. */
export function GuideEntryCard({ entry }: { entry: GuideEntry }) {
  const number = entry.stage ? stageNumber(entry.stage) : null;
  return (
    <Panel as="article" id={entry.id} aria-labelledby={`${entry.id}-title`} data-guide-entry={entry.id} className={cn(GUIDE_ANCHOR_OFFSET, "min-w-0 space-y-3.5 p-4 sm:p-5")}>
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        {number !== null && <span className="font-mono text-sm font-semibold text-accent">{twoDigits(number)}</span>}
        <PanelTitle as="h3" id={`${entry.id}-title`} className="text-base">{entry.title}</PanelTitle>
        {number !== null && <span className="text-meta text-muted">Stage {number} of {ARTIST_STAGES.length}</span>}
        {entry.spark && <Badge tone="warm">DGX Spark only</Badge>}
      </header>
      <div className="max-w-[72ch] space-y-2">
        {entry.body.map((paragraph) => <p key={paragraph} className="text-sm leading-relaxed text-muted">{paragraph}</p>)}
      </div>
      {entry.steps && (
        <ol className="max-w-[72ch] space-y-1.5">
          {entry.steps.map((step, index) => (
            <li key={step} className="flex min-w-0 gap-3 text-sm leading-relaxed">
              <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full font-mono text-2xs font-semibold text-accent ring-1 ring-inset ring-accent/40">{index + 1}</span>
              <span className="min-w-0 text-fg/85">{step}</span>
            </li>
          ))}
        </ol>
      )}
      {(entry.director || entry.approve || entry.film) && (
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          {entry.director && <Aside label="The Director" tone="accent">{entry.director}</Aside>}
          {entry.approve && <Aside label="Before you move on" tone="good">{entry.approve}</Aside>}
          {entry.film && <Aside label="In a Film project" tone="violet">{entry.film}</Aside>}
        </div>
      )}
      {entry.buttons && (
        <div className="min-w-0 space-y-1.5">
          <SectionLabel>On screen</SectionLabel>
          <ul aria-label={`${entry.title}: the buttons, as they read`} className="flex min-w-0 flex-wrap gap-1.5">
            {entry.buttons.map((label) => <li key={label} className={cn(WELL, "px-2 py-0.5 text-xs font-medium text-fg")}>{label}</li>)}
          </ul>
        </div>
      )}
      {entry.keys && (
        <div className="min-w-0 space-y-1.5">
          <SectionLabel>Keys</SectionLabel>
          <KeyRows keys={entry.keys} />
        </div>
      )}
      {entry.keyGroups && (
        <div className="grid min-w-0 gap-x-8 gap-y-4 sm:grid-cols-2">
          {entry.keyGroups.map((group) => (
            <div key={group} className="min-w-0 space-y-1.5">
              <SectionLabel as="h4" className="text-accent">{group}</SectionLabel>
              <KeyRows keys={SHORTCUTS.filter((row) => row.group === group).map((row) => ({ action: row.action, keys: row.keys }))} />
            </div>
          ))}
        </div>
      )}
      {entry.links && (
        <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
          {entry.links.map((link) => (
            <Link key={link.href} href={link.href} className="focusable text-sm font-medium text-accent hover:underline">{link.label} <span aria-hidden>→</span></Link>
          ))}
        </p>
      )}
    </Panel>
  );
}

/**
 * One section: its icon, number, title and intro, the reel where it is the project flow, then its entries. `number` is
 * its place in the whole guide, so a search keeps it; the reel shows only on the whole section, because a filtered one
 * would hold frames whose entries are hidden.
 */
export function GuideSectionView({ section, number, whole }: { section: GuideSection; number: number; whole: boolean }) {
  return (
    <section id={section.id} aria-labelledby={`${section.id}-heading`} data-guide-section={section.id} className={cn(GUIDE_ANCHOR_OFFSET, "min-w-0 space-y-4")}>
      <header className="flex min-w-0 items-start gap-3.5">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-accent/25 via-brand-violet/20 to-brand-magenta/20 text-accent ring-1 ring-inset ring-accent/30">
          <Icon name={section.icon} size={18} />
        </span>
        <div className="min-w-0 max-w-[90ch]">
          <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-accent"><span className="font-mono">{twoDigits(number)}</span></p>
          <Heading as="h2" id={`${section.id}-heading`}>{section.title}</Heading>
          <p className="mt-1 text-sm leading-relaxed text-muted">{section.intro}</p>
          {section.links && (
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {section.links.map((link) => (
                <Link key={link.href} href={link.href} className="focusable text-sm font-medium text-accent hover:underline">{link.label} <span aria-hidden>→</span></Link>
              ))}
            </p>
          )}
        </div>
      </header>
      {section.id === "project-flow" && whole && <GuideStageReel />}
      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        {section.entries.map((entry) => <GuideEntryCard key={entry.id} entry={entry} />)}
      </div>
    </section>
  );
}
