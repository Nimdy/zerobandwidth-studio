"use client";
import * as React from "react";
import { SCROLL_X, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { MATH_FAMILY, SANS, Tag, axisNumber, drawAxes, haloText, palette, plotHeight, plotWidth, prepareCanvas, type Frame } from "@/components/rnd/riemann/riemann-atlas";
import {
  decadeRows, histogram, normalizedSpacings, schoenfeldPoints, schoenfeldSummary, wignerSurmise,
  type ArithCounts, type PrimeLayer, type ZeroList,
} from "@/lib/riemann/ui/atlas-layers";
import { superscriptInt } from "@/lib/riemann/ui/chart";

/**
 * THE ARITHMETIC INSTRUMENTS, from the prime-counting layer and the zero list: π(x) − li(x) and π(x) − R(x) on a log x
 * axis with the decade table (each row the computed x nearest that power of ten, its true x shown), ψ(x) inside the
 * Schoenfeld band (normalized so the band is ±1, both ends of the ψ enclosure drawn), and the histogram of normalized
 * gaps between consecutive computed zeros with the Wigner surmise drawn as a labelled reference — not fitted, not a
 * test. A finite check is a transcription and implementation test, never evidence for RH; each panel says so.
 */

const pow10Label = (v: number) => (v >= 1 && v < 1e4 ? v.toLocaleString("en-US") : `10${superscriptInt(Math.round(Math.log10(v)))}`);
const decades = (a: number, b: number) => { const out: number[] = []; for (let e = Math.ceil(Math.log10(a) - 1e-9); e <= Math.floor(Math.log10(b) + 1e-9); e++) out.push(Math.pow(10, e)); return out; };

function useCanvasFrame(height: number) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>(420);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  return { wrap, width, canvas, height };
}

export function PrimeResidual({ layer }: { layer: PrimeLayer }) {
  const { wrap, width, canvas, height } = useCanvasFrame(220);
  const rows = layer.rows.filter((r) => r.x >= 10);
  React.useEffect(() => {
    const f: Frame = { w: width, h: height, L: 52, R: 12, T: 12, B: 34 };
    const ctx = prepareCanvas(canvas.current, f.w, f.h);
    if (!ctx || rows.length < 2) return;
    const p = palette();
    const x0 = rows[0].x; const x1 = rows[rows.length - 1].x;
    let lo = 0; let hi = 0;
    for (const r of rows) { lo = Math.min(lo, r.pi - r.li, r.pi - r.r); hi = Math.max(hi, r.pi - r.li, r.pi - r.r); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const tx = (x: number) => f.L + ((Math.log10(x) - Math.log10(x0)) / (Math.log10(x1) - Math.log10(x0))) * plotWidth(f);
    const ty = (v: number) => f.T + ((hi - v) / (hi - lo)) * plotHeight(f);
    drawAxes(ctx, f, p, { ticks: decades(x0, x1), at: tx, label: pow10Label, title: "x (log scale)" },
      { ticks: niceSigned(lo, hi), at: ty, label: axisNumber });
    ctx.strokeStyle = "rgba(245,247,255,0.4)"; ctx.beginPath(); ctx.moveTo(f.L, ty(0)); ctx.lineTo(f.L + plotWidth(f), ty(0)); ctx.stroke();
    const line = (pick: (r: (typeof rows)[number]) => number, color: string) => {
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
      rows.forEach((r, i) => (i ? ctx.lineTo(tx(r.x), ty(pick(r))) : ctx.moveTo(tx(r.x), ty(pick(r)))));
      ctx.stroke();
    };
    line((r) => r.pi - r.li, p.accent);
    line((r) => r.pi - r.r, p.warm);
    const last = rows[rows.length - 1];
    haloText(ctx, "π − li", tx(last.x) - 4, ty(last.pi - last.li) + (last.pi - last.li < last.pi - last.r ? 14 : -6), p.accent, "right", `italic 12px ${MATH_FAMILY}`);
    haloText(ctx, "π − R", tx(last.x) - 4, ty(last.pi - last.r) + (last.pi - last.li < last.pi - last.r ? -6 : 14), p.warm, "right", `italic 12px ${MATH_FAMILY}`);
  }, [layer, width, height]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = decadeRows(layer);
  return (
    <>
      <div ref={wrap} className="mx-1 min-w-0" style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={`π(x) − li(x) and π(x) − R(x) for x from ${rows[0]?.x ?? "—"} to ${rows[rows.length - 1]?.x ?? "—"} on a logarithmic axis; the decade table below gives the values.`} style={{ width, height }} className="block" />
      </div>
      <div className={`${SCROLL_X} px-3.5 pb-3`}>
        <table className="w-full min-w-[18rem] text-meta tabular-nums">
          <caption className="sr-only">Prime counts near each power of ten</caption>
          <thead><tr className="text-2xs text-muted"><th scope="col" className="py-1 pr-2 text-left font-medium">x</th><th scope="col" className="py-1 text-right font-medium">π(x)</th><th scope="col" className="py-1 text-right font-medium">li(x)</th><th scope="col" className="py-1 text-right font-medium">R(x)</th></tr></thead>
          <tbody>{table.map((r) => (
            <tr key={r.x} className="border-t border-line/60"><td className="py-1 pr-2">{r.x.toLocaleString("en-US")}</td><td className="py-1 text-right">{r.pi.toLocaleString("en-US")}</td><td className="py-1 text-right">{r.li.toFixed(1)}</td><td className="py-1 text-right">{r.r.toFixed(1)}</td></tr>
          ))}</tbody>
        </table>
        <p className="mt-1.5 text-2xs text-muted">π exact (segmented sieve) · li by Ramanujan&apos;s series · R by Gram&apos;s series, each with its stated error — double precision, computed on this host.</p>
      </div>
    </>
  );
}

function niceSigned(lo: number, hi: number): number[] {
  const span = hi - lo; const step0 = span / 4; const p = Math.pow(10, Math.floor(Math.log10(step0 || 1))); const m = step0 / p;
  const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(8)));
  return out;
}

export function SchoenfeldBand({ layer, arith }: { layer: PrimeLayer; arith: { runId: string; counts: ArithCounts | null } | null }) {
  const { wrap, width, canvas, height } = useCanvasFrame(220);
  const points = schoenfeldPoints(layer);
  const summary = schoenfeldSummary(layer);
  React.useEffect(() => {
    const f: Frame = { w: width, h: height, L: 52, R: 12, T: 12, B: 34 };
    const ctx = prepareCanvas(canvas.current, f.w, f.h);
    if (!ctx || points.length < 2) return;
    const p = palette();
    const x0 = points[0].x; const x1 = points[points.length - 1].x;
    const tx = (x: number) => f.L + ((Math.log10(x) - Math.log10(x0)) / (Math.log10(x1) - Math.log10(x0))) * plotWidth(f);
    const ty = (v: number) => f.T + ((1.15 - v) / 2.3) * plotHeight(f);
    ctx.fillStyle = "rgba(44,239,199,0.07)"; ctx.fillRect(f.L, ty(1), plotWidth(f), ty(-1) - ty(1));
    drawAxes(ctx, f, p, { ticks: decades(x0, x1), at: tx, label: pow10Label, title: "x (log scale)" }, { ticks: [-1, -0.5, 0, 0.5, 1], at: ty, label: axisNumber, title: "(ψ − x)/B" });
    ctx.setLineDash([5, 4]); ctx.strokeStyle = p.good; ctx.lineWidth = 1;
    for (const v of [1, -1]) { ctx.beginPath(); ctx.moveTo(f.L, ty(v)); ctx.lineTo(f.L + plotWidth(f), ty(v)); ctx.stroke(); }
    ctx.setLineDash([]);
    haloText(ctx, "B(x) = √x·log²x / 8π", f.L + plotWidth(f) - 4, ty(1) - 5, p.good, "right");
    // The ψ enclosure: a filled band from its lower to its upper end, then its midline.
    ctx.fillStyle = "rgba(192,92,255,0.35)"; ctx.beginPath();
    points.forEach((q, i) => (i ? ctx.lineTo(tx(q.x), ty(q.hi)) : ctx.moveTo(tx(q.x), ty(q.hi))));
    for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(tx(points[i].x), ty(points[i].lo));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = p.magenta; ctx.lineWidth = 1.3; ctx.beginPath();
    points.forEach((q, i) => (i ? ctx.lineTo(tx(q.x), ty((q.lo + q.hi) / 2)) : ctx.moveTo(tx(q.x), ty((q.lo + q.hi) / 2))));
    ctx.stroke();
    for (const q of points) if (q.verdict !== "contained") { ctx.fillStyle = q.verdict === "violated" ? p.danger : p.warm; ctx.beginPath(); ctx.arc(tx(q.x), ty((q.lo + q.hi) / 2), 3, 0, 2 * Math.PI); ctx.fill(); }
    if (summary.closest) {
      const x = tx(summary.closest.x);
      ctx.strokeStyle = p.warm; ctx.beginPath(); ctx.moveTo(x, ty(-1)); ctx.lineTo(x, ty(-1) - 14); ctx.stroke();
      haloText(ctx, `closest: ${summary.closest.margin.toFixed(3)}·B from an edge at x = ${summary.closest.x.toLocaleString("en-US")}`, Math.min(x + 4, f.L + plotWidth(f) - 4), ty(-1) - 6, p.warm, x + 4 > f.L + plotWidth(f) * 0.55 ? "right" : "left", SANS);
    }
  }, [layer, width, height]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = arith?.counts ?? null;
  return (
    <>
      <div ref={wrap} className="mx-1 min-w-0" style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={`ψ(x) normalized by the Schoenfeld bound for ${summary.inScope} points at x ≥ 73.2: ${summary.contained} contained, ${summary.violated} violated, ${summary.indeterminate} indeterminate.`} style={{ width, height }} className="block" />
      </div>
      <div className="space-y-2 px-3.5 pb-3">
        <div className="flex flex-wrap gap-1.5">
          <Tag tone={summary.violated ? "bad" : "good"}>{summary.violated ? "✕" : "✓"} {summary.contained.toLocaleString("en-US")} contained</Tag>
          <Tag tone={summary.violated ? "bad" : "neutral"}>{summary.violated} violated</Tag>
          {summary.indeterminate > 0 && <Tag tone="warm">{summary.indeterminate} indeterminate</Tag>}
          <Tag>{summary.outOfScope} out of scope (x &lt; 73.2)</Tag>
        </div>
        {c && (
          <div className="flex flex-wrap gap-1.5" aria-label="The checked H-ARITH-1 run's own counts">
            {c.holds !== null && <Tag tone={c.firstFailure ? "bad" : "good"}>H-ARITH-1: {c.holds.toLocaleString("en-US")} checkpoints hold</Tag>}
            {c.certifiedBlocks !== null && c.blocks !== null && <Tag tone="accent">{c.certifiedBlocks.toLocaleString("en-US")} of {c.blocks.toLocaleString("en-US")} real-x blocks certified</Tag>}
            {c.minMargin && <Tag tone="warm">least margin {c.minMargin.value.toFixed(3)}{c.minMargin.at ? ` at ${c.minMargin.at}` : ""}</Tag>}
          </div>
        )}
        <p className="text-2xs text-muted">ψ enclosed in 64-bit interval arithmetic at {layer.rows.length} log-spaced points{c ? `; the H-ARITH-1 counts are its verified report's${c.range ? `, range ${c.range}` : ""}` : "; no completed H-ARITH-1 run on this host"}. A finite check is a transcription and implementation test — not evidence for RH.</p>
      </div>
    </>
  );
}

export function SpacingHistogram({ zeros }: { zeros: ZeroList }) {
  const { wrap, width, canvas, height } = useCanvasFrame(220);
  const deltas = React.useMemo(() => normalizedSpacings(zeros).map((s) => s.delta), [zeros]);
  const hist = histogram(deltas, 0.1, 3);
  React.useEffect(() => {
    const f: Frame = { w: width, h: height, L: 44, R: 12, T: 12, B: 34 };
    const ctx = prepareCanvas(canvas.current, f.w, f.h);
    if (!ctx || !deltas.length) return;
    const p = palette();
    const top = Math.max(1.1, ...hist.bins.map((b) => b.density)) * 1.05;
    const tx = (s: number) => f.L + (s / 3) * plotWidth(f);
    const ty = (d: number) => f.T + (1 - d / top) * plotHeight(f);
    drawAxes(ctx, f, p, { ticks: [0, 0.5, 1, 1.5, 2, 2.5, 3], at: tx, label: axisNumber, title: "normalized spacing s" }, { ticks: [0, 0.5, 1], at: ty, label: axisNumber, title: "density" });
    ctx.fillStyle = "rgba(34,204,255,0.55)";
    for (const b of hist.bins) { const x = tx(b.lo) + 1; const w = tx(b.lo + hist.binWidth) - tx(b.lo) - 2; ctx.fillRect(x, ty(b.density), Math.max(1, w), ty(0) - ty(b.density)); }
    ctx.strokeStyle = p.warm; ctx.lineWidth = 2; ctx.beginPath();
    for (let k = 0; k <= 150; k++) { const s = (3 * k) / 150; if (k) ctx.lineTo(tx(s), ty(wignerSurmise(s))); else ctx.moveTo(tx(s), ty(wignerSurmise(s))); }
    ctx.stroke();
    haloText(ctx, "Wigner surmise (reference)", tx(1.35), ty(0.98), p.warm);
    haloText(ctx, `${hist.total.toLocaleString("en-US")} gaps`, tx(2.05), ty(0.5), p.fg);
  }, [zeros, width, height]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div ref={wrap} className="mx-1 min-w-0" style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={`Histogram of ${hist.total} normalized gaps between consecutive computed zeros, with the Wigner surmise drawn as a reference.`} style={{ width, height }} className="block" />
      </div>
      <p className="px-3.5 pb-3 text-2xs text-muted">
        δₙ = (tₙ₊₁ − tₙ)·log(tₙ/2π)/2π over {hist.total.toLocaleString("en-US")} consecutive pairs{hist.outside ? ` (${hist.outside} beyond s = 3, counted, not drawn)` : ""}. Curve: the Wigner surmise <span className="italic" style={{ fontFamily: MATH_FAMILY }}>(32/π²)s²e<sup>−4s²/π</sup></span>, a visual reference only — not fitted, not a test.
      </p>
    </>
  );
}
