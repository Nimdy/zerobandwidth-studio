"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Button, PanelTitle, overlaySurface } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { cn } from "@/lib/utils";

type Anchor = { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
/**
 * Where the panel floats: under its button when there is room (or more room than above), else over it, never past the
 * window, scrolling inside itself. Fixed to the window and drawn at the body (a Portal), because the timeline clips what
 * overflows it and its panels' blur would trap a fixed child.
 */
export function editPopoverPlacement(anchor: Anchor | null, align: "left" | "right", view: { readonly width: number; readonly height: number }): CSSProperties {
  if (!anchor) return { left: "50%", top: "12vh", transform: "translateX(-50%)", maxHeight: "76vh" };
  const below = view.height - anchor.bottom - 16, above = anchor.top - 16, down = below >= 480 || below >= above;
  return { ...(align === "right" ? { right: Math.max(8, view.width - anchor.right) } : { left: Math.max(8, Math.min(anchor.left, view.width - 320)) }),
    ...(down ? { top: anchor.bottom + 8 } : { bottom: view.height - anchor.top + 8 }), maxHeight: Math.max(220, down ? below : above) };
}

/**
 * ONE POPOVER FOR THE TIMELINE'S P6 PRESSES (Titles, Mixer, Cut to the beat): a labelled button that opens a non-modal panel
 * by it, as P5's "Review update" does. Opening shows; only a labelled press inside it changes the cut. Escape closes it.
 */
export function EditPopover({ id, label, heading, note, width = "w-[min(30rem,80vw)]", align = "left", children, disabled = false }: {
  id: string; label: ReactNode; heading: string; note?: ReactNode; width?: string; align?: "left" | "right"; children: (close: () => void) => ReactNode; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const view = typeof window !== "undefined" && window.innerWidth ? { width: window.innerWidth, height: window.innerHeight || 1080 } : { width: 1920, height: 1080 };
  return <div className="relative" data-edit-popover={id}>
    <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={id} disabled={disabled} selected={open}
      onClick={event => { const rect = event?.currentTarget?.getBoundingClientRect?.(); setAnchor(rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null); setOpen(value => !value); }}>{label}</Button>
    {open && <Portal><section id={id} role="dialog" aria-label={heading} data-edit-popover-panel="" style={editPopoverPlacement(anchor, align, view)}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}
      className={cn(overlaySurface(), "zb-aud-pop fixed z-50 space-y-3 overflow-y-auto p-4 text-xs", width)}>
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><PanelTitle as="h3">{heading}</PanelTitle>{note && <p className="mt-1 text-2xs text-muted">{note}</p>}</div>
        <Button size="xs" variant="ghost" aria-label={`Close ${heading}`} onClick={() => setOpen(false)}>✕</Button></div>
      {children(() => setOpen(false))}
    </section></Portal>}
  </div>;
}
