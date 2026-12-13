"use client";

import { pieceKind, type PieceDraft } from "@/lib/studio/kernel/piece";
import { ACCENT_WASH } from "@/components/ui/primitives";
import { styleCatalogEntry } from "@/lib/projects/style-catalog";

/**
 * THE SETUP SHEET — one live list of every decision, on BOTH tabs.
 *
 * A producer created a piece having answered nothing but its name, because the
 * only thing that refused was the name and everything else had a default that
 * looked exactly like a choice. This is the surface that makes the difference
 * visible: `decided` when somebody chose it, `default` when the form is simply
 * showing what it would use, and `next` on the one that is blocking.
 *
 * It reads the SAME state both tabs write, so switching between them cannot
 * show two different answers -- the whole reason there is one `PieceDraft` and
 * one create path (AGENTS.md 6a, rule 8a).
 *
 * The idiom is the workspace's own "BEFORE IT RENDERS" rail: a count, a row per
 * decision, a pill, and one line saying what it means. A producer who has seen
 * that rail already knows how to read this.
 */
export function SetupChecklist({
  draft,
  settled,
  outstanding,
  onJump,
}: {
  draft: PieceDraft;
  settled: ReadonlySet<string>;
  outstanding: readonly { field: string; label: string }[];
  /** Sends the producer to the control, so a row is a way in rather than a scold. */
  onJump?: (field: string) => void;
}) {
  const look = styleCatalogEntry(draft.styleCatalogId);
  const blocking = outstanding[0]?.field ?? null;

  const rows = [
    {
      field: "name",
      title: "Name",
      value: draft.name.trim() || "not decided",
      decided: Boolean(draft.name.trim()),
      note: "Becomes the address and the prefix on every file it renders.",
    },
    {
      field: "kindId",
      title: "Kind",
      value: pieceKind(draft.kindId).label,
      decided: settled.has("kindId"),
      note: "Film plans by scene and shot. A visual piece has no story spine.",
    },
    {
      field: "castPolicy",
      title: "Who is in it",
      value: draft.castPolicy === "none" ? "nobody appears"
        : draft.castPolicy === "ensemble" ? "two together" : "one person",
      decided: settled.has("castPolicy"),
      note: "The one answer that refuses something later: a piece with nobody in it will not let a character be cast.",
    },
    {
      field: "styleCatalogId",
      title: "The look",
      value: look ? look.name : settled.has("styleCatalogId") ? "decide in the board" : "not decided",
      decided: settled.has("styleCatalogId"),
      note: "Locked at creation and seeded into the first board. It grades every keyframe.",
    },
    {
      field: "targetSeconds",
      title: "Runtime",
      value: `${Math.floor(draft.targetSeconds / 60)}:${String(draft.targetSeconds % 60).padStart(2, "0")}`,
      decided: true,
      note: "A planning target, not a commitment. Change it whenever.",
      optional: true,
    },
    {
      field: "aspect",
      title: "Frame",
      value: "16:9",
      decided: true,
      note: "The one canvas this product renders. Other frames are a future feature.",
      optional: true,
    },
  ];

  const done = rows.filter((row) => !row.optional && row.decided).length;
  const total = rows.filter((row) => !row.optional).length;

  return (
    <section className="rounded-xl border border-line bg-panel-2/50">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h3 className="text-meta font-semibold uppercase tracking-[0.14em] text-muted">
          Before it can be created
        </h3>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-meta tabular-nums ${
            done === total ? ACCENT_WASH : "bg-panel text-muted"
          }`}
        >
          {done} of {total}
        </span>
      </header>

      <ul>
        {rows.map((row) => {
          const isNext = row.field === blocking;
          return (
            <li key={row.field}>
              <button
                type="button"
                onClick={() => onJump?.(row.field)}
                disabled={!onJump}
                className={`focusable flex w-full items-start gap-3 border-b border-line/60 px-4 py-2.5 text-left transition-colors last:border-b-0 ${
                  onJump ? "hover:bg-panel/60" : "cursor-default"
                } ${isNext ? "bg-accent/5" : ""}`}
              >
                <span className="mt-0.5 w-28 shrink-0 text-xs font-medium text-fg">{row.title}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={`truncate text-xs ${row.decided ? "text-fg" : "text-muted"}`}>
                      {row.value}
                    </span>
                    <Pill decided={row.decided} optional={row.optional} next={isNext} />
                  </span>
                  <span className="mt-0.5 block text-meta leading-snug text-muted">{row.note}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Pill({ decided, optional, next }: { decided: boolean; optional?: boolean; next: boolean }) {
  if (next) {
    return (
      <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide text-accent">
        next
      </span>
    );
  }
  if (optional) {
    return (
      <span className="rounded-full border border-line px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide text-muted">
        set
      </span>
    );
  }
  if (decided) {
    return (
      <span className="rounded-full bg-good/15 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide text-good">
        decided
      </span>
    );
  }
  /*
   * "SHOWING A DEFAULT" IS THE WHOLE POINT OF THIS COMPONENT. The value beside
   * it is real and is what would be used; it is simply not an answer anybody
   * gave, and a producer cannot tell those apart from the value alone.
   */
  return (
    <span className="rounded-full border border-warm/40 bg-warm/10 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide text-warm">
      showing a default
    </span>
  );
}
