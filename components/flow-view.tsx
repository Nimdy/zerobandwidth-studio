"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, PANEL_2, WELL } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  CATEGORY_LABEL,
  type FlowGraph,
  type NodeCategory,
} from "@/lib/comfy/graph";

const NODE_W = 194;
const NODE_H = 104;
const COL_GAP = 46;
const ROW_GAP = 22;
const PAD = 20;
const COL_W = NODE_W + COL_GAP;
const ROW_H = NODE_H + ROW_GAP;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 1.5;

// Routing-trace colours: amber feeds INTO the selected node, cyan flows OUT.
const EDGE_BASE = "#17345a";
const EDGE_IN = "#f7c778";
const EDGE_OUT = "#25e0ff";

const COLOR: Record<NodeCategory, string> = {
  load: "#f7c778",
  cond: "#00c8ff",
  sample: "#7b5cff",
  latent: "#2cefc7",
  decode: "#2e7bff",
  output: "#d85cff",
  param: "#8ba4c9",
  image: "#f7f9ff",
  audio: "#ff4f8b",
  other: "#8ba4c9",
};

type NodeState = "normal" | "selected" | "up" | "down" | "dim";

export function FlowView({ graph }: { graph: FlowGraph }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  // Grab-to-pan state. `moved` distinguishes a drag (pan) from a click (select).
  const pan = useRef({ down: false, moved: false, startX: 0, startY: 0, sl: 0, st: 0 });

  const onPanDown = useCallback((e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    pan.current = {
      down: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      sl: el.scrollLeft,
      st: el.scrollTop,
    };
  }, []);

  const onPanMove = useCallback((e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || !pan.current.down) return;
    const dx = e.clientX - pan.current.startX;
    const dy = e.clientY - pan.current.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      pan.current.moved = true;
      el.style.cursor = "grabbing";
    }
    el.scrollLeft = pan.current.sl - dx;
    el.scrollTop = pan.current.st - dy;
  }, []);

  const onPanUp = useCallback(() => {
    const el = scrollRef.current;
    pan.current.down = false;
    if (el) el.style.cursor = "";
  }, []);

  const { placed, width, height, usedCategories } = useMemo(() => {
    const rowsPerLayer = new Map<number, number>();
    for (const n of graph.nodes) {
      rowsPerLayer.set(n.layer, Math.max(rowsPerLayer.get(n.layer) ?? 0, n.row + 1));
    }
    const placed = new Map(
      graph.nodes.map((n) => [
        n.id,
        { node: n, x: PAD + n.layer * COL_W, y: PAD + n.row * ROW_H },
      ]),
    );
    const maxRows = Math.max(1, ...rowsPerLayer.values());
    const cats = new Set<NodeCategory>(graph.nodes.map((n) => n.category));
    return {
      placed,
      width: PAD * 2 + graph.layerCount * COL_W,
      height: PAD * 2 + maxRows * ROW_H,
      usedCategories: [...cats],
    };
  }, [graph]);

  // Direct neighbours of the selected node (what feeds it / what it feeds).
  const conn = useMemo(() => {
    if (!selected) return null;
    const upstream = new Set<string>();
    const downstream = new Set<string>();
    for (const e of graph.edges) {
      if (e.to === selected) upstream.add(e.from);
      if (e.from === selected) downstream.add(e.to);
    }
    return { upstream, downstream };
  }, [graph, selected]);

  const nodeState = useCallback(
    (id: string): NodeState => {
      if (!selected || !conn) return "normal";
      if (id === selected) return "selected";
      if (conn.upstream.has(id)) return "up";
      if (conn.downstream.has(id)) return "down";
      return "dim";
    },
    [selected, conn],
  );

  // A new template loads → drop any trace so we don't highlight stale ids.
  useEffect(() => {
    setSelected(null);
  }, [graph]);

  const clamp = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const s = Math.min(el.clientWidth / width, el.clientHeight / height);
    setZoom(clamp(Math.min(1, s)));
  }, [width, height]);

  // Auto-fit whenever a new template graph loads.
  useEffect(() => {
    fit();
  }, [fit]);

  return (
    <div className="space-y-3">
      {/* legend + zoom controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-muted">
          {usedCategories.map((c) => (
            <span key={c} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: COLOR[c] }} />
              {CATEGORY_LABEL[c]}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="subtle" size="sm" onClick={() => setZoom((z) => clamp(z - 0.15))}>
            −
          </Button>
          <span className="w-12 text-center font-mono text-xs text-muted">
            {Math.round(zoom * 100)}%
          </span>
          <Button variant="subtle" size="sm" onClick={() => setZoom((z) => clamp(z + 0.15))}>
            +
          </Button>
          <Button variant="subtle" size="sm" onClick={fit}>
            Fit
          </Button>
          <Button variant="subtle" size="sm" onClick={() => setZoom(1)}>
            1:1
          </Button>
        </div>
      </div>

      {/* routing-trace hint / active state */}
      <div className="flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-meta">
        {selected ? (
          <>
            <span className="text-fg">
              Tracing <span className="font-mono text-accent">#{selected}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted">
              <span className="h-0.5 w-4 rounded" style={{ background: EDGE_IN }} /> feeds in
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted">
              <span className="h-0.5 w-4 rounded" style={{ background: EDGE_OUT }} /> flows out
            </span>
            <button
              type="button"
              className="focusable text-muted underline decoration-dotted underline-offset-2 hover:text-fg"
              onClick={() => setSelected(null)}
            >
              clear
            </button>
          </>
        ) : (
          <span className="text-muted/70">Click any node to trace its routing. It highlights what feeds in and what flows out.</span>
        )}
      </div>

      <div
        ref={scrollRef}
        className={cn(WELL, "h-[68vh] cursor-grab overflow-auto")}
        onPointerDown={onPanDown}
        onPointerMove={onPanMove}
        onPointerUp={onPanUp}
        onPointerLeave={onPanUp}
      >
        {/* sizer reflects scaled dimensions so scrollbars are correct */}
        <div style={{ width: width * zoom, height: height * zoom }}>
          {/* clicking empty canvas clears the trace */}
          <div
            className="relative"
            style={{
              width,
              height,
              transform: `scale(${zoom})`,
              transformOrigin: "top left",
            }}
            onClick={() => {
              if (pan.current.moved) return; // that was a pan, not a click
              setSelected(null);
            }}
          >
            {/* edges */}
            <svg
              className="absolute inset-0 pointer-events-none"
              width={width}
              height={height}
            >
              {/* base pass — dimmed while a node is being traced */}
              {graph.edges.map((e, i) => {
                const a = placed.get(e.from);
                const b = placed.get(e.to);
                if (!a || !b) return null;
                const dir = !selected
                  ? null
                  : e.from === selected
                    ? "out"
                    : e.to === selected
                      ? "in"
                      : null;
                if (dir) return null; // drawn bright in the top pass
                const x1 = a.x + NODE_W;
                const y1 = a.y + NODE_H / 2;
                const x2 = b.x;
                const y2 = b.y + NODE_H / 2;
                const mx = (x1 + x2) / 2;
                return (
                  <path
                    key={i}
                    d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={EDGE_BASE}
                    strokeWidth={1.5}
                    strokeOpacity={selected ? 0.18 : 1}
                  />
                );
              })}
              {/* highlight pass — connected edges, drawn on top with a glow */}
              {selected &&
                graph.edges.map((e, i) => {
                  const dir =
                    e.from === selected ? "out" : e.to === selected ? "in" : null;
                  if (!dir) return null;
                  const a = placed.get(e.from);
                  const b = placed.get(e.to);
                  if (!a || !b) return null;
                  const x1 = a.x + NODE_W;
                  const y1 = a.y + NODE_H / 2;
                  const x2 = b.x;
                  const y2 = b.y + NODE_H / 2;
                  const mx = (x1 + x2) / 2;
                  const c = dir === "in" ? EDGE_IN : EDGE_OUT;
                  return (
                    <g key={`hl-${i}`}>
                      <path
                        d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={c}
                        strokeWidth={2.75}
                        style={{ filter: `drop-shadow(0 0 4px ${c})` }}
                      />
                      {/*
                        WHICH SLOT the link feeds, on the selected node's edges
                        only. Labelling every edge in a forty-node graph is
                        unreadable; labelling the ones you just asked about is
                        the difference between "these connect" and "this is the
                        model, that is the latent". Drawn at the curve midpoint,
                        where the bezier is flattest.
                      */}
                      {e.inputKey && (
                        <text
                          x={mx}
                          y={(y1 + y2) / 2 - 5}
                          textAnchor="middle"
                          fontSize={10}
                          fontFamily="ui-monospace, monospace"
                          fill={c}
                          style={{ paintOrder: "stroke", stroke: "#060a18", strokeWidth: 3 }}
                        >
                          {e.inputKey}
                        </text>
                      )}
                    </g>
                  );
                })}
            </svg>

            {/* nodes */}
            {[...placed.values()].map(({ node, x, y }) => {
              const state = nodeState(node.id);
              const ring =
                state === "selected"
                  ? `0 0 0 2px #ffffff, 0 0 18px rgba(120,180,255,0.55)`
                  : state === "up"
                    ? `0 0 0 2px ${EDGE_IN}`
                    : state === "down"
                      ? `0 0 0 2px ${EDGE_OUT}`
                      : undefined;
              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  className={cn(PANEL_2, "focusable absolute cursor-pointer overflow-hidden shadow-sm transition-opacity")}
                  style={{
                    left: x,
                    top: y,
                    width: NODE_W,
                    height: NODE_H,
                    borderLeft: `3px solid ${COLOR[node.category]}`,
                    opacity: state === "dim" ? 0.22 : 1,
                    boxShadow: ring,
                    zIndex: state === "selected" ? 2 : state === "dim" ? 0 : 1,
                  }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (pan.current.moved) return; // drag-panned over the node, not a click
                    setSelected((s) => (s === node.id ? null : node.id));
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      setSelected((s) => (s === node.id ? null : node.id));
                    }
                  }}
                >
                  <div className="flex items-center justify-between gap-1 px-2 pt-1.5">
                    <span className="truncate text-xs font-medium text-fg" title={node.title}>
                      {node.title}
                    </span>
                    <span className="shrink-0 font-mono text-3xs text-muted">
                      #{node.id}
                    </span>
                  </div>
                  <div
                    className="truncate px-2 font-mono text-2xs"
                    style={{ color: COLOR[node.category] }}
                  >
                    {node.classType}
                  </div>
                  {/*
                    ALL of them, not the first three. A node's literals are its
                    actual settings — the seed, the steps, the cfg, the model
                    file — and truncating at three hid exactly the values
                    somebody opens this graph to check. The card scrolls rather
                    than growing, so the layout is unchanged.
                  */}
                  <div className="max-h-[46px] space-y-0.5 overflow-y-auto px-2 pt-1">
                    {node.literals.map((l) => (
                      <div
                        key={l.key}
                        className="truncate text-3xs text-muted"
                        title={`${l.key}: ${l.value}`}
                      >
                        <span className="text-muted/70">{l.key}</span>{" "}
                        <span className="text-fg/80">{l.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
