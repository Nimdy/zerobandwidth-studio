"use client";
import { viewUrl } from "@/lib/api-client";
import type { ComfyRef } from "@/lib/projects/types";

// One player at a time: starting any preview pauses whichever one was
// playing (module-level — works across every card on the page).
let activePlayer: HTMLVideoElement | null = null;
function claimPlayback(el: HTMLVideoElement) {
  if (activePlayer && activePlayer !== el && !activePlayer.paused) {
    activePlayer.pause();
  }
  activePlayer = el;
}

export function VideoPreview({
  output,
  poster,
  /** Media aspect (w/h) — only a pre-metadata layout hint; once the video
   *  loads, its intrinsic ratio wins (`aspect-ratio: auto <hint>`). */
  aspect = 16 / 9,
}: {
  output: ComfyRef;
  poster?: ComfyRef | null;
  aspect?: number;
}) {
  const src = viewUrl(output);
  return (
    // w-fit: the frame hugs the media instead of stretching to the cell and
    // painting black pillars around it.
    <div className="mx-auto w-fit max-w-full overflow-hidden rounded-lg border border-line bg-black">
      <video
        key={src}
        src={src}
        poster={poster ? viewUrl(poster) : undefined}
        controls
        loop
        playsInline
        onPlay={(e) => claimPlayback(e.currentTarget)}
        className="block max-h-[480px] w-auto max-w-full bg-black"
        style={{ aspectRatio: `auto ${aspect}` }}
      />
      {/* w-0 min-w-full: follow the video's width without widening the box. */}
      <div className="flex w-0 min-w-full items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-meta text-muted">
        <span className="min-w-0 truncate font-mono">{output.filename}</span>
        <a
          href={src}
          download={output.filename}
          className="shrink-0 text-accent hover:underline"
        >
          download
        </a>
      </div>
    </div>
  );
}
