"use client";

import { useEffect, useRef, useState } from "react";
import { Button, PanelTitle, Spinner } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import type { Shot } from "@/lib/projects/types";

/**
 * One saved image owner. Uploading is CPU preparation, never generation.
 *
 * Restored 2026-09-16. The 2026-09-08 retirement of reference-only Ingredients
 * replaced this with a read-only notice and gated it on the retired package, so
 * the live `ltx25-ingredients` sheet lane had no way to receive its one required
 * input from the UI at all. `readOnly` now carries the retirement instead of the
 * component's existence: a retired shot still shows its preserved sheet and
 * cannot change it, and a live sheet shot can upload, replace and remove one.
 */
export function IngredientsReferenceSheet({ projectId, shot, disabled, hasUnsavedSettings, readOnly, onUpdated, onBusyChange }: {
  projectId: string; shot: Shot; disabled: boolean; hasUnsavedSettings: boolean; readOnly?: boolean;
  onUpdated: (shot: Shot) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const alive = useRef(true);
  const owner = `${projectId}/${shot.id}`;
  const currentOwner = useRef(owner); currentOwner.current = owner;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /**
   * `file` uploads one, `"cast"` builds one from the shot's cast, nothing clears it.
   *
   * Building is the path the adapter card actually describes — a face close-up
   * plus a body turnaround per character, composited from the character's own
   * reviewed art on a black ground. It is offered FIRST because an uploaded sheet
   * is bound to nothing: on 2026-09-18 a render of a different character served
   * as Zero's reference sheet and every guard passed it.
   */
  async function change(file?: File | "cast") {
    if (readOnly || disabled || hasUnsavedSettings || pendingRef.current) return;
    pendingRef.current = true; setPending(true); setError(null); onBusyChange(true);
    try {
      const url = `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shot.id)}/ingredients-reference-sheet`;
      const form = new FormData();
      if (file instanceof File) form.append("file", file);
      /* One request per case, each with its own literal verb, headers and body:
       * `scan-ui-api-calls` checks every write's body against what its route
       * accepts (lib/server/browser-origin.ts), and a body, verb and headers each
       * chosen by its own ternary could not be paired statically. */
      const response = file instanceof File
        ? await fetch(url, { method: "POST", body: form })
        : file === "cast"
          ? await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "cast" }) })
          : await fetch(url, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the reference sheet.");
      if (alive.current && currentOwner.current === owner) onUpdated(result.shot);
    } catch (cause) {
      if (alive.current && currentOwner.current === owner) setError(cause instanceof Error ? cause.message : "Could not save the reference sheet.");
    } finally {
      pendingRef.current = false;
      if (alive.current && currentOwner.current === owner) { setPending(false); onBusyChange(false); }
    }
  }
  const sheet = shot.ingredientsReferenceSheet;
  const frozen = readOnly === true;
  return <section aria-label="Ingredients reference sheet" className="space-y-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
    <PanelTitle as="h3">{frozen ? "Saved reference sheet" : "Reference sheet"}</PanelTitle>
    <p className="text-xs text-muted">{frozen
      ? "Preserved input for this retired experiment. Review the exact input used by a completed take in its Run receipt."
      : "A composite image of the subjects, objects and place. NOT YET READ BY THE RENDER: on ltx25-ingredients the clip recomposites its own sheet from the cast and this saved one is never submitted, though its panel labels do reach the prompt. Audited 2026-09-19; see LTX_2_5_REFERENCE §5b."}</p>
    {sheet ? <a href={viewUrl(sheet.ref)} target="_blank" rel="noreferrer" className="focusable block max-w-xl"><img src={viewUrl(sheet.ref)} alt="Reference sheet" className="max-h-64 rounded border border-line object-contain" /><span className="mt-1 block text-xs text-muted">Saved input sheet · {sheet.width}×{sheet.height} · {sheet.origin === "cast" ? "built from this shot's cast" : sheet.origin === "upload" ? "your own upload — not tied to the cast" : "saved before sheets recorded their origin"} · open full size</span></a>
      : <p className={frozen ? "text-xs text-muted" : "text-xs text-muted"}>{frozen ? "No reference sheet is saved on this shot." : "No reference sheet is saved on this shot. The clip will still render — nothing requires one."}</p>}
    {!frozen && <div className="space-y-1">
      <Button size="sm" disabled={disabled || hasUnsavedSettings || pending} onClick={() => void change("cast")}>
        {sheet ? "Rebuild sheet from cast" : "Build sheet from cast"}
      </Button>
      <p className="text-xs text-muted">Composites this shot&rsquo;s cast from their own reviewed art — a face close-up and a full body for each, on black. A built sheet is tied to the cast, so re-casting the shot asks you to build it again.</p>
    </div>}
    {!frozen && <label className="block text-xs font-medium">{sheet ? "Replace with your own sheet" : "Or upload your own sheet"}
      <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload reference sheet" className="focusable mt-2 block w-full text-xs" disabled={disabled || hasUnsavedSettings || pending}
        onChange={async event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) await change(file); }} />
    </label>}
    {pending && <p className="flex items-center gap-2 text-xs text-muted"><Spinner /> Preparing the saved sheet…</p>}
    {!frozen && hasUnsavedSettings && <p className="text-xs text-warm">Save motion settings before uploading or replacing the sheet so its size matches the saved render settings.</p>}
    {!frozen && sheet && <Button size="sm" variant="ghost" disabled={disabled || hasUnsavedSettings || pending} onClick={() => void change()}>Remove reference sheet</Button>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
  </section>;
}
