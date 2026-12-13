"use client";
import { useMemo, useRef, useState } from "react";
import { Portal } from "@/components/ui/portal";
import { Badge, Panel, PanelTitle } from "@/components/ui/primitives";
import { PoseOverlay } from "@/components/pose-overlay";
import { viewUrl } from "@/lib/api-client";
import { VIEW_DIMS } from "@/lib/projects/character-config";
import { poseForView, type Pose } from "@/lib/projects/pose-presets";
import type {
  Character,
  CharacterReferenceView,
  CharacterView,
} from "@/lib/projects/types";

/**
 * Four-stop reference scrub: front → side → back → mirrored side. The final
 * stop reuses a flipped side image, so this is an inventory-review aid rather
 * than a captured 360° turntable or proof of unseen viewpoints.
 */

interface Stop {
  deg: number;
  mediaView: CharacterReferenceView;
  poseView: CharacterView;
  label: string;
  mirrored: boolean;
}

const STOPS: Stop[] = [
  { deg: 0, mediaView: "body", poseView: "front", label: "Front Full-Body", mirrored: false },
  { deg: 90, mediaView: "side", poseView: "side", label: "Side", mirrored: false },
  { deg: 180, mediaView: "back", poseView: "back", label: "Back", mirrored: false },
  { deg: 270, mediaView: "side", poseView: "side", label: "Side (mirrored)", mirrored: true },
];

/** Mirror a pose horizontally: flip x and swap left/right limbs. */
function mirrorPose(p: Pose): Pose {
  const swap = (id: string) =>
    id.startsWith("l") ? `r${id.slice(1)}` : id.startsWith("r") ? `l${id.slice(1)}` : id;
  const out = {} as Pose;
  for (const [id, [x, y]] of Object.entries(p)) {
    (out as Record<string, [number, number]>)[swap(id)] = [1 - x, y];
  }
  return out;
}

export function CharacterTurntable({
  character,
  onClose,
}: {
  character: Character;
  onClose: () => void;
}) {
  const [deg, setDeg] = useState(0);
  const [showWire, setShowWire] = useState(false);
  const dragging = useRef<{ startX: number; startDeg: number } | null>(null);

  const active = useMemo(() => {
    // Every declared stop remains inspectable. Missing media is shown honestly
    // instead of silently snapping to a different available reference.
    return STOPS.reduce((best, s) => {
      const d = (x: number) => Math.min(Math.abs(deg - x), 360 - Math.abs(deg - x));
      return d(s.deg) < d(best.deg) ? s : best;
    });
  }, [deg]);

  const joints: Pose | null = useMemo(() => {
    if (!character.pose?.views) return null;
    const p = poseForView(character.pose, active.poseView);
    return active.mirrored ? mirrorPose(p) : p;
  }, [active, character.pose]);

  const ref = character.views?.[active.mediaView];

  return (
    <Portal><div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <Panel className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PanelTitle as="h3">🔄 {character.name || "Character"} · four-stop reference scrub</PanelTitle>
              <Badge tone="neutral">{Math.round(((deg % 360) + 360) % 360)}°</Badge>
            </div>
            <button className="text-muted hover:text-fg" onClick={onClose}>✕</button>
          </div>

          <div
            className="relative cursor-grab touch-none select-none overflow-hidden rounded-lg border border-line bg-black active:cursor-grabbing"
            onPointerDown={(e) => {
              dragging.current = { startX: e.clientX, startDeg: deg };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragging.current) return;
              const delta = ((e.clientX - dragging.current.startX) / e.currentTarget.clientWidth) * 360;
              setDeg((((dragging.current.startDeg + delta) % 360) + 360) % 360);
            }}
            onPointerUp={() => {
              dragging.current = null;
              // Snap to the active stop so the image + angle agree at rest.
              if (active) setDeg(active.deg);
            }}
          >
            {ref && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewUrl(ref)}
                alt={active.label}
                draggable={false}
                className="aspect-[2/3] w-full object-cover"
                style={active.mirrored ? { transform: "scaleX(-1)" } : undefined}
              />
            )}
            {!ref && (
              <div className="grid aspect-[2/3] w-full place-items-center bg-panel-2 p-6 text-center">
                <div>
                  <div className="text-sm font-medium text-warm">Reference not ready</div>
                  <p className="mt-1 text-2xs leading-relaxed text-muted">
                    {active.label} is missing from the managed reference pack.
                  </p>
                </div>
              </div>
            )}
            {ref && showWire && joints && (
              <PoseOverlay joints={joints} sourceAspect={VIEW_DIMS[active.poseView].width / VIEW_DIMS[active.poseView].height} />
            )}
            <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-2xs text-muted">
              {active.label}
            </span>
          </div>

          <p className="mt-2 text-2xs leading-relaxed text-muted">
            Front Full-Body, Side, Back, and a mirrored copy of Side. This is not a true
            360° capture.
          </p>

          {/* angle ring */}
          <div className="relative mt-2 h-2 rounded-full bg-panel-2">
            {STOPS.map((s) => {
              const ready = !!character.views?.[s.mediaView];
              return (
                <button
                  key={s.deg}
                  onClick={() => setDeg(s.deg)}
                  title={`${s.deg}° · ${s.label}${ready ? "" : " · missing"}`}
                  aria-label={`${s.deg} degrees · ${s.label}${ready ? "" : " · missing"}`}
                  className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border ${
                    active.deg === s.deg
                      ? ready
                        ? "border-accent bg-accent"
                        : "border-warm bg-warm"
                      : ready
                        ? "border-line-strong bg-panel"
                        : "border-warm/60 bg-panel"
                  }`}
                  style={{ left: `${(s.deg / 360) * 100}%` }}
                />
              );
            })}
            <span
              className="pointer-events-none absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded bg-warm"
              style={{ left: `${(deg / 360) * 100}%` }}
            />
          </div>

          <div className="mt-3 flex items-center gap-3 text-meta">
            <label className="flex cursor-pointer items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                checked={showWire}
                onChange={(e) => setShowWire(e.target.checked)}
                className="focusable"
                disabled={!character.pose?.views}
              />
              🦴 wireframe
            </label>
            <span className="ml-auto text-2xs text-muted">drag to scrub · click a stop to jump</span>
          </div>
        </Panel>
      </div>
    </div></Portal>
  );
}
