"use client";

import { useEffect, useRef } from "react";
import type { BenchModel } from "@/lib/lab/viz/bench-model";
import type { LabLattice } from "@/lib/lab/viz/client";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE DEVELOP, STILL (for a viewer who asked the system for reduced motion):
 * one small picture per σ the receipt's ladders hold, left to right, and the
 * take's own colours last. Each is the middle latent slab seen face-on, its
 * cells displaced by σ (the same depiction the moving stage draws, frozen),
 * so the whole descent reads without anything moving.
 */

const TILE_WIDTH = 104;

function hash(index: number, k: number): number {
  const value = Math.sin(index * 12.9898 + k * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function Tile({ lattice, sigma, settled, label }: { lattice: LabLattice | null; sigma: number; settled: boolean; label: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const width = lattice?.gridWidth ?? 30;
    const height = lattice?.gridHeight ?? 17;
    canvas.width = TILE_WIDTH * 2;
    canvas.height = Math.round((TILE_WIDTH * 2 * height) / width);
    let violet = "#8b5cf6";
    let background = "#050821";
    try {
      const style = getComputedStyle(document.documentElement);
      violet = style.getPropertyValue("--color-brand-violet").trim() || violet;
      background = style.getPropertyValue("--color-bg").trim() || background;
    } catch { /* the fallbacks are the default theme's own values */ }
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const slab = lattice ? Math.floor(lattice.latentFrames / 2) : 0;
    const cell = canvas.width / width;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        const dx = (hash(index, 1) * 2 - 1) * sigma * canvas.width * 0.12;
        const dy = (hash(index, 2) * 2 - 1) * sigma * canvas.height * 0.12;
        if (settled && lattice) {
          const offset = ((slab * height + y) * width + x) * 3;
          ctx.fillStyle = `rgb(${lattice.data[offset]}, ${lattice.data[offset + 1]}, ${lattice.data[offset + 2]})`;
        } else {
          ctx.fillStyle = violet;
          ctx.globalAlpha = 0.35 + 0.65 * sigma;
        }
        const size = Math.max(1.5, cell * 0.55);
        ctx.fillRect((x + 0.5) * cell + dx - size / 2, (y + 0.5) * cell + dy - size / 2, size, size);
        ctx.globalAlpha = 1;
      }
    }
  }, [lattice, sigma, settled]);
  return (
    <figure className="shrink-0">
      <canvas ref={ref} style={{ width: TILE_WIDTH }} className="block rounded border border-line" />
      <figcaption className="mt-0.5 text-center font-mono text-3xs text-muted">{label}</figcaption>
    </figure>
  );
}

export function ReducedStrip({ model, lattice }: { model: BenchModel; lattice: LabLattice | null }) {
  const levels = model.stages.flatMap((stage) =>
    stage.ladder.kind === "literal" ? stage.ladder.sigmas.map((sigma, index) => ({ key: `${stage.index}:${index}`, sigma, label: `S${stage.index} σ ${sigma}` })) : [],
  );
  return (
    <section aria-label="The develop, still" className="space-y-1.5 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The develop, still · one picture per <span className="normal-case">σ</span></h3>
        <span className="flex gap-1">
          <ProvenanceTag kind="receipt" detail="the σ values of each stage's ladder" />
          <ProvenanceTag kind="depiction" detail="the displacement is drawn: σ sets its size" />
          <ProvenanceTag kind="measurement" detail="the last picture: the middle latent slab's measured colours" />
        </span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {levels.map((level) => <Tile key={level.key} lattice={lattice} sigma={level.sigma} settled={false} label={level.label} />)}
        <Tile lattice={lattice} sigma={0} settled label="the take" />
      </div>
    </section>
  );
}
