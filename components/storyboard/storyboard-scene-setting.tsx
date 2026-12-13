"use client";

import { useEffect, useState } from "react";
import { Button, CONTROL_SURFACE } from "@/components/ui/primitives";
import { setStoryboardSceneSetting } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  STORYBOARD_SCENE_SETTING_MAX_CHARS,
  storyboardSceneSetting,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";

/**
 * WHERE THIS SCENE IS, said once for the whole band (#58).
 *
 * The other half of the scene band header. `StoryboardSceneCast` says who is
 * in the scene; this says where it is, as prompt words a producer types once
 * instead of into every panel. It is words and never a location id: #57 deleted
 * id binding on purpose, and continuity comes from the same words reaching
 * every prompt -- which is exactly what composing one field into a band buys.
 *
 * HASHED, unlike the cast. The setting composes into every panel's sketch
 * prompt and, at Build, its keyframe prompt, so saving it changes what those
 * sketches show. The header says so before the producer commits ("changes N
 * sketches"), and the server refuses the save with the panels named while one
 * of them is sketching. Clearing the field is the undo: an empty setting
 * composes the exact bytes the band composed before it had one.
 *
 * NOTHING HERE RENDERS. It writes one board field and the stale marks follow
 * from the read-time SHA comparison the board route already does.
 */
export function StoryboardSceneSetting({
  projectId,
  board,
  sceneNumber,
  onBoardChanged,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  sceneNumber: number;
  onBoardChanged: (board: StoryboardBoardV1) => void;
}) {
  const stored = storyboardSceneSetting(board, sceneNumber);
  const [draft, setDraft] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Resync when the board changes underneath -- another band's save, a reload. */
  useEffect(() => { setDraft(stored); }, [stored]);

  const panels = board.panels.filter((panel) => panel.sceneNumber === sceneNumber);
  const sketched = panels.filter((panel) => panel.art).length;
  const dirty = draft.trim() !== stored;

  async function save(text: string) {
    setBusy(true);
    setError(null);
    try {
      onBoardChanged(await setStoryboardSceneSetting(projectId, sceneNumber, text));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the setting.");
    } finally {
      setBusy(false);
    }
  }

  const inputId = `storyboard-scene-setting-${sceneNumber}`;
  return (
    <div className="flex flex-wrap items-center gap-2 text-meta">
      <label
        htmlFor={inputId}
        className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted"
      >
        Setting
      </label>
      <input
        id={inputId}
        type="text"
        value={draft}
        maxLength={STORYBOARD_SCENE_SETTING_MAX_CHARS}
        disabled={busy}
        placeholder="Where this scene is — words every panel's sketch and keyframe get"
        onChange={(event) => setDraft(event.target.value)}
        className={cn(CONTROL_SURFACE, "min-w-[240px] flex-1 px-2 py-1 text-meta text-fg placeholder:text-muted disabled:opacity-60")}
      />
      <Button variant="ghost" disabled={busy || !dirty} onClick={() => void save(draft)}>
        {`Apply to ${panels.length} panel${panels.length === 1 ? "" : "s"}`}
      </Button>
      {stored && (
        <Button variant="ghost" disabled={busy} onClick={() => void save("")}>
          Clear
        </Button>
      )}
      <span className="text-muted">
        {dirty && sketched > 0
          ? `changes ${sketched} sketch${sketched === 1 ? "" : "es"} — they redraw on request`
          : stored
            ? "composed into every panel's sketch and keyframe prompt"
            : ""}
      </span>
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}
