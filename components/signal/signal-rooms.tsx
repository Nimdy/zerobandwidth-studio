"use client";

import { SignalLab } from "@/components/signal/signal-lab";

/**
 * Signal's workspace.
 *
 * This used to be a two-room switcher (#27): Studio — the GUI-native
 * deterministic engine — and a Live Code Room running TidalCycles/SuperDirt
 * through a Haskell `ghci` supervisor on :8092.
 *
 * The Live Code Room was deleted on 2026-08-19. Tidal is out: the music
 * subsystem is being redesigned and nothing in the new shape routes through
 * TidalCycles, so the room, its lab, its drop engine, its stage engine, its
 * terminal visualiser, its learn panel, the `ghc-pkg` capability bridge and the
 * eight `/api/signal/live/*` routes were all removed — 6,417 lines whose only
 * entry point was the tab beside this one.
 *
 * Studio is untouched and was never coupled to it: `SignalLab`'s import closure
 * shares nothing with the deleted room except `lib/api-client.ts` and the UI
 * primitives.
 *
 * The switcher itself is gone rather than left with one tab, because a control
 * that offers a single choice is a control that has stopped being one.
 */
export function SignalRooms() {
  return <SignalLab />;
}
