"use client";

import { useState } from "react";
import { CONTROL_INTERFERENCE, interferenceTally } from "@/lib/rnd/interference";

/**
 * THE CONTROL INTERFERENCE MATRIX.
 *
 * Controls are documented one at a time everywhere. This is what asking for one
 * COSTS you in the others — measured by running the same shot with one clause
 * added and comparing the things nobody asked about.
 *
 * It exists because that measurement produced the fact currently blocking a
 * control this product wants to ship: every camera angle that landed took the
 * framing as payment, three for three. An angle picker beside a framing picker
 * would silently override it.
 */
const INTENT_TONE = {
  landed: "text-good",
  partial: "text-warm",
  refused: "text-danger",
} as const;

export function RndInterference() {
  const [open, setOpen] = useState(true);
  const tally = interferenceTally();
  return (
    <section className="rounded-lg border border-line bg-panel/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-panel-2/40"
      >
        <span className="min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Control interference
          </span>
          <span className="ml-2 text-meta text-muted">
            ask for one thing — what else moves?{" "}
            <span className="text-good">{tally.clean} clean</span> ·{" "}
            <span className="text-warm">{tally.costly} carry a hidden cost</span> ·{" "}
            <span className="text-danger">{tally.refused} refused</span>
          </span>
        </span>
        <span className="shrink-0 text-meta text-muted">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="border-t border-line">
          <div className="hidden grid-cols-[1.4fr_.5fr_1.5fr_1.6fr] gap-3 border-b border-line bg-panel-2/40 px-3 py-1.5 text-2xs uppercase tracking-wider text-muted lg:grid">
            <span>You asked for</span>
            <span>Landed</span>
            <span>What else moved</span>
            <span>Verdict</span>
          </div>
          {CONTROL_INTERFERENCE.map((row) => (
            <div
              key={row.asked}
              className="grid gap-x-3 gap-y-1 border-b border-line/50 px-3 py-2 last:border-0 lg:grid-cols-[1.4fr_.5fr_1.5fr_1.6fr]"
            >
              <span className="text-xs text-fg">{row.asked}</span>
              <span className={`text-meta uppercase tracking-wider ${INTENT_TONE[row.intended]}`}>
                {row.intended}
              </span>
              <span className="min-w-0 text-meta leading-relaxed">
                {row.collateral.length === 0 ? (
                  <span className="text-good">nothing else moved</span>
                ) : (
                  row.collateral.map((c) => (
                    <span key={c.what} className="block text-warm">
                      <span className="text-muted">{c.what}:</span> {c.cost}
                    </span>
                  ))
                )}
              </span>
              <span className="min-w-0 text-meta leading-relaxed text-fg/85">{row.verdict}</span>
            </div>
          ))}
          <p className="px-3 py-2 text-meta leading-relaxed text-muted">
            A row with a landed intent and nothing else moving is a control that can ship as it
            is. A row with collateral is one whose cost has to be stated in the UI — or that needs
            a different mechanism entirely, because a control that silently overrides the control
            next to it is worse than not having it.
          </p>
        </div>
      )}
    </section>
  );
}
