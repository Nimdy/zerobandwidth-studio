/**
 * THE BOARD NOTIFIES ITS PARENT FROM AN EVENT, NEVER FROM INSIDE A STATE UPDATER.
 *
 * `setBoard` resolved functional updates INSIDE `setLocalBoard((current) => ...)`
 * and called `onBoardChanged` there. React runs updater functions during the
 * next render, so the parent's `setProject` fired mid-render: "Cannot update a
 * component (ProjectWorkspace) while rendering a different component
 * (StoryboardBoard)", seen by the owner on 2026-09-02 the first time the
 * animatic's song control changed the project while a board update was
 * pending. The notification now happens in the caller's own turn, resolved
 * against a ref. This pins the shape, stripped of comments so the prose that
 * explains the bug cannot satisfy the check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("the board's setBoard resolves against a ref and notifies the parent outside React's updater", async () => {
  const source = stripComments(
    await fs.readFile(path.join(process.cwd(), "components/storyboard/storyboard-board.tsx"), "utf8"),
  );
  const setBoard = source.slice(source.indexOf("const setBoard = useCallback("), source.indexOf("[onBoardChanged],"));
  assert.ok(setBoard.length > 0, "setBoard must still be the one writer");
  assert.match(setBoard, /next\(boardRef\.current\)/, "a functional update resolves against the ref, synchronously");
  assert.match(setBoard, /setLocalBoard\(resolved\)/, "the state receives the resolved value, not an updater");
  assert.match(setBoard, /onBoardChanged\?\.\(resolved\)/, "and the parent is told, in the caller's own turn");
  assert.doesNotMatch(setBoard, /setLocalBoard\(\s*\(/, "no updater function: a parent setState inside one runs during render");
  assert.match(source, /boardRef\.current = localBoard;/, "the ref follows the state every render, so a resolve never reads a stale board");
});
