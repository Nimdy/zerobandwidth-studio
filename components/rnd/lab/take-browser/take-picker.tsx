"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/overlay";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakeBrowser } from "@/components/rnd/lab/take-browser/take-browser";

/**
 * ONE PICKER FOR EVERY PLACE THAT CHOOSES A TAKE: Compare's four slots,
 * Ladders' bases, the picture well's "Browse all stills…" and the tools'
 * "A Lab take…". It is the take browser in a dialog (about 1400×760): the same
 * search language, a row of facet chips, the grid of every take (not the newest
 * 120: any take the Lab ever made can be chosen), a preview of the focused take
 * and a footer that says what Enter will choose. A lock (Ladders' "finished
 * takes on this package", the well's "finished stills") is ANDed on the server
 * and drawn as chips that cannot be removed, so nothing typed can loosen it.
 * An ineligible take is dimmed and says why. The last search used in this
 * picker is remembered in this browser (a convenience; storage may be blocked);
 * the first time, a caller's `defaultQuery` (Compare: finished takes, with the
 * "finished only" chip to let queued and running ones in). A day rail beside
 * the grid moves through time, as on the Runs tab.
 */

export interface LabTakePickerProps {
  readonly open: boolean;
  readonly title: string;
  readonly lock?: string;
  readonly lockLabel?: string;
  readonly initialQuery?: string;
  /** The search a picker opens on the first time (nothing remembered for its id yet). */
  readonly defaultQuery?: string;
  readonly pickerId: string;
  /** How many takes one pick may hold: 1 to 4 for the slots and bases, up to 100 for the Train tab's set and before-reel choosers. */
  readonly max?: number;
  readonly picked?: readonly string[];
  readonly quickChips?: readonly { readonly label: string; readonly q: string }[];
  readonly eligible?: (row: LabTakeRow) => string | null;
  readonly onPick: (rows: readonly LabTakeRow[]) => void;
  readonly onClose: () => void;
}

const queryKey = (pickerId: string) => `zb.rnd.lab.picker.${pickerId}.q`;

/** The last search used in this picker, "" when it was cleared, or `fallback` when none was ever used (or storage is blocked). */
function lastQuery(pickerId: string, fallback = ""): string {
  try {
    return globalThis.localStorage?.getItem(queryKey(pickerId)) ?? fallback;
  } catch {
    return fallback;
  }
}

function rememberQuery(pickerId: string, query: string): void {
  try {
    globalThis.localStorage?.setItem(queryKey(pickerId), query);
  } catch {
    /* a convenience only */
  }
}

export function LabTakePicker({ open, title, lock, lockLabel, initialQuery, defaultQuery, pickerId, max = 1, picked = [], quickChips, eligible, onPick, onClose }: LabTakePickerProps) {
  /* Read when the dialog opens (never during the server's render: the dialog is closed then). */
  const [start] = useState(() => (open ? initialQuery ?? lastQuery(pickerId, defaultQuery) : ""));
  const titleId = `take-picker-${pickerId}-title`;
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="max-w-[min(1400px,96vw)]! p-0">
      <div data-take-picker={pickerId} className="flex h-[min(760px,88vh)] flex-col gap-2 p-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id={titleId} className="text-sm font-semibold text-fg">{title}</h2>
          {lockLabel && <span className="text-2xs text-muted">only {lockLabel}</span>}
        </div>
        {open && (
          <div className="min-h-0 flex-1">
            <LabTakeBrowser
              variant="picker"
              query={initialQuery ?? (start || lastQuery(pickerId, defaultQuery))}
              onQueryChange={(query) => rememberQuery(pickerId, query)}
              lock={lock ?? null}
              lockLabel={lockLabel ?? null}
              max={max}
              picked={picked}
              quickChips={quickChips}
              eligible={eligible}
              onChoose={(rows) => { onPick(rows); onClose(); }}
              onCancel={onClose}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}
