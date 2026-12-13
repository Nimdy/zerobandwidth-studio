"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { OVERLAY } from "@/components/ui/primitives";

/**
 * Tiny global toast system — the missing home for async failures that used to
 * vanish (try/finally with no catch). Fire from anywhere with toast(...);
 * <ToastHost /> renders once in the root layout, above the radio bar.
 */

export type ToastTone = "info" | "success" | "warn" | "error";
interface ToastMsg {
  id: number;
  tone: ToastTone;
  text: string;
}

type Listener = (t: ToastMsg) => void;
let listener: Listener | null = null;
let nextId = 1;

export function toast(text: string, tone: ToastTone = "error"): void {
  listener?.({ id: nextId++, tone, text });
}

const TONE_STYLES: Record<ToastTone, string> = {
  info: "border-line text-fg",
  success: "border-good/50 text-good",
  warn: "border-warm/50 text-warm",
  error: "border-danger/50 text-danger",
};

const TONE_ICON: Record<ToastTone, string> = {
  info: "ℹ",
  success: "✓",
  warn: "⚠",
  error: "✕",
};

export function ToastHost() {
  const [toasts, setToasts] = useState<ToastMsg[]>([]);

  useEffect(() => {
    listener = (t) => {
      setToasts((prev) => [...prev.slice(-3), t]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== t.id));
      }, 7000);
    };
    return () => {
      listener = null;
    };
  }, []);

  /*
   * ABOVE A DIALOG (2026-11-16). The Canvas character card moved onto the shared Modal (the dialog layer); a refusal
   * there is a toast while the card stays open, and on the old toast layer it painted under the dialog's backdrop,
   * where the old card's lower layer had let it show. A toast is said over whatever is open; the zoom stays above it.
   * tests/zoom-above-dialogs.test.mjs holds the order.
   */
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-14 right-4 z-[95] flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            OVERLAY, "pointer-events-auto flex items-start gap-2 px-3 py-2 text-xs",
            TONE_STYLES[t.tone],
          )}
        >
          <span className="shrink-0">{TONE_ICON[t.tone]}</span>
          <span className="min-w-0 flex-1">{t.text}</span>
          <button
            onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            className="shrink-0 text-muted hover:text-fg"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
