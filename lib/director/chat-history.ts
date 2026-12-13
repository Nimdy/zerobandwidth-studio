export interface PersistedHeaderChatRow {
  kind: string;
  projectId: string | null;
  title: string;
  thought: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedHeaderChatTurn {
  role: "user" | "director";
  text: string;
}

/**
 * Rehydrate only the header conversation for the exact visible scope.
 * Project overview reads intentionally include global system findings, so
 * filtering by kind alone would leak global or another project's chat into the
 * transcript. `null` means the global header conversation and nothing else.
 */
export function persistedHeaderChat(
  rows: PersistedHeaderChatRow[],
  projectId: string | null,
): PersistedHeaderChatTurn[] {
  /*
   * BOTH KIND PAIRS, because a scoped turn is now written as a project chat
   * turn so the brain can read it back.
   *
   * The header chat used to write `chat-*` with `project_id: null` and no
   * `action_json`, and `askBrainDirector` reads the transcript through
   * `readDirectorMessages`, which matches on project id and builds messages
   * from `action_json`. So every turn reached the brain with an empty history.
   * Scoped turns now go through `appendDirectorMessage`, the one writer of a
   * project chat turn -- and this reader has to follow, or the transcript the
   * producer can SEE would empty out the moment the brain could finally read it.
   *
   * The scope filter is unchanged and still load-bearing: project overview
   * reads deliberately include global system findings, so filtering by kind
   * alone would leak another project's chat into this one.
   */
  const USER_KINDS = new Set(["chat-user", "project-chat-user"]);
  const DIRECTOR_KINDS = new Set(["chat-director", "project-chat-director"]);
  return rows
    .filter(
      (row) =>
        row.projectId === projectId
        && (USER_KINDS.has(row.kind) || DIRECTOR_KINDS.has(row.kind)),
    )
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((row) => ({
      role: USER_KINDS.has(row.kind) ? "user" : "director",
      text: row.thought?.trim() || row.title,
    }));
}
