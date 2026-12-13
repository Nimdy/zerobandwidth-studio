"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { listLocationAngles } from "@/lib/api-client";
import type { LocationAngleReading } from "@/lib/projects/types";

/*
 * ONE READER FOR EVERY CARD THAT SHOWS A LOCATION'S VIEWS. The next-step card, the Director's panel and every location
 * views studio (References and Canvas › Locations) read the step and the views from here, so they read the same
 * readings and one can never say "Draw" while another says "Pick". Each location is read once at a time
 * (`GET /api/locations/[id]/angles`), and read again every five seconds only while its picture or one of its views is drawing or a
 * pick waits for the GPU to be free (the read is what applies a waiting pick, 2026-11-18). Reading changes nothing else.
 */
const readings = new Map<string, LocationAngleReading | null>();
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();
let snapshot: Readonly<Record<string, LocationAngleReading | null>> = {};

function publish() {
  snapshot = Object.fromEntries(readings);
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Read these locations' views again (after a draw or a pick), sharing a read already under way. */
export function refreshLocationAngles(ids: readonly string[]): Promise<void> {
  return Promise.all(ids.map((id) => {
    const running = inflight.get(id);
    if (running) return running;
    const next = listLocationAngles(id)
      .then((reading) => { readings.set(id, reading); }, () => { readings.set(id, null); })
      .finally(() => { inflight.delete(id); publish(); });
    inflight.set(id, next);
    return next;
  })).then(() => undefined);
}

/** A reading a write already returned (a pick answers with the location's whole reading): every reader sees it at once. */
export function setLocationAngleReading(id: string, reading: LocationAngleReading): void {
  readings.set(id, reading);
  publish();
}

/** Something on this location is still moving: a drawing in the queue or on the GPU, or a pick waiting for the GPU. */
export function locationAnglesMoving(reading: LocationAngleReading | null | undefined): boolean {
  if (!reading) return false;
  /* The location's own picture on its way: the reading changes when it lands, and the views can then be drawn. */
  if (reading.picture?.drawing) return true;
  if ((reading.pendingPicks ?? 0) + (reading.pendingUnpicks ?? 0) > 0) return true;
  if ((reading.drawings ?? []).some((drawing) => drawing.status === "drawing")) return true;
  return (reading.angles ?? []).some((slot) => slot.drawing || slot.candidates.some((candidate) => candidate.status === "drawing"));
}

/** These locations' angle readings, or null until every one has been read once. An empty list reads as nothing to read. */
export function useLocationAngleReadings(ids: readonly string[]): Readonly<Record<string, LocationAngleReading | null>> | null {
  const key = [...ids].sort().join(",");
  const all = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  useEffect(() => { if (key) void refreshLocationAngles(key.split(",")); }, [key]);
  const moving = !!key && key.split(",").some((id) => locationAnglesMoving(all[id]));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void refreshLocationAngles(key.split(",")), 5000);
    return () => clearInterval(timer);
  }, [moving, key]);
  return useMemo(() => {
    if (!key) return {};
    const wanted = key.split(",");
    return wanted.every((id) => Object.hasOwn(all, id)) ? Object.fromEntries(wanted.map((id) => [id, all[id]])) : null;
  }, [all, key]);
}
