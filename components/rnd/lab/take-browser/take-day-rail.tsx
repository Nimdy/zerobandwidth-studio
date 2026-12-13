"use client";

import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { cn } from "@/lib/utils";
import type { LabTakeDayTick } from "@/lib/lab/lab-take-layout";

/**
 * THE DAY RAIL: a 32 px column beside the grid with a tick per day section at
 * its share of the whole result's height, the month named where it changes,
 * and the day the view is in lit. A click (or ↑ ↓ PgUp PgDn Home End on it)
 * jumps to a day's first take. A slider to assistive tech: its value is the
 * day, said as "27 Sep 2026 · 64 takes". Dragging is not offered yet.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function labDayText(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month - 1] ?? "?"} ${year}`;
}

export function LabTakeDayRail({
  ticks,
  current,
  onJump,
  className,
}: {
  ticks: readonly LabTakeDayTick[];
  current: number;
  onJump: (section: number) => void;
  className?: string;
}) {
  if (!ticks.length) return <div aria-hidden className={cn("w-8 shrink-0", className)} />;
  const at = ticks[Math.max(0, Math.min(ticks.length - 1, current))];
  const pick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientY - box.top) / Math.max(1, box.height);
    let best = 0;
    for (let index = 0; index < ticks.length; index += 1) if (ticks[index].position <= share) best = index;
    onJump(ticks[best].section);
  };
  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, PageDown: 5, ArrowUp: -1, ArrowLeft: -1, PageUp: -5 };
    let next: number | null = null;
    if (event.key in moves) next = current + moves[event.key];
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = ticks.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onJump(ticks[Math.max(0, Math.min(ticks.length - 1, next))].section);
  };
  let lastMonth = "";
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Days"
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={ticks.length}
      aria-valuenow={current + 1}
      aria-valuetext={`${labDayText(at.day)} · ${at.count} take${at.count === 1 ? "" : "s"}`}
      onClick={pick}
      onKeyDown={key}
      className={cn("focusable relative w-8 shrink-0 cursor-pointer select-none rounded-md border border-line/60 bg-bg", className)}
    >
      {ticks.map((tick, index) => {
        const month = tick.day.slice(0, 7);
        const label = month !== lastMonth ? MONTHS[Number(tick.day.slice(5, 7)) - 1] : null;
        lastMonth = month;
        return (
          /* A tick in the rail's last few percent draws its month above its line, inside the rail. */
          <span key={tick.day} aria-hidden className={cn("absolute inset-x-0", tick.position > 0.94 && "flex -translate-y-full flex-col-reverse")} style={{ top: `${tick.position * 100}%` }}>
            <span className={cn("block h-px", index === current ? "mx-0.5 h-0.5 bg-accent" : "mx-2 bg-line-strong/70")} />
            {label && <span className="block text-center text-3xs uppercase leading-3 text-muted">{label}</span>}
          </span>
        );
      })}
    </div>
  );
}
