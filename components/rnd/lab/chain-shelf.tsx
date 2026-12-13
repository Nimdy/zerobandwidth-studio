"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ACCENT_WASH, MEDIA_TILE } from "@/components/ui/primitives";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";
import { LabChainCard } from "@/components/rnd/lab/chain-card";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";
import { useLabChainSelection } from "@/components/rnd/lab/use-lab-chain-selection";

/** How long ago, coarsely ("5m", "3h", "2d"), as a Runs tile says it. */
function ageText(fromIso: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(fromIso)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * UPSCALE AND VIDEO → VIDEO RESULTS AS A SHELF (owner, 2026-12-09: a stack of full-size wipes "can get horrible UX
 * fast"; it should look like Runs). One job open at a time in the full card (its windows, the words it bound and the
 * before/after wipe, chain-card.tsx), and every job as a small tile under it, the way Runs and the Retake pane show
 * theirs: click a tile to open it. A tile draws its first window's poster (the joined clip starts with that window's
 * frames) and nothing on the picture; what it is, where it came from and how far it got are in the caption.
 *
 * The open job is the artist's click; with none, the newest: on a tool's own tab a job just started is what they are
 * waiting on. A job started here opens itself once: `follow` names it. Runs has no shelf: there each job is one take
 * in the list (take-browser/take-chain-job.tsx).
 */

const STATUS_TONE: Record<LabChainView["status"], string> = {
  completed: "text-good",
  failed: "text-danger",
  stopped: "text-muted",
  running: "text-accent",
};

function chainProgress(chain: LabChainView): string {
  if (chain.status === "running") return chain.stalled ? "stalled" : `${chain.windowsDone} of ${chain.windows.length || "…"} window${chain.windows.length === 1 ? "" : "s"}`;
  if (chain.status === "completed") return chain.windows.length > 1 ? `${chain.windows.length} windows joined` : "done";
  return chain.status;
}

export function LabChainTile({ chain, selected, now, onSelect }: { chain: LabChainView; selected: boolean; now: number | null; onSelect: (chainId: string) => void }) {
  const first = chain.windows[0]?.runId ?? null;
  const drawn = first !== null && chain.windows[0]?.status === "completed";
  const size = chain.spec.model ? `${chain.spec.model.outputSize.width}x${chain.spec.model.outputSize.height}` : null;
  return (
    <button
      type="button"
      data-chain-tile={chain.chainId}
      aria-pressed={selected}
      onClick={() => onSelect(chain.chainId)}
      className={cn("focusable group block w-full min-w-0 overflow-hidden rounded-lg border text-left transition-colors", selected ? cn("border-accent", ACCENT_WASH) : "border-line bg-panel/60 hover:border-accent/50")}
    >
      <span className={cn(MEDIA_TILE, "flex aspect-video w-full items-center justify-center")}>
        {drawn
          ? <LabTakePoster runId={first} mode={chain.source.mediaKind === "image" ? "image" : "v2v"} alt={`${chain.label}, first window`} />
          : <span className={cn("text-2xs uppercase tracking-wider", STATUS_TONE[chain.status])}>{chainProgress(chain)}</span>}
      </span>
      <span className="block space-y-0.5 px-2 py-1.5">
        <span className="block truncate text-xs font-semibold text-fg">{chain.label}</span>
        <span className="block truncate text-2xs text-muted">{chain.sourceLabel}</span>
        <span className="flex items-baseline gap-2 text-2xs">
          <span className={cn("uppercase tracking-wider", STATUS_TONE[chain.status])}>{chainProgress(chain)}</span>
          {size && <span className="font-mono text-muted">{size}</span>}
          <span className="ml-auto text-muted">{now === null ? "" : ageText(chain.createdAt, now)}</span>
        </span>
      </span>
    </button>
  );
}

export function LabChainShelf({
  chains,
  onChanged,
  follow = null,
  empty,
  className,
}: {
  chains: readonly LabChainView[];
  onChanged: (chain: LabChainView) => void;
  /** A job just started here: opened once, when it first appears. */
  follow?: string | null;
  empty: ReactNode;
  className?: string;
}) {
  const { openId, choose: setChosen, now } = useLabChainSelection(chains, follow);

  if (chains.length === 0) return <>{empty}</>;
  const opened = openId ? chains.find((chain) => chain.chainId === openId) ?? null : null;
  return (
    <div data-chain-shelf="" className={cn("min-w-0 space-y-3", className)}>
      {opened && (
        <div data-chain-open={opened.chainId} className="space-y-1">
          <LabChainCard chain={opened} onChanged={onChanged} />
        </div>
      )}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-4">
        {chains.map((chain) => (
          <li key={chain.chainId} className="min-w-0">
            <LabChainTile chain={chain} selected={chain.chainId === openId} now={now} onSelect={(id) => setChosen(id)} />
          </li>
        ))}
      </ul>
    </div>
  );
}
