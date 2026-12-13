"use client";

import { useEffect, useState } from "react";
import { fetchDirectorConversation, fetchDirectorConversationExecution, pollDirectorConversation, postDirectorConversation, subscribeDirectorConversation, type DirectorHeldReading } from "@/lib/api-client";
import type { DirectorConversationMessage, DirectorConversationPostInput, DirectorConversationSnapshot } from "@/lib/director/conversation-types";
import { carryDirectorMediaEvidence, directorReadingOmitsEvidence } from "@/lib/director/media-evidence-carry";
import type { Project } from "@/lib/projects/types";

interface Reading {
  readonly snapshot: DirectorConversationSnapshot | null;
  readonly current: boolean;
  readonly error: string | null;
  readonly connection: "connected" | "reconnecting";
  readonly pending: { readonly input: DirectorConversationPostInput; readonly startedAt: number; readonly failed: boolean } | null;
  readonly submission: { readonly requestId: string; readonly userMessageId: string | null; readonly assistantMessageId: string | null } | null;
  readonly project: Project | null;
  /**
   * THE PLANNING PANELS DO NOT WAIT FOR THE MEDIA BYTES (UI review, 2026-12-12). The first reading is exact: it hashes every
   * still and clip (The Last Relay: 6.6 MB in 2.3 s idle, 10-30 s under load, while Look and References stayed empty).
   * Until it lands, one polled reading (`?mediaEvidence=omit`: 2.3 MB in 0.24 s) is held here for the panels that read only
   * planning (artifacts, the question, proof authorizations, the look binding). It is never `snapshot`: no media
   * evidence or quality review is shown from it, and every command still binds on the server. Cleared once `snapshot` is read.
   */
  readonly early: DirectorConversationSnapshot | null;
}
interface Store {
  readonly projectId: string;
  reading: Reading;
  readonly listeners: Set<() => void>;
  watchers: number;
  epoch: number;
  readRevision: number;
  read: Promise<void> | null;
  again: boolean;
  timer: ReturnType<typeof setInterval> | null;
  close: (() => void) | null;
  /** The last reading whose media evidence was read from the bytes; polled readings carry it while its key holds. */
  exact: DirectorConversationSnapshot | null;
  /** The last polled reading as the server sent it, before any carry: the next poll asks only for what changed since. */
  held: DirectorHeldReading | null;
  /** The early planning reading in flight (`Reading.early`), so two planning panels ask for it once. */
  earlyRead: Promise<void> | null;
}
const stores = new Map<string, Store>();
let requestSequence = 0;

/** Plain HTTP on the Studio LAN lacks randomUUID; this key is identity, not an authorization secret. */
export function directorConversationRequestId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID()
    : `director-${Date.now().toString(36)}-${++requestSequence}-${Math.random().toString(36).slice(2)}`;
}

function storeFor(projectId: string): Store {
  let store = stores.get(projectId);
  if (!store) {
    store = { projectId, reading: { snapshot: null, current: false, error: null, connection: "reconnecting", pending: null, submission: null, project: null, early: null },
      listeners: new Set(), watchers: 0, epoch: 0, readRevision: 0, read: null, again: false, timer: null, close: null, exact: null, held: null, earlyRead: null };
    stores.set(projectId, store);
  }
  return store;
}
function update(store: Store, change: Partial<Reading>) {
  store.reading = { ...store.reading, ...change };
  for (const listener of store.listeners) listener();
}
/** A late observation must not replace a newer canonical Editor or project reading. */
export function directorProjectObservationIsCurrent(incoming: Project, current: Project | null | undefined): boolean {
  if (!current) return true;
  if (incoming.id !== current.id) return false;
  const incomingRevision = incoming.editor?.revision ?? 0, currentRevision = current.editor?.revision ?? 0;
  if (incomingRevision !== currentRevision) return incomingRevision > currentRevision;
  const incomingTime = Date.parse(incoming.updatedAt), currentTime = Date.parse(current.updatedAt);
  return !Number.isFinite(incomingTime) || !Number.isFinite(currentTime) || incomingTime >= currentTime;
}
/**
 * Strictly newer than the page's copy: a later editor revision, or the same revision written later. The panel applies
 * only these, because a copy with the page's own timestamp brings nothing new and can only roll back what the page
 * learned since (a running still read back as "queued", owner 2026-11-19).
 */
export function directorProjectObservationIsNewer(incoming: Project, current: Project | null | undefined): boolean {
  if (!current) return true;
  if (incoming.id !== current.id) return false;
  const incomingRevision = incoming.editor?.revision ?? 0, currentRevision = current.editor?.revision ?? 0;
  if (incomingRevision !== currentRevision) return incomingRevision > currentRevision;
  const incomingTime = Date.parse(incoming.updatedAt), currentTime = Date.parse(current.updatedAt);
  return !Number.isFinite(incomingTime) || !Number.isFinite(currentTime) || incomingTime > currentTime;
}
/** Durable identity is the merge key; reconnects never append another completion bubble. */
export function mergeDirectorMessages(previous: readonly DirectorConversationMessage[], incoming: readonly DirectorConversationMessage[]): DirectorConversationMessage[] {
  const rows = new Map(previous.map(message => [message.id, message]));
  for (const message of incoming) rows.set(message.id, message);
  return [...rows.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}
function applySnapshot(store: Store, snapshot: DirectorConversationSnapshot, change: Partial<Reading> = {}) {
  const execution=snapshot.state.execution,pending=store.reading.pending;
  if (pending?.failed && execution && execution.requestId===pending.input.requestId && execution.userMessageId && snapshot.messages.some(row=>row.id===execution.userMessageId)) {
    change={pending:null,error:null,submission:{requestId:execution.requestId,userMessageId:execution.userMessageId,assistantMessageId:execution.assistantMessageId},...change};
  }
  const currentIds = new Set(snapshot.messages.map(message => message.id));
  const previous = (store.reading.snapshot?.messages ?? []).map(message => currentIds.has(message.id) || !message.conversation ? message
    : { ...message, conversation: { ...message.conversation, historical: true } });
  const project = snapshot.project?.id === store.projectId && directorProjectObservationIsCurrent(snapshot.project, store.reading.project) ? snapshot.project : null;
  update(store, { snapshot: { ...snapshot, messages: mergeDirectorMessages(previous, snapshot.messages) }, current: true, error: null, early: null,
    ...(project ? { project } : {}), ...change });
}
async function refresh(store: Store, invalidated = true): Promise<void> {
  if (store.read) {
    // A timer is only a fallback observation. Actual invalidations retain one
    // follow-up read, without turning every slow poll into another full read.
    if (invalidated) store.again = true;
    return store.read;
  }
  const epoch = store.epoch;
  const revision = store.readRevision;
  // An invalidation (activation, stream open, receipt, command, Refresh) reads the media bytes exactly. The timer only
  // polls: it hashes nothing and carries the last exact reading while the evidence key holds (2026-11-19: each exact
  // read of a built Film took 25-31 s, and back-to-back timer reads kept the server hashing the whole time).
  const polled = !invalidated && store.exact !== null;
  store.read = (async () => {
    try {
      // While a command is pending a poll shows only its progress, so it reads only that (Director defect 6).
      if (polled && store.reading.pending && !store.reading.pending.failed && store.reading.snapshot) {
        const execution = await fetchDirectorConversationExecution(store.projectId);
        const current = store.reading.snapshot;
        if (store.epoch === epoch && store.readRevision === revision && store.reading.pending && !store.reading.pending.failed && current)
          update(store, { snapshot: { ...current, state: { ...current.state, execution } } });
        return;
      }
      let fetched: DirectorConversationSnapshot;
      if (polled) { const poll = await pollDirectorConversation(store.projectId, store.held); store.held = poll.held; fetched = poll.reading; }
      else fetched = await fetchDirectorConversation(store.projectId);
      let snapshot = fetched;
      // A poll names saved quality reviews instead of sending their reports; only a carry may complete it for display.
      if (directorReadingOmitsEvidence(fetched)) {
        const carried = carryDirectorMediaEvidence(fetched, store.exact);
        // Something the evidence depends on changed: keep what is shown and read exactly before showing anything newer.
        if (!carried.complete) { if (store.epoch === epoch) store.again = true; return; }
        snapshot = carried.snapshot;
      }
      // A pre-acknowledgement read cannot replace the command's newer result,
      // or show its canonical user turn alongside the still-pending copy.
      if (store.epoch === epoch && store.readRevision === revision) {
        if (snapshot === fetched && fetched.state.retrieval) store.exact = fetched;
        if (store.reading.pending && !store.reading.pending.failed) {
          // Keep the optimistic artist turn unique, while reading real request progress.
          const current=store.reading.snapshot ?? snapshot;
          update(store,{snapshot:{...current,state:{...current.state,execution:snapshot.state.execution}}});
        } else applySnapshot(store, snapshot);
      }
    } catch (error) {
      if (store.epoch === epoch && store.readRevision === revision && !(store.reading.pending && !store.reading.pending.failed)) update(store, { current: false, error: error instanceof Error ? error.message : "The project conversation could not be read." });
    } finally {
      store.read = null;
      const again = store.again; store.again = false;
      if (again && store.watchers > 0) void refresh(store);
    }
  })();
  return store.read;
}
/** One polled reading for the planning panels while the first exact one is read (see `Reading.early`). */
function readEarly(store: Store): void {
  if (store.reading.snapshot || store.reading.early || store.earlyRead || store.watchers === 0) return;
  const epoch = store.epoch;
  store.earlyRead = (async () => {
    try {
      const early = await fetchDirectorConversation(store.projectId, { mediaEvidence: "omit" });
      if (store.epoch === epoch && !store.reading.snapshot) update(store, { early });
    } catch { /* the exact reading still comes, and says its own error */ }
    finally { store.earlyRead = null; }
  })();
}
function watch(store: Store): () => void {
  store.watchers++;
  if (store.watchers === 1) {
    store.epoch++;
    update(store, { current: false, connection: "reconnecting" });
    void refresh(store);
    if (typeof EventSource !== "undefined") store.close = subscribeDirectorConversation(store.projectId, {
      onChange: () => { void refresh(store); },
      onConnection: connection => update(store, { connection }),
    });
    store.timer = setInterval(() => { void refresh(store, false); }, 5_000);
  }
  return () => {
    if (--store.watchers > 0) return;
    store.epoch++; store.close?.(); store.close = null;
    if (store.timer !== null) clearInterval(store.timer);
    store.timer = null; store.again = false;
  };
}
async function submit(store: Store, input: DirectorConversationPostInput, retryModel = false): Promise<Project | null> {
  if (store.reading.pending && !store.reading.pending.failed) return null;
  const submitted = { ...input, requestId: input.requestId ?? directorConversationRequestId() };
  const retryRequested=retryModel || submitted.retry===true;
  delete submitted.retry;
  const payload={...submitted,...(retryRequested ? {retry:true} : {})};
  const pending = { input: payload, startedAt: Date.now(), failed: false };
  const execution=store.reading.snapshot?.state.execution;
  store.readRevision++;
  update(store, { pending, submission: { requestId: submitted.requestId, userMessageId:retryRequested ? execution?.userMessageId ?? null : null, assistantMessageId: null }, error: null });
  try {
    const response = await postDirectorConversation(store.projectId, payload);
    const snapshot = response.conversation ?? store.reading.snapshot;
    // A command's own reading is exact (the server re-reads every byte it binds); later polls may carry it.
    if (response.conversation?.state.retrieval && !response.conversation.state.retrieval.mediaEvidence) store.exact = response.conversation;
    const acknowledged: Partial<Reading> = { pending: null,
      submission: { requestId: submitted.requestId, userMessageId: response.userMessage.id, assistantMessageId: response.assistantMessage.id },
      ...(response.project?.id === store.projectId ? { project: response.project } : {}) };
    store.readRevision++;
    if (snapshot) applySnapshot(store, { ...snapshot, messages: mergeDirectorMessages(snapshot.messages, [response.userMessage, response.assistantMessage]) }, acknowledged);
    else update(store, acknowledged);
    await refresh(store);
    return response.project ?? null;
  } catch (error) {
    store.readRevision++;
    update(store, { pending: { ...pending, failed: true }, current: false, error: error instanceof Error ? error.message : "The message did not reach the Director." });
    return null;
  }
}

/** One read subscription shared by sidebar, expanded Director and project Operations entry. */
/**
 * `planning`: this consumer reads only planning (Look, References, the Director header), so while the first exact reading
 * is on its way it may read `early` (`Reading.early`). Every other consumer is unchanged: one exact reading, then polls.
 */
export function useDirectorConversation(projectId: string, enabled = true, options: { readonly planning?: boolean } = {}) {
  const store = storeFor(projectId);
  const [observed, setObserved] = useState<{ projectId: string; reading: Reading }>(() => ({ projectId, reading: store.reading }));
  useEffect(() => {
    const listener = () => setObserved({ projectId, reading: store.reading });
    store.listeners.add(listener);
    listener();
    return () => { store.listeners.delete(listener); };
  }, [projectId, store]);
  // A hidden mounted conversation keeps its transcript and command results,
  // while only enabled consumers own the shared read subscription.
  useEffect(() => enabled ? watch(store) : undefined, [enabled, projectId, store]);
  useEffect(() => { if (enabled && options.planning) readEarly(store); }, [enabled, options.planning, projectId, store]);
  const reading = observed.projectId === projectId ? observed.reading : store.reading;
  const execution=reading.snapshot?.state.execution ?? null;
  const retryableModel=execution?.phase === "failed" && execution.retryable;
  return { ...reading, current: reading.current && (!enabled || store.watchers > 0), execution, canRetry:!!reading.pending?.failed || !!retryableModel, refresh: () => refresh(store),
    send: (input: DirectorConversationPostInput) => submit(store, input),
    retry: () => {
      if (store.reading.pending?.failed) return submit(store,store.reading.pending.input);
      const failed=store.reading.snapshot?.state.execution;
      return failed?.phase === "failed" && failed.retryable ? submit(store,failed.input,true) : Promise.resolve(null);
    } };
}
