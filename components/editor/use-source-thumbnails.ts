"use client";

import { useEffect, useState } from "react";
import { viewUrl } from "@/lib/api-client";
import { editMediaUrl } from "@/lib/projects/edit-media";
import type { EditSource } from "@/lib/projects/edit-sequence";

// Display-only pictures of the frozen source. Never substitute a Shot's current
// keyframe for a historical take. One small decoder is used sequentially, then
// released; preview and export continue to use the original source bytes.
//
// FROM THE PROXY FIRST (2026-11-22): three 160x90 pictures decoded out of each
// full take loaded every take in full (a 6 s 1080p CRF-12 MP4 is ~25 MB), so a
// 32-shot cut pulled ~800 MB through the owner's tunnel on every visit, just
// when Play is pressed, and seeked a second decoder beside the monitor's. The proxy
// (the server's own, a keyframe every second, ~2 MB) has every native frame at
// the same time; the full take is read only when the proxy will not load.
const pictures = new Map<string, readonly string[]>();

/** Native frame positions shared by the display-only cache and its range filter. */
export function sourceThumbnailFrames(frameCount: number): readonly number[] {
  return [0.12, 0.5, 0.88].map(fraction => Math.min(frameCount - 1, Math.floor(frameCount * fraction)));
}

export function useSourceThumbnails(sources: readonly EditSource[], projectId: string | null = null) {
  const [thumbnails, setThumbnails] = useState<Record<string, readonly string[]>>({});
  const key = `${projectId ?? ""}|${sources.filter(source => source.kind === "video").map(source => source.sha256).join(":")}`;
  useEffect(() => {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return;
    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto";
    let cancelWait: (() => void) | null = null;
    function wait(event: "loadeddata" | "seeked") {
      return new Promise<void>((resolve, reject) => {
        const finish = (failure?: Error) => {
          clearTimeout(timer); video.removeEventListener(event, ready); video.removeEventListener("error", failed);
          cancelWait = null; failure ? reject(failure) : resolve();
        };
        const ready = () => finish();
        const failed = () => finish(new Error("Thumbnail decoding unavailable"));
        const timer = setTimeout(failed, 15000);
        cancelWait = failed;
        video.addEventListener(event, ready, { once: true }); video.addEventListener("error", failed, { once: true });
      });
    }
    // Let the real Program monitor claim its initial decode first.
    const start = setTimeout(() => { void (async () => {
      for (const source of sources.filter(row => row.kind === "video")) {
        if (cancelled) break;
        let frames = pictures.get(source.sha256);
        const urls = [...(projectId ? [editMediaUrl(projectId, source.sha256, "proxy")] : []), `${viewUrl(source.ref)}&editSource=${source.sha256}`];
        for (const url of frames ? [] : urls) {
          if (cancelled) break;
          try {
            const loaded = wait("loadeddata");
            video.src = url; video.load(); await loaded;
            const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 90;
            const context = canvas.getContext("2d"); if (!context) break;
            const decoded: string[] = [];
            for (const nativeFrame of sourceThumbnailFrames(source.frameCount)) {
              if (cancelled) break;
              const at = (nativeFrame + 0.5) * source.fpsDenominator / source.fpsNumerator;
              if (Math.abs(video.currentTime - at) > 0.001) { const sought = wait("seeked"); video.currentTime = at; await sought; }
              context.fillStyle = "black"; context.fillRect(0, 0, 160, 90);
              const scale = Math.min(160 / video.videoWidth, 90 / video.videoHeight);
              const width = video.videoWidth * scale, height = video.videoHeight * scale;
              context.drawImage(video, (160 - width) / 2, (90 - height) / 2, width, height);
              decoded.push(canvas.toDataURL("image/jpeg", 0.72));
            }
            if (decoded.length === 3) { frames = decoded; pictures.set(source.sha256, frames); break; }
          } catch { /* A thumbnail failure never prevents editing the source: the full take is tried after the proxy. */ }
        }
        if (!cancelled && frames) setThumbnails(current => ({ ...current, [source.sha256]: frames! }));
      }
      video.pause(); video.removeAttribute("src"); video.load();
    })(); }, 500);
    return () => { cancelled = true; clearTimeout(start); cancelWait?.(); video.pause(); video.removeAttribute("src"); video.load(); };
  }, [key]);
  return thumbnails;
}
