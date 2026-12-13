"use client";

import { Modal } from "@/components/ui/overlay";
import { SectionLabel, buttonClass } from "@/components/ui/primitives";
import { LAB_TAKE_KEY_SHEET } from "@/lib/lab/lab-take-keys";
import { LAB_TAKE_KEY_HELP, LAB_TAKE_QUALIFIERS } from "@/lib/lab/lab-take-query";
import { LAB_TAKE_EXAMPLES, LAB_TAKE_SEARCH_TIPS } from "@/components/rnd/lab/take-browser/take-search";

/**
 * `?`: every key the browser answers to, and every filter the search box
 * takes, with its one line of help. No key renders anything: Reproduce, New
 * seed and the tool hand-offs are buttons only. The search has changed one
 * thing from the old Runs box: several words now each have to appear (in the
 * prompt, the note, the tags or the Run id), where one phrase had to appear
 * whole; quote words to search them as one phrase.
 *
 * It opens on "Searches to start from" (2026-11-15): the toolbar's example chips again, each with the exact text
 * it types and what it finds, so the reference reads from the common case to the whole language.
 */

export function LabTakeKeySheet({ open, onClose, picker = false }: { open: boolean; onClose: () => void; picker?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} labelledBy="take-key-sheet-title" className="max-w-3xl!">
      <div className="max-h-[80vh] space-y-3 overflow-y-auto p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="take-key-sheet-title" className="text-sm font-semibold text-fg">Keys and filters</h2>
          <button type="button" onClick={onClose} className={buttonClass("ghost", "xs")}>Close (Esc)</button>
        </div>
        <section data-take-key-sheet-examples className="space-y-1">
          <SectionLabel as="h3">Searches to start from</SectionLabel>
          <dl className="grid gap-x-4 gap-y-0.5 text-meta md:grid-cols-2">
            {LAB_TAKE_EXAMPLES.map((example) => (
              <div key={example.id} className="flex gap-2">
                <dt className="w-28 shrink-0 font-mono text-accent">{example.q}</dt>
                <dd className="text-fg/85"><span className="font-semibold">{example.label}</span>: {example.detail}</dd>
              </div>
            ))}
          </dl>
          <p className="pt-1 text-2xs text-muted">{LAB_TAKE_SEARCH_TIPS} Combine any of them: every term has to match.</p>
        </section>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="space-y-1">
            <SectionLabel as="h3">Keys</SectionLabel>
            <dl className="space-y-0.5 text-meta">
              {LAB_TAKE_KEY_SHEET.filter((entry) => !picker || entry.picker).map((entry) => (
                <div key={entry.keys} className="flex gap-2">
                  <dt className="w-24 shrink-0 font-mono text-accent">{entry.keys}</dt>
                  <dd className="text-fg/85">{entry.does}</dd>
                </div>
              ))}
            </dl>
            <p className="pt-1 text-2xs text-muted">No key renders: Reproduce, New seed, Use as input, Animate, Upscale, Video → Video and a ladder are buttons only.</p>
          </section>
          <section className="space-y-1">
            <SectionLabel as="h3">Filters</SectionLabel>
            <dl className="space-y-0.5 text-meta">
              {LAB_TAKE_QUALIFIERS.map((key) => (
                <div key={key} className="flex gap-2">
                  <dt className="w-16 shrink-0 font-mono text-accent">{key}:</dt>
                  <dd className="text-fg/85">{LAB_TAKE_KEY_HELP[key]}</dd>
                </div>
              ))}
            </dl>
            <p className="pt-1 text-2xs text-muted">
              Terms are ANDed; a comma is OR inside one key; a leading minus negates; &quot;quoted words&quot; are one phrase. Words search the prompt, the note, the tags and the Run id. Several words now each have to appear somewhere, where the old box needed them as one phrase: quote them for that.
            </p>
          </section>
        </div>
      </div>
    </Modal>
  );
}
