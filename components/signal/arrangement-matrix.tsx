"use client";
import { useEffect, useState } from "react";
import { confirmDialog } from "@/components/confirm";
import { ACCENT_WASH, Button, Spinner } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { patchSignalTrack } from "@/lib/api-client";
import { toast } from "@/components/toast";
import type { SignalTrack } from "@/lib/signal/types";

/**
 * The arrangement matrix — the multi-track view. Header row = sections
 * (click to select + seek, width ∝ bars); body rows = one per lane, each
 * cell being that lane's clip in that section: shaded by activity, click to
 * switch the lane off/on for just that section (non-destructive — the
 * pattern stays, it just doesn't play). ↺ restores the original generated
 * arrangement (locked lanes stay yours).
 */

const ENERGY_STYLE: Record<string, { bg: string; glow: string; label: string }> = {
  low: { bg: "rgba(139,92,246,0.22)", glow: "rgba(139,92,246,0.35)", label: "text-violet-300" },
  medium: { bg: "rgba(34,204,255,0.20)", glow: "rgba(34,204,255,0.35)", label: "text-cyan-300" },
  high: { bg: "rgba(192,92,255,0.24)", glow: "rgba(192,92,255,0.4)", label: "text-fuchsia-300" },
  peak: { bg: "rgba(232,196,127,0.26)", glow: "rgba(232,196,127,0.45)", label: "text-amber-200" },
};

export function ArrangementMatrix({
  track,
  selectedSectionId,
  onSelectSection,
  onUpdated,
  position,
  duration,
  onSeek,
}: {
  track: SignalTrack;
  selectedSectionId: string;
  onSelectSection: (id: string) => void;
  onUpdated: (t: SignalTrack) => void;
  position: number;
  duration: number;
  onSeek: (sec: number) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ laneId: string; sectionId: string; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1); // 1 = fit width; 2/4 = scrollable detail
  const [dragFade, setDragFade] = useState<{ laneId: string; sectionId: string; bars: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);
  const spec = track.spec;
  const totalBars = spec.sections.reduce((a, s) => a + s.bars, 0);
  const barSec = (60 / spec.bpm) * 4;
  const selected = spec.sections.find((s) => s.id === selectedSectionId) ?? spec.sections[0];

  async function patch(body: Parameters<typeof patchSignalTrack>[1], key: string, note?: string) {
    setBusy(key);
    try {
      const updated = await patchSignalTrack(track.id, body);
      onUpdated(updated);
      if (note) toast(note, "info");
      return updated;
    } catch (e) {
      toast(e instanceof Error ? e.message : "Change failed.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function sectionOp(op: Record<string, unknown>, note?: string) {
    const updated = await patch({ section: op } as Parameters<typeof patchSignalTrack>[1], "section", note);
    if (!updated) return;
    if (op.op === "remove") onSelectSection(updated.spec.sections[0]?.id ?? "");
    if (op.op === "duplicate" || op.op === "add") {
      const at = updated.spec.sections.findIndex((s) => s.id === selectedSectionId);
      onSelectSection(updated.spec.sections[Math.min(updated.spec.sections.length - 1, at + 1)]?.id ?? selectedSectionId);
    }
  }

  async function restoreOriginal() {
    if (!(await confirmDialog({ title: "Restore the original generated arrangement? Locked lanes keep your edits; everything else regenerates from the seed.", danger: true }))) return;
    await patch({ controls: {}, restore: true }, "restore", "original arrangement restored");
  }

  return (
    <div className="space-y-2">
      {/* toolbar for the selected section */}
      <div className="flex flex-wrap items-center gap-2 text-meta text-muted">
        <input
          key={`label-${selected?.id}`}
          defaultValue={selected?.label ?? ""}
          onBlur={(e) => {
            const label = e.target.value.trim();
            if (selected && label && label !== selected.label) {
              void sectionOp({ op: "update", sectionId: selected.id, label });
            }
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          title="Rename this section"
          className="focusable w-28 rounded-md border border-line bg-panel-2 px-2 py-1 text-xs font-medium text-fg"
        />
        <select
          value={selected?.energy ?? "medium"}
          onChange={(e) => selected && void sectionOp({ op: "update", sectionId: selected.id, energy: e.target.value })}
          title="Section energy (color + video sync)"
          className="focusable rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
        >
          {(["low", "medium", "high", "peak"] as const).map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <Button variant="ghost" size="sm" disabled={busy !== null} title="Move section left" onClick={() => selected && sectionOp({ op: "move", sectionId: selected.id, dir: -1 })}>
          ◀
        </Button>
        <Button variant="ghost" size="sm" disabled={busy !== null} title="Move section right" onClick={() => selected && sectionOp({ op: "move", sectionId: selected.id, dir: 1 })}>
          ▶
        </Button>
        <Button variant="subtle" size="sm" disabled={busy !== null} onClick={() => sectionOp({ op: "add", afterSectionId: selected?.id }, "section added")}>
          + add
        </Button>
        <Button variant="subtle" size="sm" disabled={busy !== null} onClick={() => sectionOp({ op: "duplicate", sectionId: selected?.id }, "section duplicated")}>
          ⧉ dup
        </Button>
        <Button
          variant="subtle"
          size="sm"
          disabled={busy !== null}
          onClick={() => sectionOp({ op: "subtract", sectionId: selected?.id }, "verse copy made · lead/texture/fx switched off, same DNA")}
          title="Verse by subtraction: duplicate this section with the hook layers (lead/texture/fx) switched off; same drums, bass and chords"
        >
          ⊖ verse copy
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-danger hover:bg-danger/10"
          disabled={busy !== null || spec.sections.length <= 1}
          onClick={() => sectionOp({ op: "remove", sectionId: selected?.id })}
        >
          ✕ remove
        </Button>
        <span className="ml-auto" />
        <span className="flex items-center gap-1 text-muted" title="Zoom the arrangement (scrolls horizontally when zoomed)">
          <Button variant="ghost" size="sm" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z / 2))}>
            🔍−
          </Button>
          <span className="w-7 text-center font-mono text-2xs">{zoom}×</span>
          <Button variant="ghost" size="sm" disabled={zoom >= 8} onClick={() => setZoom((z) => Math.min(8, z * 2))}>
            🔍+
          </Button>
        </span>
        {busy && <Spinner />}
        <Button variant="subtle" size="sm" disabled={busy !== null} onClick={restoreOriginal} title="Regenerate the arrangement from the seed. Locked lanes keep your edits">
          ↺ restore original
        </Button>
      </div>

      {/* section header (click = select + seek) */}
      <div className="overflow-x-auto pb-1">
      <div style={{ width: zoom === 1 ? "100%" : `${zoom * 100}%`, minWidth: "100%" }}>
      <div className="relative flex w-full gap-[3px]">
        {spec.sections.map((s) => {
          const style = ENERGY_STYLE[s.energy];
          const active = position >= s.startBar * barSec && position < (s.startBar + s.bars) * barSec;
          const isSelected = s.id === selectedSectionId;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                onSelectSection(s.id);
                onSeek(s.startBar * barSec);
              }}
              title={`${s.label} · ${s.bars} bars · ${s.energy}\n${s.visualHint}`}
              style={{
                flexGrow: s.bars,
                background: style.bg,
                boxShadow: isSelected
                  ? `0 0 0 1.5px rgba(34,204,255,0.8), 0 0 14px ${style.glow}`
                  : active
                    ? `0 0 12px ${style.glow}, inset 0 0 0 1px ${style.glow}`
                    : undefined,
              }}
              className="focusable h-12 min-w-0 rounded-md border border-line/60 px-1 transition-shadow"
            >
              <span className={`block truncate text-2xs font-medium ${style.label}`}>{s.label}</span>
              <span className="block truncate text-3xs text-muted">{s.bars}b · {s.energy}</span>
            </button>
          );
        })}
        {duration > 0 && (
          <span
            className="pointer-events-none absolute top-0 h-full w-px bg-accent shadow-[0_0_8px_rgba(34,204,255,0.9)]"
            style={{ left: `${Math.min(100, (position / (totalBars * barSec)) * 100)}%` }}
          />
        )}
      </div>

      {/* the multi-track matrix: lane × section cells */}
      <div className="mt-[3px] space-y-[3px]">
        {spec.lanes.map((lane) => (
          <div key={lane.id} className="flex items-center gap-[3px]">
            <span className="flex w-24 shrink-0 items-center justify-end gap-1">
              <span className={`min-w-0 truncate text-right font-mono text-3xs ${lane.muted ? "text-muted/40 line-through" : "text-muted"}`}>
                {lane.name}
              </span>
              <button
                type="button"
                disabled={busy !== null}
                title={lane.muted ? "Unmute lane" : "Mute lane everywhere"}
                onClick={() => patch({ lane: { id: lane.id, muted: !lane.muted } }, `m-${lane.id}`)}
                className={`focusable rounded border px-1 text-[8px] leading-4 ${lane.muted ? "border-danger/60 text-danger" : "border-line/60 text-muted hover:text-fg"}`}
              >
                M
              </button>
              <button
                type="button"
                disabled={busy !== null}
                title={spec.lanes.every((l) => l.id === lane.id ? !l.muted : l.muted) ? "Un-solo (unmute all)" : "Solo this lane"}
                onClick={() => {
                  const soloed = spec.lanes.every((l) => (l.id === lane.id ? !l.muted : l.muted));
                  void patch({ soloLane: soloed ? { clear: true } : { laneId: lane.id } }, `s-${lane.id}`);
                }}
                className={`focusable rounded border px-1 text-[8px] leading-4 ${spec.lanes.every((l) => (l.id === lane.id ? !l.muted : l.muted)) ? "border-warm/70 text-warm" : "border-line/60 text-muted hover:text-fg"}`}
              >
                S
              </button>
            </span>
            {spec.sections.map((s) => {
              const pattern = lane.patterns[s.id] ?? [];
              const events = pattern.length;
              const cellMuted = lane.mutedSections?.includes(s.id) ?? false;
              const rawFade = lane.cellFades?.[s.id];
              const fadeNorm = rawFade
                ? typeof rawFade === "string"
                  ? { dir: rawFade, bars: s.bars }
                  : { dir: rawFade.dir, bars: Math.min(s.bars, rawFade.bars ?? s.bars) }
                : null;
              const dragging = dragFade && dragFade.laneId === lane.id && dragFade.sectionId === s.id;
              const fade = fadeNorm ? { ...fadeNorm, bars: dragging ? dragFade.bars : fadeNorm.bars } : null;
              const sweep = lane.automation?.[s.id];
              const totalSteps = s.bars * spec.stepsPerBar;
              // DAW-region look: each event drawn as a bar (x=step, h=velocity).
              const sample = pattern.length > 96 ? pattern.filter((_, i) => i % Math.ceil(pattern.length / 96) === 0) : pattern;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    patch(
                      { laneSection: { laneId: lane.id, sectionId: s.id, muted: !cellMuted } },
                      `cell-${lane.id}-${s.id}`,
                    )
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ laneId: lane.id, sectionId: s.id, x: e.clientX, y: e.clientY });
                  }}
                  title={
                    cellMuted
                      ? `${lane.name} is OFF in ${s.label}. Click to bring it back`
                      : `${lane.name} in ${s.label}: ${events} events. Click to switch off here (non-destructive)`
                  }
                  style={{
                    flexGrow: s.bars,
                    background: cellMuted
                      ? "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(139,92,246,0.10) 4px, rgba(139,92,246,0.10) 8px)"
                      : "rgba(139,92,246,0.05)",
                  }}
                  className={`focusable relative h-8 min-w-0 overflow-hidden rounded-sm border transition-colors ${
                    cellMuted ? "border-line/40" : events > 0 ? "border-accent/25" : "border-line/50"
                  }`}
                >
                  {fade && !cellMuted && (() => {
                    const w = (fade.bars / s.bars) * 100; // fade window width (%)
                    const N = 24;
                    const pts: string[] = [];
                    for (let i = 0; i <= N; i += 1) {
                      const x = i / N;
                      const g = Math.sin((x * Math.PI) / 2); // equal-power ramp
                      const px = fade.dir === "in" ? x * w : 100 - w + x * w;
                      const py = fade.dir === "in" ? 20 - g * 20 : (Math.sin(((1 - x) * Math.PI) / 2)) * -20 + 20;
                      pts.push(`${px},${fade.dir === "in" ? py : 20 - Math.sin(((1 - x) * Math.PI) / 2) * 20}`);
                    }
                    const curve = pts.join(" ");
                    // Shade the attenuated area (above the gain curve).
                    // Shaded region = attenuated area above the gain curve.
                    const shade =
                      fade.dir === "in"
                        ? `${curve} 0,0`
                        : `${curve} 100,0`;
                    const handleX = fade.dir === "in" ? w : 100 - w;
                    return (
                      <span className="absolute inset-0">
                        <svg viewBox="0 0 100 20" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
                          <polygon points={shade} fill="rgba(5,8,33,0.72)" />
                          <polyline points={curve} fill="none" stroke="rgba(232,196,127,0.95)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                        </svg>
                        {/* drag the handle to set the fade length (snaps to bars) */}
                        <span
                          role="slider"
                          aria-label="fade length"
                          aria-valuenow={fade.bars}
                          className="absolute top-0 z-10 h-full w-2 -translate-x-1/2 cursor-ew-resize"
                          style={{ left: `${handleX}%` }}
                          onClick={(e) => e.stopPropagation()}
                          onContextMenu={(e) => e.stopPropagation()}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const cell = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                            const move = (ev: PointerEvent) => {
                              const frac = Math.min(1, Math.max(0, (ev.clientX - cell.left) / cell.width));
                              const bars = Math.min(
                                s.bars,
                                Math.max(1, Math.round((fade.dir === "in" ? frac : 1 - frac) * s.bars)),
                              );
                              setDragFade({ laneId: lane.id, sectionId: s.id, bars });
                            };
                            const up = (ev: PointerEvent) => {
                              window.removeEventListener("pointermove", move);
                              window.removeEventListener("pointerup", up);
                              const frac = Math.min(1, Math.max(0, (ev.clientX - cell.left) / cell.width));
                              const bars = Math.min(
                                s.bars,
                                Math.max(1, Math.round((fade.dir === "in" ? frac : 1 - frac) * s.bars)),
                              );
                              setDragFade(null);
                              void patch(
                                { cellFade: { laneId: lane.id, sectionId: s.id, fade: fade.dir, bars } },
                                "fade",
                              );
                            };
                            window.addEventListener("pointermove", move);
                            window.addEventListener("pointerup", up);
                          }}
                        >
                          <span className="absolute top-0 left-1/2 size-2 -translate-x-1/2 rounded-full bg-warm shadow-[0_0_6px_rgba(232,196,127,0.8)]" />
                        </span>
                      </span>
                    );
                  })()}
                  {sweep && !cellMuted && (
                    <span className="pointer-events-none absolute right-0.5 top-0 text-[8px] leading-3 text-warm" title="filter sweep">
                      ⤴
                    </span>
                  )}
                  {events > 0 && (
                    <svg
                      viewBox={`0 0 ${totalSteps} 20`}
                      preserveAspectRatio="none"
                      className="h-full w-full"
                      aria-hidden
                    >
                      {sample.map((ev, i) => {
                        const h = 3 + ev.vel * 15;
                        return (
                          <rect
                            key={i}
                            x={ev.step}
                            y={20 - h}
                            width={Math.max(0.7, Math.min(ev.len ?? 1, totalSteps - ev.step))}
                            height={h}
                            fill={cellMuted ? "rgba(139,92,246,0.35)" : "rgba(34,204,255,0.75)"}
                          />
                        );
                      })}
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      </div>
      </div>

      <p className="text-2xs text-muted">
        click a section to select + seek · click a cell = lane on/off there · right-click a cell =
        fades &amp; filter sweeps (+ lengths/Hz) · M/S = mute/solo a lane · 🔍 zoom to scroll wide arrangements
      </p>

      {menu && (
        <Portal>
          <div
            className="fixed z-[80] w-52 rounded-lg border border-line bg-panel p-1 text-meta shadow-2xl"
            style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 240) }}
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const lane = spec.lanes.find((l) => l.id === menu.laneId);
              const fade = lane?.cellFades?.[menu.sectionId];
              const sweep = lane?.automation?.[menu.sectionId];
              const fadeObj = typeof fade === "string" ? { dir: fade, bars: undefined } : fade;
              const section = spec.sections.find((sec) => sec.id === menu.sectionId);
              const item = (label: string, active: boolean, action: () => void) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setMenu(null);
                    action();
                  }}
                  className={`focusable block w-full rounded-md px-2.5 py-1.5 text-left ${active ? ACCENT_WASH : "text-muted hover:bg-panel-2 hover:text-fg"}`}
                >
                  {label}
                </button>
              );
              return (
                <>
                  <p className="px-2.5 py-1 font-medium text-fg">
                    {lane?.name} · {spec.sections.find((sec) => sec.id === menu.sectionId)?.label}
                  </p>
                  {item("◢ fade in", fadeObj?.dir === "in", () =>
                    patch({ cellFade: { laneId: menu.laneId, sectionId: menu.sectionId, fade: fadeObj?.dir === "in" ? null : "in", bars: fadeObj?.bars } }, "fade"),
                  )}
                  {item("◣ fade out", fadeObj?.dir === "out", () =>
                    patch({ cellFade: { laneId: menu.laneId, sectionId: menu.sectionId, fade: fadeObj?.dir === "out" ? null : "out", bars: fadeObj?.bars } }, "fade"),
                  )}
                  {fadeObj && (
                    <div className="flex items-center gap-1 px-2.5 py-1 text-2xs text-muted">
                      length
                      {[1, 2, 4].map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void patch({ cellFade: { laneId: menu.laneId, sectionId: menu.sectionId, fade: fadeObj.dir, bars: b } }, "fade");
                          }}
                          className={`focusable rounded border px-1.5 py-0.5 ${fadeObj.bars === b ? "border-accent text-accent" : "border-line"}`}
                        >
                          {b}b
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void patch({ cellFade: { laneId: menu.laneId, sectionId: menu.sectionId, fade: fadeObj.dir } }, "fade");
                        }}
                        className={`focusable rounded border px-1.5 py-0.5 ${!fadeObj.bars ? "border-accent text-accent" : "border-line"}`}
                      >
                        whole ({section?.bars ?? "?"}b)
                      </button>
                    </div>
                  )}
                  {item("⤴ highpass sweep (strip lows)", sweep?.param === "highpass", () =>
                    patch(
                      sweep?.param === "highpass"
                        ? { sweep: { laneId: menu.laneId, sectionId: menu.sectionId, clear: true } }
                        : { sweep: { laneId: menu.laneId, sectionId: menu.sectionId, param: "highpass", fromHz: 60, toHz: 800 } },
                      "sweep",
                    ),
                  )}
                  {item("⤴ lowpass sweep (open filter)", sweep?.param === "lowpass", () =>
                    patch(
                      sweep?.param === "lowpass"
                        ? { sweep: { laneId: menu.laneId, sectionId: menu.sectionId, clear: true } }
                        : { sweep: { laneId: menu.laneId, sectionId: menu.sectionId, param: "lowpass", fromHz: 400, toHz: 4000 } },
                      "sweep",
                    ),
                  )}
                  {sweep && (
                    <div className="flex items-center gap-1 px-2.5 py-1 text-2xs text-muted">
                      <input
                        type="number" min={20} max={16000} defaultValue={sweep.fromHz}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={(e) =>
                          void patch({ sweep: { laneId: menu.laneId, sectionId: menu.sectionId, param: sweep.param, fromHz: Number(e.target.value) || sweep.fromHz, toHz: sweep.toHz } }, "sweep")
                        }
                        className="focusable w-16 rounded border border-line bg-panel-2 px-1 py-0.5 text-fg"
                      />
                      →
                      <input
                        type="number" min={20} max={16000} defaultValue={sweep.toHz}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={(e) =>
                          void patch({ sweep: { laneId: menu.laneId, sectionId: menu.sectionId, param: sweep.param, fromHz: sweep.fromHz, toHz: Number(e.target.value) || sweep.toHz } }, "sweep")
                        }
                        className="focusable w-16 rounded border border-line bg-panel-2 px-1 py-0.5 text-fg"
                      />
                      Hz
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </Portal>
      )}
    </div>
  );
}
