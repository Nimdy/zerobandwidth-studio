"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Portal } from "./portal";

const modalStack: { token: object; returnFocus: HTMLElement | null }[] = [];
let unlockedOverflow = "";

/**
 * The ONE modal primitive. Portal + backdrop, body scroll-lock, Escape, outside-click,
 * a focus trap, and a fade+scale enter/exit — everything the 15 ad-hoc `fixed inset-0`
 * overlays each reimplemented (most missing Esc/outside-click/trap). `open` drives both
 * mount and animation; `onClose` fires on Esc / backdrop / a ✕ the caller renders.
 */
export function Modal({
  open,
  onClose,
  children,
  className,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  const [render, setRender] = useState(open);
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const openRef = useRef(open);
  openRef.current = open;
  const token = useRef({});

  // Mount immediately on open; keep mounted through the ~180ms exit animation on close.
  useEffect(() => {
    if (open) {
      setRender(true);
      const r = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(r);
    }
    setVisible(false);
    const t = setTimeout(() => setRender(false), 180);
    return () => clearTimeout(t);
  }, [open]);

  // Scroll-lock + Escape + Tab focus-trap, only while mounted.
  useEffect(() => {
    if (!render) return;
    // React clears the host ref before passive unmount cleanup. Retain the
    // installed panel so nested return targets can still be recognized then.
    const panel = panelRef.current;
    if (modalStack.length === 0) unlockedOverflow = document.body.style.overflow;
    const entry = { token: token.current, returnFocus: document.activeElement as HTMLElement | null };
    modalStack.push(entry);
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (modalStack.at(-1) !== entry || !openRef.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      }
      else if (e.key === "Tab") trapFocus(e, panelRef.current);
    };
    window.addEventListener("keydown", onKey);
    panelRef.current
      ?.querySelector<HTMLElement>(
        '[data-autofocus],input,button:not([disabled]),textarea,select,[tabindex]:not([tabindex="-1"])',
      )
      ?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      const index = modalStack.indexOf(entry);
      const wasTop = index === modalStack.length - 1;
      if (index !== -1) modalStack.splice(index, 1);
      // A parent may unmount while its confirmation remains. Transfer the
      // return target instead of leaving it attached to the removed dialog.
      for (const remaining of modalStack) {
        if (remaining.returnFocus && panel?.contains(remaining.returnFocus)) {
          remaining.returnFocus = entry.returnFocus;
        }
      }
      if (modalStack.length === 0) document.body.style.overflow = unlockedOverflow;
      if (wasTop && entry.returnFocus?.isConnected) entry.returnFocus.focus();
    };
  }, [render]);

  if (!render) return null;
  return (
    <Portal>
      <div
        className={`fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10 transition-opacity duration-150 ${
          visible ? "opacity-100" : "opacity-0"
        }`}
        onClick={() => {
          if (open && modalStack.at(-1)?.token === token.current) closeRef.current();
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        <div
          ref={panelRef}
          onClick={(e) => e.stopPropagation()}
          className={`w-full max-w-lg rounded-xl border border-line bg-panel shadow-2xl transition-all duration-150 ${
            visible ? "translate-y-0 scale-100 opacity-100" : "-translate-y-1 scale-[0.98] opacity-0"
          } ${className ?? ""}`}
        >
          {children}
        </div>
      </div>
    </Portal>
  );
}

function trapFocus(e: KeyboardEvent, container: HTMLElement | null): void {
  if (!container) return;
  const f = Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0];
  const last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
