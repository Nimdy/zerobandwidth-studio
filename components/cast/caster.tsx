"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Portal } from "@/components/ui/portal";
import { OVERLAY, Spinner, TextInput } from "@/components/ui/primitives";
import type { CastPolicy } from "@/lib/projects/cast-policy";
import { viewUrl } from "@/lib/api-client";
import type { ComfyRef } from "@/lib/projects/types";
import { useCastLibraries } from "./use-cast-libraries";
import { cn } from "@/lib/utils";

/*
 * CHARACTERS ONLY, and there is no tab strip any more.
 *
 * The items tab went first: it wrote `shot.designAssetIds`, which refused the
 * Shot on both keyframe lanes with a blocker no Recipe pin could clear — one
 * click made a Shot permanently unrenderable.
 *
 * The location tab went with #57, which replaced id-based place attachment with
 * prompt WORDS. With one tab left the strip stopped being a choice, so it is
 * gone too and this palette casts characters.
 *
 * Cast is deliberately NOT words. A character is a hash-bound Source Artifact
 * that a render conditions on; a place is a description. Only the second one
 * collapses into prose.
 */
export type CasterTab = "characters";

type Entry = { id: string; name: string; image: ComfyRef | null; sub?: string };

/**
 * ONE unified, searchable cast palette — replaces the four bespoke scene pickers +
 * the item popover. Tabs Characters (multi) / Location (single) / Items (multi) over
 * a single shared library load, with type-to-filter, thumbnails, keyboard Esc, and a
 * checkmark toggle. Selection changes fire back immediately (the parent patches the
 * shot); the palette stays open so you can cast several in a row.
 */
export function Caster({
  initialTab = "characters",
  selectedCharacterIds,
  castPolicy,
  onToggleCharacter,
  onClose,
  anchorLabel,
}: {
  initialTab?: CasterTab;
  selectedCharacterIds: string[];
  /**
   * How many people this piece allows per shot. The footer used to promise
   * "multiple allowed" unconditionally, on a product whose maximum is one:
   * `CastPolicy` is `"none" | "single"` and the store throws on a second.
   */
  castPolicy: CastPolicy;
  onToggleCharacter: (id: string) => void;
  onClose: () => void;
  anchorLabel?: string;
}) {
  const libs = useCastLibraries();
  const [q, setQ] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const entries: Entry[] = useMemo(() => {
    const list: Entry[] = libs.characters.map((c) => ({
      id: c.id,
      name: c.name,
      image: c.image,
    }));
    const needle = q.trim().toLowerCase();
    return needle ? list.filter((e) => e.name.toLowerCase().includes(needle) || e.sub?.toLowerCase().includes(needle)) : list;
  }, [q, libs]);

  const isSelected = (id: string) => selectedCharacterIds.includes(id);

  const toggle = (id: string) => onToggleCharacter(id);

  return (
    <Portal>
      <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10" onClick={onClose}>
        <div className="w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
          <div className={cn(OVERLAY, "overflow-hidden")}>
            {/* header */}
            <div className="border-b border-line px-3 pt-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-sm font-semibold tracking-wide">Cast{anchorLabel ? ` · ${anchorLabel}` : ""}</span>
                <button className="ml-auto text-muted hover:text-fg" onClick={onClose} aria-label="Close">✕</button>
              </div>
            </div>

            <div className="p-3">
              <TextInput
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search characters…"
                className="mb-3 h-8 text-xs"
              />
              {libs.loading ? (
                <div className="grid place-items-center py-10 text-muted"><Spinner /></div>
              ) : entries.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted">
                  {q ? "No matches." : "No characters yet. Create them in Canvas Studio."}
                </div>
              ) : (
                <div className="grid max-h-[46vh] grid-cols-3 gap-2 overflow-y-auto">
                  {entries.map((e) => {
                    const sel = isSelected(e.id);
                    return (
                      <button
                        key={e.id}
                        onClick={() => toggle(e.id)}
                        className={`group relative overflow-hidden rounded-lg border text-left ${
                          sel ? "border-accent ring-1 ring-accent" : "border-line hover:border-accent/50"
                        }`}
                      >
                        {e.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={viewUrl(e.image)} alt={e.name} className="aspect-square w-full object-cover" />
                        ) : (
                          <div className="grid aspect-square place-items-center bg-panel-2 text-lg text-muted">
                            🧑
                          </div>
                        )}
                        {sel && (
                          <div className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-accent text-meta text-white">✓</div>
                        )}
                        <div className="truncate px-1.5 py-1 text-2xs">
                          <span className="text-fg">{e.name}</span>
                          {e.sub && <span className="text-muted"> · {e.sub}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="mt-2 text-center text-2xs text-muted">
                {castPolicy === "single"
                  ? "click to cast · one person per shot · Esc to close"
                  : castPolicy === "ensemble"
                    ? "click to add / remove · up to two per shot · Esc to close"
                    : "click to add / remove · Esc to close"}
              </p>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
