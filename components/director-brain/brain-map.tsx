"use client";
import { type DirectorTraceNodeState } from "@/lib/director/turn-trace";
import { BRAIN_NODE_STATES, BRAIN_TONE_VAR } from "@/lib/director/turn-trace-view";

/**
 * A Director subsystem state's mark: a shape, a glyph and a colour, so a state never depends on colour alone. Used by
 * the inspector. (The earlier node map that also drew these was replaced by the ring and removed on 2026-12-02.)
 */

const R = 15;
function polygon(sides: number, r: number, rotate = 0): string {
  return Array.from({ length: sides }, (_, i) => {
    const angle = rotate + (Math.PI * 2 * i) / sides;
    return `${(Math.cos(angle) * r).toFixed(2)},${(Math.sin(angle) * r).toFixed(2)}`;
  }).join(" ");
}

/** A node state's shape and glyph, centred on 0,0. */
export function BrainStateMark({ state, size = 30 }: { state: DirectorTraceNodeState; size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="-17 -17 34 34" width={size} height={size} className="shrink-0">
      <StateShape state={state} />
    </svg>
  );
}
function StateShape({ state }: { state: DirectorTraceNodeState }) {
  const meta = BRAIN_NODE_STATES[state], colour = BRAIN_TONE_VAR[meta.tone];
  const idle = state === "idle" || state === "not-captured";
  const shapeStyle = { fill: idle ? "var(--color-panel)" : `color-mix(in srgb, ${colour} 20%, var(--color-panel))`, stroke: colour, strokeWidth: 1.6, strokeDasharray: meta.dashed ? "3 2.5" : undefined };
  const glyphStyle = { fill: "none", stroke: idle ? "var(--color-muted)" : colour, strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const shape = meta.shape === "diamond" ? <polygon points={polygon(4, R + 1.5, 0)} style={shapeStyle} />
    : meta.shape === "square" ? <rect x={-R + 2} y={-R + 2} width={(R - 2) * 2} height={(R - 2) * 2} rx={3} style={shapeStyle} />
    : meta.shape === "octagon" ? <polygon points={polygon(8, R, Math.PI / 8)} style={shapeStyle} />
    : meta.shape === "hexagon" ? <polygon points={polygon(6, R, Math.PI / 6)} style={shapeStyle} />
    : <circle r={state === "idle" ? R - 4 : R} style={shapeStyle} />;
  const glyph = meta.glyph === "check" ? <path d="M-5 0.5 L-1.5 4 L5 -4" style={glyphStyle} />
    : meta.glyph === "delta" ? <path d="M0 -5 L5 4 L-5 4 Z" style={glyphStyle} />
    : meta.glyph === "bar" ? <path d="M-5.5 0 H5.5" style={{ ...glyphStyle, strokeWidth: 2.6 }} />
    : meta.glyph === "cross" ? <path d="M-4.5 -4.5 L4.5 4.5 M4.5 -4.5 L-4.5 4.5" style={glyphStyle} />
    : meta.glyph === "clock" ? <path d="M0 -5 V0 H4" style={glyphStyle} />
    : meta.glyph === "slash" ? <><circle r={5.5} style={glyphStyle} /><path d="M-3.8 3.8 L3.8 -3.8" style={glyphStyle} /></>
    : meta.glyph === "arrow" ? <path d="M-5.5 0 H4.5 M1 -3.5 L4.5 0 L1 3.5" style={glyphStyle} />
    : meta.glyph === "question" ? <path d="M-3 -3 C-3 -6.5 3.5 -6.5 3.5 -3 C3.5 -0.5 0 -0.5 0 2 M0 5 v0.1" style={glyphStyle} />
    : meta.glyph === "dots" ? <path d="M-5 0 v0.1 M0 0 v0.1 M5 0 v0.1" style={{ ...glyphStyle, strokeWidth: 2.6 }} />
    : null;
  return <>{shape}{glyph}</>;
}
