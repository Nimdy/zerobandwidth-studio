"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Renders the Editor's monitor into the popped-out window's element (`useFilmEditorPopout`): same tree, other window. */
export function FilmEditorPopoutPortal({ target, children }: { readonly target: HTMLElement; readonly children: ReactNode }) {
  return createPortal(children, target);
}
