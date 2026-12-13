"use client";
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const noopSubscribe = () => () => {};

/**
 * Render children at document.body. Modals need this: cards use
 * backdrop-blur, and any filter/transform ancestor becomes the containing
 * block for position:fixed — an overlay mounted inside a card would "pop"
 * inside the card instead of covering the screen.
 */
export function Portal({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  return mounted ? createPortal(children, document.body) : null;
}
