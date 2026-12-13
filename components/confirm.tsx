"use client";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/overlay";
import { Button, PanelTitle } from "@/components/ui/primitives";

/**
 * Promise-based confirm — the designed replacement for the ~18 native `confirm()`
 * calls that broke the glass aesthetic on destructive/expensive actions. Fire from
 * anywhere with `if (await confirmDialog({...}))`; <ConfirmHost /> renders once in the
 * root layout. Falls back to window.confirm before the host mounts (SSR-safe).
 */
export interface ConfirmOpts {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}
type Req = ConfirmOpts & { id: number; resolve: (v: boolean) => void };

let listener: ((r: Req) => void) | null = null;
let nextId = 1;

export function confirmDialog(opts: ConfirmOpts): Promise<boolean> {
  if (!listener) {
    return Promise.resolve(typeof window !== "undefined" ? window.confirm(opts.title) : false);
  }
  return new Promise((resolve) => listener!({ ...opts, id: nextId++, resolve }));
}

export function ConfirmHost() {
  const [req, setReq] = useState<Req | null>(null);
  const pending = useRef<Req[]>([]);
  useEffect(() => {
    const receive = (request: Req) => {
      pending.current.push(request);
      if (pending.current.length === 1) setReq(request);
    };
    listener = receive;
    return () => {
      if (listener === receive) listener = null;
      for (const request of pending.current.splice(0)) request.resolve(false);
    };
  }, []);

  const close = (v: boolean) => {
    // A double click on the previous dialog cannot approve the next action.
    if (!req || pending.current[0]?.id !== req.id) return;
    pending.current.shift();
    req.resolve(v);
    setReq(pending.current[0] ?? null);
  };

  return (
    <Modal open={!!req} onClose={() => close(false)} className="max-w-md">
      {req && (
        <div className="p-5" onKeyDown={(event) => {
          // Holding Enter must not decide the next request on this same button.
          if (event.key === "Enter" && event.repeat) event.preventDefault();
        }}>
          <PanelTitle as="h3">{req.title}</PanelTitle>
          {req.body && <p className="mt-2 text-xs leading-relaxed text-muted">{req.body}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={(event) => { if (event.detail > 1) return; close(false); }}>
              {req.cancelLabel ?? "Cancel"}
            </Button>
            <Button
              variant={req.danger ? "danger" : "primary"}
              size="sm"
              onClick={(event) => { if (event.detail > 1) return; close(true); }}
              data-autofocus
            >
              {req.confirmLabel ?? "Confirm"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
