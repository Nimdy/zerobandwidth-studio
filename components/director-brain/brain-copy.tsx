"use client";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";

/** Copies text with the Clipboard API, falling back to a hidden selection where the page is not a secure context. */
export async function brainCopyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall back below */ }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  } catch { return false; }
}

/** Copies the COMPLETE value given (never a shortened display string) and says whether it worked. */
export function BrainCopy({ text, label = "Copy", size = "xs" }: { text: string; label?: string; size?: "xs" | "sm" }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <Button size={size} variant="subtle" onClick={async () => {
      setState(await brainCopyText(text) ? "done" : "failed");
      setTimeout(() => setState("idle"), 1800);
    }} aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Copy failed" : label}</Button>
  );
}
