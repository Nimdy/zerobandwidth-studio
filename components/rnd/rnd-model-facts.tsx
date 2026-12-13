"use client";

import { useState } from "react";
import { buildModelFacts, type ModelFactCounts } from "@/lib/rnd/model-facts";

/**
 * THE MODEL, AS INSTALLED — and what each number has been observed to cause.
 *
 * A model card says what a model is. This says what THIS RIG RUNS, read from
 * the pinned templates and the weights on disk, with the measured consequence
 * beside each fact.
 *
 * The consequence column is the whole design. "cfg 1" is trivia; "cfg 1, so the
 * negative branch cancels and a negative prompt changed the render by 0.0
 * pixels" is something a producer can act on and a model team would want to
 * know. Half the time this project has lost came from knowing the first number
 * and not the second.
 */
export function RndModelFacts({ counts }: { counts: ModelFactCounts }) {
  const [open, setOpen] = useState(true);
  const groups = buildModelFacts(counts);
  return (
    <section className="rounded-lg border border-line bg-panel/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-panel-2/40"
      >
        <span>
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            The model, as installed
          </span>
          <span className="ml-2 text-meta text-muted">
            read from the pinned templates and the weights on disk — with what each number causes
          </span>
        </span>
        <span className="shrink-0 text-meta text-muted">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="grid gap-px border-t border-line bg-line sm:grid-cols-2 xl:grid-cols-3">
          {groups.map((group) => (
            <div key={group.title} className="bg-panel/80 p-3">
              <h3 className="text-meta font-semibold uppercase tracking-wider text-accent">
                {group.title}
              </h3>
              {group.note && (
                <p className="mt-0.5 text-2xs leading-relaxed text-muted">{group.note}</p>
              )}
              <dl className="mt-2 space-y-2">
                {group.facts.map((fact) => (
                  <div key={fact.label}>
                    <dt className="text-2xs uppercase tracking-wider text-muted">{fact.label}</dt>
                    <dd className="font-mono text-meta leading-snug text-fg">{fact.value}</dd>
                    {fact.consequence && (
                      <dd className="mt-0.5 text-meta leading-relaxed text-warm">
                        {fact.consequence}
                        {fact.finding && (
                          <span className="ml-1 text-muted">
                            (see the register)
                          </span>
                        )}
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
