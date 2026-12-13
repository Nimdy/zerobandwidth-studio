"use client";
import { cn } from "@/lib/utils";
import { Badge, Button, Heading, SectionLabel } from "@/components/ui/primitives";
import { directorTraceCompare, directorTraceNode, directorTracePath, type DirectorTurnTrace } from "@/lib/director/turn-trace";
import { BRAIN_STATE_WORDS, BRAIN_SURFACE_WORDS } from "@/lib/director/turn-trace-view";

/**
 * TWO TURNS SIDE BY SIDE, aspect by aspect (`directorTraceCompare`), from their recorded events only: the served build,
 * the branch, the route, the binding, the evidence cited, the model's input identity, the model, the checks, what was
 * delivered and the outcome. A row that differs is marked in words and colour; the two paths through the map are drawn
 * as strips with the nodes only one of them visited marked. Read-only: neither turn is re-run.
 */
function PathStrip({ trace, other, label }: { trace: DirectorTurnTrace; other: DirectorTurnTrace; label: string }) {
  const mine = directorTracePath(trace), theirs = new Set(directorTracePath(other));
  return (
    <div className="min-w-0">
      <SectionLabel>{label}</SectionLabel>
      <ol className="mt-1 flex flex-wrap gap-1" aria-label={`${label}: path`}>
        {mine.length ? mine.map(id => (
          <li key={id} data-brain-path-only={theirs.has(id) ? undefined : ""} className={cn("rounded-full border px-2 py-0.5 text-xs", theirs.has(id) ? "border-line text-muted" : "border-warm/60 text-warm")}>
            {directorTraceNode(id).title}{theirs.has(id) ? "" : " · only here"}
          </li>
        )) : <li className="text-sm text-muted">No path recorded.</li>}
      </ol>
    </div>
  );
}

export function BrainCompare({ a, b, onClose, onSwap }: { a: DirectorTurnTrace; b: DirectorTurnTrace; onClose: () => void; onSwap: () => void }) {
  const rows = directorTraceCompare(a, b);
  const differing = rows.filter(row => !row.same).length;
  const head = (trace: DirectorTurnTrace) => `${new Date(trace.startedAt).toLocaleString()} · ${BRAIN_SURFACE_WORDS[trace.surface]} · ${BRAIN_STATE_WORDS[trace.state].label}`;
  return (
    <section aria-labelledby="brain-compare-heading" className="min-w-0 space-y-3" data-brain-compare={differing}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading as="h2" id="brain-compare-heading">Compare two turns</Heading>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">{differing ? `${differing} of ${rows.length} aspects differ` : "Every aspect matches"}</span>
          <Button size="xs" variant="ghost" onClick={onSwap}>Swap sides</Button>
          <Button size="xs" variant="ghost" onClick={onClose}>Close comparison</Button>
        </div>
      </div>
      {(a.capture.source !== "live" || b.capture.source !== "live") && <p className="text-sm text-warm">At least one turn has no live capture: its binding and interpretation read “not captured”, which is a gap, not a difference in behaviour.</p>}
      {/* Below md each aspect stacks its two sides, so a phone never scrolls sideways; long ids and shas break anywhere. */}
      <div className="space-y-0.5 text-xs text-muted [overflow-wrap:anywhere] md:hidden">
        <p>{`A · ${head(a)}`}</p>
        <p>{`B · ${head(b)}`}</p>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="Aspects, A then B">
        {rows.map(row => (
          <li key={row.aspect} data-brain-compare-stack={row.aspect} className={cn("min-w-0 border-l-2 py-1 pl-2 text-sm", row.same ? "border-line" : "border-warm")}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-fg">{row.title}</span>
              {row.same ? <span className="text-xs text-muted">same</span> : <Badge tone="warm">differs</Badge>}
            </div>
            <p className={cn("mt-0.5 [overflow-wrap:anywhere]", row.same ? "text-muted" : "text-fg")}><span className="text-muted">A </span>{row.a}</p>
            <p className={cn("[overflow-wrap:anywhere]", row.same ? "text-muted" : "text-fg")}><span className="text-muted">B </span>{row.b}</p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th scope="col" className="w-32 py-1.5 pr-3 font-semibold">Aspect</th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">A <span className="font-normal">· {head(a)}</span></th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">B <span className="font-normal">· {head(b)}</span></th>
              <th scope="col" className="w-20 py-1.5 font-semibold"><span className="sr-only">Same or different</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.aspect} data-brain-compare-row={row.aspect} data-same={row.same ? "true" : "false"} className={cn("border-b border-line/50 align-top", !row.same && "bg-warm/5")}>
                <th scope="row" className="py-1.5 pr-3 font-medium text-fg">{row.title}</th>
                <td className={cn("py-1.5 pr-3 [overflow-wrap:anywhere]", row.same ? "text-muted" : "text-fg")}>{row.a}</td>
                <td className={cn("py-1.5 pr-3 [overflow-wrap:anywhere]", row.same ? "text-muted" : "text-fg")}>{row.b}</td>
                <td className="py-1.5">{row.same ? <span className="text-xs text-muted">same</span> : <Badge tone="warm">differs</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <PathStrip trace={a} other={b} label="A's path" />
        <PathStrip trace={b} other={a} label="B's path" />
      </div>
    </section>
  );
}
