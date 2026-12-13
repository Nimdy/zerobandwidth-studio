"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

interface Health {
  online: boolean;
  url: string;
  detail?: string;
  profileId?: string;
  hostLabel?: string;
  generationQualified?: boolean;
}

/**
 * THE RENDER ENGINE'S CHIP (the header overhaul, 2026-11-16): the same glass as the machine chip beside it, a status
 * light (a slow halo while ComfyUI answers, still under reduced motion), its words, the host it runs on, and its
 * endpoint where the header has room. An offline engine lights the chip's edge in danger. It reads /api/health and
 * nothing else; it is not a control.
 */
export function ConnectionStatus() {
  const [health, setHealth] = useState<Health | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function ping() {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const data = (await res.json()) as Health;
        if (!cancelled) setHealth(data);
      } catch {
        if (!cancelled) setHealth({ online: false, url: "ComfyUI" });
      } finally {
        if (!cancelled) setChecking(false);
      }
    }

    ping();
    const timer = setInterval(ping, 8_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const chip = "zb-hdr-chip inline-flex h-9 max-w-full items-center gap-2 rounded-full px-2.5 text-xs sm:px-3";

  if (checking && !health) {
    return (
      <span className={cn(chip, "text-muted")}>
        <span className="size-2 shrink-0 rounded-full bg-muted" />
        Checking ComfyUI…
      </span>
    );
  }

  const online = health?.online ?? false;
  const host = health?.hostLabel;
  const title = [host, health?.profileId, health?.url].filter(Boolean).join(" · ");
  return (
    <span data-tone={online ? "good" : "danger"} title={title || undefined} className={chip}>
      <span aria-hidden="true" className="relative grid size-2.5 shrink-0 place-items-center">
        {online && <span className="zb-hdr-halo absolute inset-0 rounded-full bg-good/60" />}
        <span className={cn("relative size-2 rounded-full", online ? "bg-good shadow-[0_0_8px_var(--color-good)]" : "bg-danger shadow-[0_0_8px_var(--color-danger)]")} />
      </span>
      {/* On a phone the light and the name carry it; the state word is still read. */}
      <span className={cn("whitespace-nowrap font-medium", online ? "text-fg" : "text-danger")}>
        ComfyUI<span className="max-sm:sr-only">{online ? " online" : " offline"}</span>
      </span>
      {host ? <span title={title || undefined} className="hidden min-w-0 truncate text-muted lg:inline xl:hidden 2xl:inline">· {host}</span> : null}
      <span className="studio-connection-endpoint hidden text-muted min-[1920px]:inline font-mono text-meta">· {health?.url}</span>
    </span>
  );
}
