"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/overlay";
import { buttonClass } from "@/components/ui/primitives";

/**
 * THE STAGE'S ⓘ (owner, 2026-12-11: "add the bottom text into a info dialog box with a I or ? for people to click for
 * the details"). On the workbench's stage the take, its tools, its transport and its actions fill the column and it
 * never scrolls; everything a take or a job SAYS about itself (its windows, package, bound words, files and hashes,
 * lineage, the reproduction check, when it was admitted, what the buttons do) is here, one press away, and none of it
 * is dropped. The dialog is the one Modal: Escape and the backdrop close it, Tab stays in it, and the focus goes back to
 * this button.
 */
export function LabDetails({ id, title, children, className }: { id: string; title: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Details"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-lab-details-open={id}
        title={`${title}: the details (files, hashes, words and lineage)`}
        onClick={() => setOpen(true)}
        className={cn("focusable inline-flex h-6 items-center gap-1 rounded-md border border-line px-1.5 text-2xs text-muted hover:border-accent/60 hover:text-accent", open && "border-accent/60 text-accent", className)}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="1.5" strokeLinecap="round"><path d="M8 7v4.5M8 4.6v.1M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z" /></svg>
        <span>Details</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} labelledBy={`${id}-details-title`} className="max-w-2xl!">
        <div data-lab-details={id} className="max-h-[80vh] space-y-3 overflow-y-auto p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id={`${id}-details-title`} className="text-sm font-semibold text-fg">{title}</h2>
            <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost", "xs")}>Close (Esc)</button>
          </div>
          {children}
        </div>
      </Modal>
    </>
  );
}
