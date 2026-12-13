import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { persistedHeaderChat } from "@/lib/director/chat-history";

const row = (kind, projectId, createdAt, title, thought = null, updatedAt = createdAt) => ({
  kind,
  projectId,
  createdAt,
  updatedAt,
  title,
  thought,
});

test("header chat is exact-scope, chronological, and restores full persisted text", () => {
  const rows = [
    row("chat-director", "p1", "2026-07-13T00:00:04.000Z", "truncated", "full p1 answer", "2026-07-13T00:00:09.000Z"),
    row("chat-user", null, "2026-07-13T00:00:01.000Z", "global question"),
    row("chat-user", "p2", "2026-07-13T00:00:02.000Z", "p2 question"),
    row("finding", "p1", "2026-07-13T00:00:03.000Z", "not chat"),
    row("chat-user", "p1", "2026-07-13T00:00:03.000Z", "p1 question", null, "2026-07-13T00:00:10.000Z"),
    row("chat-director", null, "2026-07-13T00:00:05.000Z", "global answer"),
  ];

  assert.deepEqual(persistedHeaderChat(rows, "p1"), [
    { role: "user", text: "p1 question" },
    { role: "director", text: "full p1 answer" },
  ]);
  assert.deepEqual(persistedHeaderChat(rows, null), [
    { role: "user", text: "global question" },
    { role: "director", text: "global answer" },
  ]);
});

/**
 * A SCOPED TURN IS A PROJECT CHAT TURN, AND THE TRANSCRIPT MUST STILL SHOW IT.
 *
 * The header chat wrote kind `chat-*` with `project_id: null` and no
 * `action_json`. `askBrainDirector` reads the transcript through
 * `readDirectorMessages`, which matches on project id and builds every message
 * from `action_json` -- so the header chat's own turns were invisible to the
 * brain on BOTH counts, and every turn arrived with an empty history. Confirmed
 * against the real ledger: five rows of each kind pair on disk, none of the
 * header ones readable.
 *
 * A turn with a project now goes through `appendDirectorMessage`, the one
 * writer of a project chat turn. This reader had to follow, or the transcript
 * the producer can SEE would have emptied out at the exact moment the brain
 * could finally read it.
 *
 * Verified live afterwards: told the codeword HALYARD in one turn, the next
 * turn answered "The codeword you gave was HALYARD."
 */
test("both kind pairs render in the transcript, in one conversation", () => {
  const rows = [
    row("chat-user", "p1", "2026-08-30T00:00:01.000Z", "before the change"),
    row("chat-director", "p1", "2026-08-30T00:00:02.000Z", "old answer"),
    row("project-chat-user", "p1", "2026-08-30T00:00:03.000Z", "after the change"),
    row("project-chat-director", "p1", "2026-08-30T00:00:04.000Z", "new answer"),
  ];
  assert.deepEqual(persistedHeaderChat(rows, "p1"), [
    { role: "user", text: "before the change" },
    { role: "director", text: "old answer" },
    { role: "user", text: "after the change" },
    { role: "director", text: "new answer" },
  ]);
});

test("the scope filter still holds, so a project chat cannot leak into another", () => {
  /*
   * Unchanged and still load-bearing: project overview reads deliberately
   * include global system findings, so filtering by KIND alone would put
   * another project's conversation on screen.
   */
  const rows = [
    row("project-chat-user", "p1", "2026-08-30T00:00:01.000Z", "mine"),
    row("project-chat-user", "p2", "2026-08-30T00:00:02.000Z", "someone else's"),
    row("project-chat-user", null, "2026-08-30T00:00:03.000Z", "the global one"),
  ];
  assert.deepEqual(persistedHeaderChat(rows, "p1"), [{ role: "user", text: "mine" }]);
  assert.deepEqual(persistedHeaderChat(rows, null), [{ role: "user", text: "the global one" }]);
});

test("the chat route writes a scoped turn through the project-chat writer", () => {
  /*
   * A source check, because the alternative is a live GPU-free round trip this
   * suite cannot do. It asserts what MUST be present (rule 8): the route calls
   * the one writer, and the raw `chat-user` ledger call survives only as the
   * unscoped fallback.
   */
  const route = readFileSync(
    new URL("../app/api/director/chat/route.ts", import.meta.url), "utf8",
  );
  assert.match(route, /appendDirectorMessage\(/, "a scoped turn goes through the project writer");
  assert.match(
    route, /if \(projectId\) \{[\s\S]{0,400}?appendDirectorMessage/,
    "and only when there is a project to scope it to",
  );
});
