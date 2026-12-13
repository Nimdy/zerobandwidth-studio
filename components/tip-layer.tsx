"use client";
import { useEffect, useState } from "react";
import { OVERLAY } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { tipFor } from "@/lib/ui/tips";
import { cn } from "@/lib/utils";

const CONTROL = "button, a[href], summary, [role=tab], [role=radio], label";
const HELD = "data-tip-held";
const WAIT_MS = 300;

interface Tip { readonly text: string; readonly x: number; readonly y: number; readonly above: boolean }

const words = (node: Element) => (node.getAttribute("aria-label") ?? node.textContent ?? "").replace(/\s+/g, " ").trim();
/** What is said about the thing under the pointer, and whose words they are: the nearest that has any. */
function tipAt(start: Element | null): { readonly node: Element; readonly text: string } | null {
  for (let node: Element | null = start?.closest(`[title], ${CONTROL}`) ?? null; node; node = node.parentElement?.closest(`[title], ${CONTROL}`) ?? null) {
    const title = (node.getAttribute(HELD) ?? node.getAttribute("title") ?? "").trim();
    const said = title || (node.matches(CONTROL) && !node.hasAttribute("aria-describedby") ? tipFor(words(node)) : null);
    /* A title that only repeats the words on screen is there for when they are cut off. */
    if (said && !(said === words(node) && node.scrollWidth <= node.clientWidth)) return { node, text: said };
    if (node.hasAttribute("aria-describedby")) return null;
  }
  return null;
}

/**
 * ONE TOOLTIP FOR THE WHOLE STUDIO (owner, 2026-12-04: "we need tooltips everywhere"). The browser's own were small, slow and
 * easy to miss. This shows the same words quickly, by mouse or by keyboard, and says what a button does when it has none
 * (`tipFor`). While one is shown the browser's copy is held back; it is put back as soon as the pointer leaves.
 */
export function TipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let current: Element | null = null, timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      const held = current?.getAttribute(HELD);
      if (current && held !== null && held !== undefined) {
        /* Only what is still held back: a title the page changed or removed meanwhile stays as the page has it. */
        if (current.getAttribute("title") === "") current.setAttribute("title", held);
        current.removeAttribute(HELD);
      }
      current = null;
      setTip(null);
    };
    const show = (target: EventTarget | null, pointer: boolean) => {
      const found = target instanceof Element ? tipAt(target) : null;
      if (found && found.node === current) return;
      hide();
      if (!found) return;
      current = found.node;
      const title = found.node.getAttribute("title");
      if (pointer && title) { found.node.setAttribute(HELD, title); found.node.setAttribute("title", ""); }
      timer = setTimeout(() => {
        if (!found.node.isConnected) return hide();
        const box = found.node.getBoundingClientRect(), half = Math.min(170, window.innerWidth / 2), above = box.bottom > window.innerHeight - 170;
        setTip({ text: found.text, above, x: Math.max(half, Math.min(window.innerWidth - half, box.left + box.width / 2)), y: above ? box.top - 8 : box.bottom + 8 });
      }, WAIT_MS);
    };
    const over = (event: PointerEvent) => { if (event.pointerType !== "touch") show(event.target, true); };
    const focus = (event: FocusEvent) => { if (event.target instanceof Element && event.target.matches(":focus-visible")) show(event.target, false); };
    const left = (event: PointerEvent) => { if (!event.relatedTarget) hide(); };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", left);
    document.addEventListener("focusin", focus);
    for (const name of ["pointerdown", "keydown", "focusout"] as const) document.addEventListener(name, hide, true);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", left);
      document.removeEventListener("focusin", focus);
      for (const name of ["pointerdown", "keydown", "focusout"] as const) document.removeEventListener(name, hide, true);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  if (!tip) return null;
  return <Portal><div role="tooltip" data-tip="" style={{ left: tip.x, top: tip.y }}
    className={cn(OVERLAY, "pointer-events-none fixed z-[300] w-max max-w-[min(21rem,calc(100vw-1.5rem))] -translate-x-1/2 whitespace-pre-line px-3 py-2 text-sm leading-snug text-fg", tip.above && "-translate-y-full")}>{tip.text}</div></Portal>;
}
