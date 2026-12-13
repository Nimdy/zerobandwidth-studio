"use client";

import { useEffect, useState } from "react";
import { Badge, Spinner } from "@/components/ui/primitives";
import { listCharacters, setStoryboardSceneCast } from "@/lib/api-client";
import {
  storyboardSceneCast,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";
import type { Character } from "@/lib/projects/types";

/**
 * WHO IS IN THIS SCENE, said once for the whole band.
 *
 * It exists because name-matching alone is not reliable enough to plan a film
 * on. Measured 2026-08-27 across four generations of one concept explicitly
 * about a single performer: he was named in 5, 5, 2 and 7 panels of 9. The
 * model honours "most panels should feature them" somewhere between 22% and 78%
 * of the time, so a producer who wants a scene to be about somebody has to be
 * able to SAY so rather than hope the prose did.
 *
 * NOT HASHED, and therefore never refused mid-render: a scene cast changes no
 * sketch, because a panel draws whatever its own words describe. What it changes
 * is the cast of the Shots this band becomes, and their keyframe prompts -- and
 * neither exists until the board is built.
 */
export function StoryboardSceneCast({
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
  const [library, setLibrary] = useState<readonly Character[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void listCharacters()
      .then((characters: readonly Character[]) => { if (live) setLibrary(characters); })
      .catch(() => { if (live) setLibrary([]); });
    return () => { live = false; };
  }, []);

  const cast = storyboardSceneCast(board, sceneNumber);

  async function toggle(characterId: string) {
    setBusy(characterId);
    setError(null);
    try {
      const next = cast.includes(characterId)
        ? cast.filter((id) => id !== characterId)
        : [...cast, characterId];
      onBoardChanged(await setStoryboardSceneCast(projectId, sceneNumber, next));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not set the scene cast.");
    } finally {
      setBusy(null);
    }
  }

  /*
   * Nothing at all until the library has someone in it. A row of empty
   * affordances on every scene band of a board with no characters is noise.
   */
  if (!library || library.length === 0) return null;

  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="text-2xs text-muted">in this scene:</span>
      {library.map((character) => {
        const active = cast.includes(character.id);
        return (
          <button
            key={character.id}
            type="button"
            title={
              active
                ? `${character.name} is in every shot of this scene`
                : `Put ${character.name} in every shot of this scene`
            }
            disabled={busy !== null}
            onClick={() => void toggle(character.id)}
            className={`focusable rounded-full border px-2 py-0.5 text-2xs transition-colors disabled:opacity-50 ${
              active
                ? "border-accent bg-accent/15 text-fg"
                : "border-line text-muted hover:border-line-strong"
            }`}
          >
            {busy === character.id ? <Spinner /> : null} {character.name}
          </button>
        );
      })}
      {cast.length > 0 && (
        <Badge tone="muted">
          named in the keyframe when a panel&apos;s words do not
        </Badge>
      )}
      {error && <span className="text-2xs text-danger">{error}</span>}
    </span>
  );
}
