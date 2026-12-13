"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RIEMANN_API_VERSION, type ArtifactRef } from "@/lib/riemann/contracts";
import {
  buildDatasetRequest, buildRevisionRequest, generatorFamilies, parseArtifactPage, parseBenchReport, parseDataset, parseDatasetList, parseExperimentRevisionId,
  parseGenerators, parseRevision, parseServerArtifact,
  type DatasetRevisionView, type DatasetView, type ExperimentRequest, type FixtureGenerator, type FixtureRequest, type ProtocolExperimentRequest, type ReportView,
  type ServerArtifact, type SplitRule,
} from "@/lib/riemann/ui/bench";
import { parseLaneReport, unsupportedReportSchema, type LaneReportView } from "@/lib/riemann/ui/lane-report";
import { parseComputedAtlas, parseComputedLayers, type AtlasComputationRequest, type ComputedLayers, type ComputedZeros } from "@/lib/riemann/ui/atlas";
import { parseKeySpaceLayers, type KeySpaceLayers } from "@/lib/riemann/ui/key-space";
import type { TrialRecord } from "@/lib/riemann/benchmarks/trial";
import {
  LOADING_CAPABILITIES, buildUploadRequest, describeRun, errorText, mergeEvents, newIdempotencyKey, parseArtifactRef,
  parseCapabilities, parseEventPage, parseRunList, parseRunView, parseUploadId, unreadCapabilities, uploadLabel,
  type CapabilitiesView, type RunEvent, type RunRecord, type RunRequest,
} from "@/lib/riemann/ui/view-model";
import { parseIdentities, parseRecipient, parseRecipients, type IdentityView, type RecipientRequest, type RecipientView } from "@/lib/riemann/ui/envelope";
import type { LeanCheckRequest } from "@/lib/riemann/research/proof/lean-route";

/** Every computation a Lab view can admit through POST /api/riemann/computations: the Atlas's, and a Lean export check. */
export type LabComputationRequest = AtlasComputationRequest | LeanCheckRequest;

/**
 * THE RIEMANN LAB'S ONE CONNECTION TO ITS ROUTES. Mount reads capabilities, the run list and the server's source
 * artifacts only (GETs); fixture generators and datasets are read (GETs) once capabilities say they are offered, and
 * the atlas's computed layer (GET /api/riemann/atlas/computed) once the Overview asks for it. No
 * initial request starts a build, proof download, benchmark, model load or encryption (07 §1). Writes happen only from
 * the operator's own presses: an upload (POST /uploads then PUT the bytes), a fixture (POST /fixtures), a dataset and
 * its revision, an experiment and its run, a pack or restore admission (POST /runs), a public recipient (POST
 * /recipients), each admission under an Idempotency-Key kept with its frozen preview so a resend after a lost response
 * cannot admit twice, and a cancel. Identities are READ only (their nonsecret records); no page action registers one. A route this build's
 * server does not have yet (404) is a precise unavailable state, never a crash or invented data.
 *
 * A watched run is polled while active and stops polling when terminal. A lost connection keeps the run ID and
 * resumes reading events after the last sequence held; it never resubmits.
 */

const jsonHeaders = { "content-type": "application/json" } as const;
const POLL_MS = 1500;
const LIBRARY_KEY = "riemann-lab:session-uploads/v1";

interface Read { readonly ok: boolean; readonly status: number; readonly body: unknown }
async function read(response: Response): Promise<Read> {
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

function networkWords(error: unknown): string {
  return `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).`;
}

/** A file uploaded in this browser session: the identity the server returned and the label it was sent with. */
export type SessionUpload = ArtifactRef & { readonly label: string | null };

function sessionUpload(value: unknown): SessionUpload | null {
  const ref = parseArtifactRef(value);
  if (!ref) return null;
  const label = value && typeof value === "object" ? uploadLabel((value as { label?: unknown }).label) : null;
  return { ...ref, label };
}

function loadLibrary(): SessionUpload[] {
  try {
    const raw = globalThis.sessionStorage?.getItem(LIBRARY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.map(sessionUpload).filter((ref): ref is SessionUpload => ref !== null) : [];
  } catch { return []; }
}
function saveLibrary(list: readonly SessionUpload[]) {
  try { globalThis.sessionStorage?.setItem(LIBRARY_KEY, JSON.stringify(list)); } catch { /* a blocked store costs only this list */ }
}

export type UploadPhase = "idle" | "creating" | "sending" | "done" | "failed";
export interface UploadStatus {
  readonly phase: UploadPhase;
  readonly fileName: string | null;
  readonly message: string | null;
  readonly artifact: ArtifactRef | null;
  /** Why the file's name is not its label (the server refused it), when that happened. */
  readonly labelNote?: string | null;
}

export type RunsState = { readonly phase: "loading" } | { readonly phase: "ready"; readonly runs: RunRecord[] } | { readonly phase: "unreadable"; readonly reason: string };

export interface WatchedRun {
  readonly runId: string;
  readonly run: RunRecord | null;
  readonly events: RunEvent[];
  readonly connection: "reading" | "connected" | "lost" | "missing";
  readonly reason: string | null;
}

export interface SubmitStatus { readonly phase: "idle" | "submitting" | "failed"; readonly message: string | null }

/** A GET-backed list: loading, read, or unreadable with the route's words (`missing` when the route is not installed). */
export type Listing<T> =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly items: T[] }
  | { readonly phase: "unreadable"; readonly reason: string; readonly missing: boolean };

export interface ActionStatus<T> { readonly phase: "idle" | "working" | "done" | "failed"; readonly message: string | null; readonly result: T | null }
const IDLE = { phase: "idle", message: null, result: null } as const;

export type ReportState =
  | { readonly runId: string; readonly phase: "loading" }
  | { readonly runId: string; readonly phase: "ready"; readonly report: ReportView }
  | { readonly runId: string; readonly phase: "lane"; readonly lane: LaneReportView }
  | { readonly runId: string; readonly phase: "unreadable"; readonly reason: string };

/**
 * The atlas's computed layer: not asked for yet, being read, read (zeros may be null: nothing computed), or unreadable.
 * `layers` names the latest verified run of each instrument layer (domain, Hardy Z, prime counting), each null when
 * none has been computed on this host.
 */
export type ComputedState =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly zeros: ComputedZeros | null; readonly layers?: ComputedLayers; readonly keySpace?: KeySpaceLayers }
  | { readonly phase: "unreadable"; readonly reason: string; readonly missing: boolean };

export interface TrialPage { readonly items: unknown[]; readonly nextAfter: number | null; readonly error: string | null }

function unreadable(result: Read, what: string): { phase: "unreadable"; reason: string; missing: boolean } {
  const missing = result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body);
  return { phase: "unreadable", reason: missing ? `The ${what} route is not installed on this server (HTTP 404).` : errorText(result.body, result.status), missing };
}

/** A session upload as a library item: the identity the server returned and the name it was uploaded under. */
function sessionItem(ref: SessionUpload): ServerArtifact {
  return { artifactId: ref.artifactId, sha256: ref.sha256, byteLength: ref.byteLength, kind: ref.kind, owner: ref.owner, createdAt: null, label: ref.label, provenance: null };
}

export function useRiemannLab({ initialRun, onRunChosen }: { initialRun: string | null; onRunChosen: (runId: string | null) => void }) {
  const [capabilities, setCapabilities] = useState<CapabilitiesView>(LOADING_CAPABILITIES);
  const [runs, setRuns] = useState<RunsState>({ phase: "loading" });
  const [library, setLibrary] = useState<SessionUpload[]>([]);
  const [upload, setUpload] = useState<UploadStatus>({ phase: "idle", fileName: null, message: null, artifact: null });
  const [submit, setSubmit] = useState<SubmitStatus>({ phase: "idle", message: null });
  const [watched, setWatched] = useState<WatchedRun | null>(initialRun ? { runId: initialRun, run: null, events: [], connection: "reading", reason: null } : null);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);
  const [serverArtifacts, setServerArtifacts] = useState<Listing<ServerArtifact>>({ phase: "loading" });
  const [generators, setGenerators] = useState<Listing<FixtureGenerator>>({ phase: "idle" });
  const [datasets, setDatasets] = useState<Listing<DatasetView>>({ phase: "idle" });
  const [fixture, setFixture] = useState<ActionStatus<ServerArtifact>>(IDLE);
  const [datasetAction, setDatasetAction] = useState<ActionStatus<DatasetRevisionView>>(IDLE);
  const [experimentSubmit, setExperimentSubmit] = useState<ActionStatus<string>>(IDLE);
  const [report, setReport] = useState<ReportState | null>(null);
  const [recipients, setRecipients] = useState<Listing<RecipientView>>({ phase: "idle" });
  const [identities, setIdentities] = useState<Listing<IdentityView>>({ phase: "idle" });
  const [containers, setContainers] = useState<Listing<ServerArtifact>>({ phase: "idle" });
  const [computed, setComputed] = useState<ComputedState>({ phase: "idle" });
  const [computeSubmit, setComputeSubmit] = useState<ActionStatus<string>>(IDLE);
  /** Which computation kind the last Compute press asked for (so only that instrument shows its admission state). */
  const [computeKind, setComputeKind] = useState<LabComputationRequest["kind"] | null>(null);
  const computedAskedRef = useRef(false);
  const afterRef = useRef(0);

  const loadCapabilities = useCallback(async () => {
    try {
      const result = await read(await fetch("/api/riemann/capabilities", { cache: "no-store" }));
      if (result.ok) setCapabilities(parseCapabilities(result.body));
      else if (result.status === 403) setCapabilities(unreadCapabilities("refused", errorText(result.body, result.status)));
      else if (result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body)) setCapabilities(unreadCapabilities("unavailable", "The capabilities route is not installed on this server (HTTP 404)."));
      else setCapabilities(unreadCapabilities("unavailable", errorText(result.body, result.status)));
    } catch (error) {
      setCapabilities(unreadCapabilities("disconnected", networkWords(error)));
    }
  }, []);

  const loadRuns = useCallback(async () => {
    try {
      const result = await read(await fetch("/api/riemann/runs?limit=25", { cache: "no-store" }));
      setRuns(result.ok ? { phase: "ready", runs: parseRunList(result.body) } : { phase: "unreadable", reason: errorText(result.body, result.status) });
    } catch (error) {
      setRuns({ phase: "unreadable", reason: networkWords(error) });
    }
  }, []);

  const loadArtifacts = useCallback(async () => {
    try {
      const result = await read(await fetch("/api/riemann/artifacts?kind=opaque-source&limit=100", { cache: "no-store" }));
      setServerArtifacts(result.ok ? { phase: "ready", items: parseArtifactPage(result.body).items } : unreadable(result, "artifact list"));
    } catch (error) {
      setServerArtifacts({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  const loadGenerators = useCallback(async () => {
    setGenerators({ phase: "loading" });
    try {
      const result = await read(await fetch("/api/riemann/fixtures/generators", { cache: "no-store" }));
      setGenerators(result.ok ? { phase: "ready", items: parseGenerators(result.body) } : unreadable(result, "fixture generator"));
    } catch (error) {
      setGenerators({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  const loadDatasets = useCallback(async () => {
    setDatasets((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const result = await read(await fetch("/api/riemann/datasets", { cache: "no-store" }));
      setDatasets(result.ok ? { phase: "ready", items: parseDatasetList(result.body) } : unreadable(result, "dataset"));
    } catch (error) {
      setDatasets({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  /* Encrypted export: the public recipients and the NONSECRET identity records (never a key or an authorization). */
  const loadRecipients = useCallback(async () => {
    setRecipients((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const result = await read(await fetch("/api/riemann/recipients", { cache: "no-store" }));
      setRecipients(result.ok ? { phase: "ready", items: parseRecipients(result.body) } : unreadable(result, "recipient list"));
    } catch (error) {
      setRecipients({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  const loadIdentities = useCallback(async () => {
    setIdentities((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const result = await read(await fetch("/api/riemann/identities", { cache: "no-store" }));
      setIdentities(result.ok ? { phase: "ready", items: parseIdentities(result.body) } : unreadable(result, "identity list"));
    } catch (error) {
      setIdentities({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  /* Open and verify: the published containers, unencrypted (.zre) and encrypted (.zre.age). */
  const loadContainers = useCallback(async () => {
    setContainers((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const [plain, sealed] = await Promise.all([
        read(await fetch("/api/riemann/artifacts?kind=zre&limit=100", { cache: "no-store" })),
        read(await fetch("/api/riemann/artifacts?kind=zre-age&limit=100", { cache: "no-store" })),
      ]);
      if (!plain.ok) { setContainers(unreadable(plain, "artifact list")); return; }
      if (!sealed.ok) { setContainers(unreadable(sealed, "artifact list")); return; }
      const items = [...parseArtifactPage(sealed.body).items, ...parseArtifactPage(plain.body).items]
        .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
      setContainers({ phase: "ready", items });
    } catch (error) {
      setContainers({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  /** The atlas's computed layer (GET only). A missing route (404) is its own unavailable state, never empty data. */
  const loadComputed = useCallback(async () => {
    computedAskedRef.current = true;
    setComputed((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const result = await read(await fetch("/api/riemann/atlas/computed", { cache: "no-store" }));
      if (!result.ok) { setComputed(unreadable(result, "computed-atlas")); return; }
      const parsed = parseComputedAtlas(result.body);
      setComputed(parsed ? { phase: "ready", zeros: parsed.zeros, layers: parseComputedLayers(result.body), keySpace: parseKeySpaceLayers(result.body) } : { phase: "unreadable", reason: "The computed-atlas route answered with something other than { zeros, primeCounts }.", missing: false });
    } catch (error) {
      setComputed({ phase: "unreadable", reason: networkWords(error), missing: false });
    }
  }, []);

  useEffect(() => {
    setLibrary(loadLibrary());
    void loadCapabilities();
    void loadRuns();
    void loadArtifacts();
  }, [loadCapabilities, loadRuns, loadArtifacts]);

  /* Generators and datasets are read only once the host says those features exist. */
  const fixturesOffered = capabilities.connection === "ready" && capabilities.fixtures.available;
  const benchmarkOffered = capabilities.connection === "ready" && capabilities.operations.benchmark?.available === true;
  useEffect(() => { if (fixturesOffered) void loadGenerators(); }, [fixturesOffered, loadGenerators]);
  useEffect(() => { if (benchmarkOffered) void loadDatasets(); }, [benchmarkOffered, loadDatasets]);
  /* Recipients and identities only once the host offers the envelope; containers once it offers restore. */
  const envelopeOffered = capabilities.connection === "ready" && capabilities.envelope.available;
  const restoreOffered = capabilities.connection === "ready" && capabilities.operations.restore?.available === true;
  useEffect(() => { if (envelopeOffered) { void loadRecipients(); void loadIdentities(); } }, [envelopeOffered, loadRecipients, loadIdentities]);
  useEffect(() => { if (restoreOffered) void loadContainers(); }, [restoreOffered, loadContainers]);
  const restoreOfferedRef = useRef(false);
  useEffect(() => { restoreOfferedRef.current = restoreOffered; }, [restoreOffered]);

  /* The watched run: read it and its events now, then again while it is active. */
  const watchedId = watched?.runId ?? null;
  useEffect(() => {
    if (!watchedId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    afterRef.current = 0;
    const tick = async () => {
      let active = true;
      try {
        const runRead = await read(await fetch(`/api/riemann/runs/${watchedId}`, { cache: "no-store" }));
        if (stopped) return;
        if (!runRead.ok) {
          const missing = runRead.status === 404;
          setWatched((current) => current && current.runId === watchedId ? { ...current, connection: missing ? "missing" : "lost", reason: errorText(runRead.body, runRead.status) } : current);
          active = !missing;
        } else {
          const run = parseRunView(runRead.body);
          const eventsRead = await read(await fetch(`/api/riemann/runs/${watchedId}/events?after=${afterRef.current}&limit=200`, { cache: "no-store" }));
          if (stopped) return;
          const page = eventsRead.ok ? parseEventPage(eventsRead.body) : { events: [], nextSequence: null, terminal: false };
          if (page.nextSequence !== null) afterRef.current = page.nextSequence;
          else if (page.events.length) afterRef.current = page.events[page.events.length - 1].sequence;
          setWatched((current) => current && current.runId === watchedId ? {
            ...current, run, events: mergeEvents(current.events, page.events), connection: "connected",
            reason: eventsRead.ok ? null : `Events: ${errorText(eventsRead.body, eventsRead.status)}`,
          } : current);
          active = run ? describeRun(run).active : false;
          if (!active) { void loadRuns(); if (restoreOfferedRef.current) void loadContainers(); if (computedAskedRef.current) void loadComputed(); }
        }
      } catch (error) {
        if (stopped) return;
        setWatched((current) => current && current.runId === watchedId ? { ...current, connection: "lost", reason: `${networkWords(error)} The run ID is kept; reading resumes.` } : current);
      }
      if (!stopped && active) timer = setTimeout(() => { void tick(); }, POLL_MS);
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [watchedId, loadRuns, loadContainers, loadComputed]);

  /** Read a run the address already names (a deep link, Back/Forward): no address change. */
  const follow = useCallback((runId: string | null) => {
    setCancelMessage(null);
    setWatched((current) => (current?.runId ?? null) === runId ? current : runId ? { runId, run: null, events: [], connection: "reading", reason: null } : null);
  }, []);
  /** Choose a run to read, and name it in the address so a refresh returns to it. */
  const watch = useCallback((runId: string | null) => {
    follow(runId);
    onRunChosen(runId);
  }, [follow, onRunChosen]);

  /**
   * Upload one bounded file: create the upload (its name, sanitised, as the optional label), then stream its bytes. The
   * artifact exists only after the PUT. A server that refuses the label is asked once more without it, so the file is
   * still stored, and the page says its name was not kept.
   */
  const uploadFile = async (file: File) => {
    const limit = capabilities.maxUploadBytes;
    if (limit !== null && BigInt(file.size) > limit) {
      setUpload({ phase: "failed", fileName: file.name, message: `This file is ${file.size} bytes; the server accepts at most ${limit} bytes per upload.`, artifact: null });
      return;
    }
    setUpload({ phase: "creating", fileName: file.name, message: "Reserving an upload.", artifact: null });
    try {
      const label = uploadLabel(file.name);
      const reserve = async (withLabel: string | null) => read(await fetch("/api/riemann/uploads", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": newIdempotencyKey() }, body: JSON.stringify(buildUploadRequest(file.size, withLabel)) }));
      let created = await reserve(label);
      let labelNote: string | null = null;
      if (label && !created.ok && (created.status === 400 || created.status === 422)) {
        labelNote = `The server did not accept the file name as a label (${errorText(created.body, created.status)}), so it was stored without one.`;
        created = await reserve(null);
      }
      const sentLabel = labelNote ? null : label;
      const uploadId = created.ok ? parseUploadId(created.body) : null;
      if (!uploadId) {
        setUpload({ phase: "failed", fileName: file.name, message: created.ok ? "The upload route answered without an upload ID." : errorText(created.body, created.status), artifact: null });
        return;
      }
      setUpload({ phase: "sending", fileName: file.name, message: `Sending ${file.size} bytes.`, artifact: null });
      const sent = await read(await fetch(`/api/riemann/uploads/${uploadId}/bytes`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file }));
      const stored = sent.ok ? sessionUpload(sent.body && typeof sent.body === "object" && "artifact" in sent.body ? (sent.body as { artifact: unknown }).artifact : sent.body) : null;
      if (!stored) {
        setUpload({ phase: "failed", fileName: file.name, message: sent.ok ? "The upload finished without an artifact record." : errorText(sent.body, sent.status), artifact: null });
        return;
      }
      const artifact: SessionUpload = { ...stored, label: stored.label ?? sentLabel };
      setUpload({ phase: "done", fileName: file.name, message: null, artifact, labelNote });
      setLibrary((current) => {
        const next = [artifact, ...current.filter((ref) => ref.artifactId !== artifact.artifactId)];
        saveLibrary(next);
        return next;
      });
      void loadArtifacts();
    } catch (error) {
      setUpload({ phase: "failed", fileName: file.name, message: `${networkWords(error)} No artifact was created; upload the file again.`, artifact: null });
    }
  };

  /**
   * Register one PUBLIC recipient exactly as previewed (POST /api/riemann/recipients under its own key). The server's
   * Bech32 validation is the authority; its refusal is shown in its own words and nothing is created.
   */
  const addRecipient = async (request: RecipientRequest, idempotencyKey: string): Promise<{ ok: true; recipient: RecipientView } | { ok: false; message: string }> => {
    try {
      const result = await read(await fetch("/api/riemann/recipients", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": idempotencyKey }, body: JSON.stringify(request) }));
      const recipient = result.ok ? parseRecipient(result.body) : null;
      if (!recipient) return { ok: false, message: result.ok ? "The recipient route answered without a recipient record." : errorText(result.body, result.status) };
      void loadRecipients();
      return { ok: true, recipient };
    } catch (error) {
      return { ok: false, message: `${networkWords(error)} Nothing was registered; press Add again (the same key cannot register twice).` };
    }
  };

  /**
   * Admit exactly the previewed request (a pack, encrypted or not, or a restore) under its own key; a resend with the
   * same key returns the same run. Resolves to the admitted run's ID (null when nothing was admitted), so a caller that
   * chains a pack and its restore can follow its own runs.
   */
  const submitPack = async (request: RunRequest, idempotencyKey: string): Promise<string | null> => {
    setSubmit({ phase: "submitting", message: null });
    try {
      const result = await read(await fetch("/api/riemann/runs", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": idempotencyKey }, body: JSON.stringify(request) }));
      const run = result.ok ? parseRunView(result.body) : null;
      if (!run) {
        setSubmit({ phase: "failed", message: result.ok ? "The run route answered without a run." : errorText(result.body, result.status) });
        return null;
      }
      setSubmit({ phase: "idle", message: null });
      watch(run.runId);
      void loadRuns();
      return run.runId;
    } catch (error) {
      setSubmit({ phase: "failed", message: `${networkWords(error)} Pressing the same button again resends the same request under the same key, so it cannot admit twice.` });
      return null;
    }
  };

  const cancelRun = async (runId: string) => {
    setCancelMessage("Requesting stop.");
    try {
      const result = await read(await fetch(`/api/riemann/runs/${runId}/cancel`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ apiVersion: RIEMANN_API_VERSION }) }));
      const run = result.ok ? parseRunView(result.body) : null;
      setCancelMessage(result.ok ? "Stop requested. The run shows Stopping until the worker confirms termination." : errorText(result.body, result.status));
      if (run) setWatched((current) => current && current.runId === runId ? { ...current, run } : current);
    } catch (error) {
      setCancelMessage(networkWords(error));
    }
  };

  /** Generate one seeded synthetic fixture on the server (exactly the previewed body, under its own key). */
  const createFixture = async (request: FixtureRequest, idempotencyKey: string): Promise<ServerArtifact | null> => {
    setFixture({ phase: "working", message: `Generating ${request.byteLength} bytes with ${request.generatorId}.`, result: null });
    try {
      const result = await read(await fetch("/api/riemann/fixtures", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": idempotencyKey }, body: JSON.stringify(request) }));
      const artifact = result.ok ? parseServerArtifact(result.body) : null;
      if (!artifact) {
        setFixture({ phase: "failed", message: result.ok ? "The fixture route answered without an artifact record." : errorText(result.body, result.status), result: null });
        return null;
      }
      setFixture({ phase: "done", message: null, result: artifact });
      void loadArtifacts();
      return artifact;
    } catch (error) {
      setFixture({ phase: "failed", message: `${networkWords(error)} Creating it again resends the same request under the same key.`, result: null });
      return null;
    }
  };

  /** Register a new benchmark dataset and its first revision from chosen inputs. Two writes, both shown before sending. */
  const createDatasetRevision = async (label: string, artifacts: readonly ServerArtifact[], rule: SplitRule): Promise<DatasetRevisionView | null> => {
    const datasetBody = buildDatasetRequest(label);
    const revisionBody = buildRevisionRequest(null, artifacts, rule, generatorFamilies(generators.phase === "ready" ? generators.items : []));
    if (!datasetBody.ok || !revisionBody.ok) {
      setDatasetAction({ phase: "failed", message: [...(datasetBody.ok ? [] : datasetBody.problems), ...(revisionBody.ok ? [] : revisionBody.problems)].join(" "), result: null });
      return null;
    }
    setDatasetAction({ phase: "working", message: "Registering the dataset.", result: null });
    try {
      const created = await read(await fetch("/api/riemann/datasets", { method: "POST", headers: jsonHeaders, body: JSON.stringify(datasetBody.request) }));
      const dataset = created.ok ? parseDataset(created.body) : null;
      if (!dataset) {
        setDatasetAction({ phase: "failed", message: created.ok ? "The dataset route answered without a dataset." : errorText(created.body, created.status), result: null });
        return null;
      }
      setDatasetAction({ phase: "working", message: "Freezing the revision and its split.", result: null });
      const revised = await read(await fetch(`/api/riemann/datasets/${dataset.datasetId}/revisions`, { method: "POST", headers: jsonHeaders, body: JSON.stringify(revisionBody.request) }));
      const revision = revised.ok ? parseRevision(revised.body) : null;
      if (!revision) {
        setDatasetAction({ phase: "failed", message: `Dataset ${dataset.label} was registered, but its revision was not: ${revised.ok ? "the route answered without a revision." : errorText(revised.body, revised.status)}`, result: null });
        void loadDatasets();
        return null;
      }
      setDatasetAction({ phase: "done", message: null, result: revision });
      void loadDatasets();
      return revision;
    } catch (error) {
      setDatasetAction({ phase: "failed", message: networkWords(error), result: null });
      return null;
    }
  };

  /** Register the frozen experiment revision, then admit its run under the previewed key, then watch the run. */
  const submitExperiment = async (request: ExperimentRequest | ProtocolExperimentRequest, idempotencyKey: string) => {
    setExperimentSubmit({ phase: "working", message: "Registering the experiment revision.", result: null });
    try {
      const registered = await read(await fetch("/api/riemann/experiments", { method: "POST", headers: jsonHeaders, body: JSON.stringify(request) }));
      const revisionId = registered.ok ? parseExperimentRevisionId(registered.body) : null;
      if (!revisionId) {
        setExperimentSubmit({ phase: "failed", message: registered.ok ? "The experiment route answered without an experiment revision." : errorText(registered.body, registered.status), result: null });
        return;
      }
      setExperimentSubmit({ phase: "working", message: "datasetRevisionId" in request ? "Admitting the benchmark run." : "Admitting the experiment run.", result: null });
      const admitted = await read(await fetch(`/api/riemann/experiments/${revisionId}/runs`, { method: "POST", headers: { ...jsonHeaders, "idempotency-key": idempotencyKey }, body: JSON.stringify({ apiVersion: RIEMANN_API_VERSION }) }));
      const run = admitted.ok ? parseRunView(admitted.body) : null;
      if (!run) {
        setExperimentSubmit({ phase: "failed", message: `Experiment revision ${revisionId} is registered; its run was not admitted: ${admitted.ok ? "the route answered without a run." : errorText(admitted.body, admitted.status)}`, result: null });
        return;
      }
      setExperimentSubmit({ phase: "done", message: null, result: run.runId });
      watch(run.runId);
      void loadRuns();
    } catch (error) {
      setExperimentSubmit({ phase: "failed", message: `${networkWords(error)} Submitting again resends the same run admission under the same key, so it cannot admit twice.`, result: null });
    }
  };

  /** Read one experiment run's report (GET only): a benchmark report, or a frozen-protocol lane's report. */
  const loadReport = useCallback(async (runId: string) => {
    setReport({ runId, phase: "loading" });
    try {
      const result = await read(await fetch(`/api/riemann/runs/${runId}/report`, { cache: "no-store" }));
      if (!result.ok) {
        setReport({ runId, phase: "unreadable", reason: unreadable(result, "benchmark report").reason });
        return;
      }
      const parsed = parseBenchReport(result.body);
      const lane = parsed ? null : parseLaneReport(result.body);
      setReport(parsed ? { runId, phase: "ready", report: parsed }
        : lane ? { runId, phase: "lane", lane }
          : { runId, phase: "unreadable", reason: unsupportedReportSchema(result.body) ?? "The report route answered with something that is not a Riemann report (no riemann-*-report schema)." });
    } catch (error) {
      setReport({ runId, phase: "unreadable", reason: networkWords(error) });
    }
  }, []);

  /** Every raw trial of a run, page by page (GET only), for a CSV when the report does not embed them. */
  const loadAllTrials = async (runId: string): Promise<{ trials: TrialRecord[]; error: string | null }> => {
    const trials: TrialRecord[] = [];
    let after: number | null = null;
    for (let page = 0; page < 10000; page += 1) {
      try {
        const result = await read(await fetch(`/api/riemann/runs/${runId}/trials?limit=200${after === null ? "" : `&after=${after}`}`, { cache: "no-store" }));
        if (!result.ok) return { trials, error: errorText(result.body, result.status) };
        const body = result.body as { items?: unknown; nextAfter?: unknown } | null;
        const items = Array.isArray(body?.items) ? (body.items as TrialRecord[]) : [];
        trials.push(...items);
        const next = Number.isSafeInteger(body?.nextAfter) ? (body?.nextAfter as number) : null;
        if (next === null || items.length === 0) return { trials, error: null };
        after = next;
      } catch (error) {
        return { trials, error: networkWords(error) };
      }
    }
    return { trials, error: "Stopped after 10,000 pages." };
  };

  /** One page of a run's raw trial records (GET only), for the paged trial table. */
  const loadTrialsPage = useCallback(async (runId: string, after: number | null, limit = 50): Promise<TrialPage> => {
    try {
      const result = await read(await fetch(`/api/riemann/runs/${runId}/trials?limit=${limit}${after === null ? "" : `&after=${after}`}`, { cache: "no-store" }));
      if (!result.ok) return { items: [], nextAfter: null, error: unreadable(result, "trial").reason };
      const body = result.body as { items?: unknown; nextAfter?: unknown } | null;
      return { items: Array.isArray(body?.items) ? body.items : [], nextAfter: Number.isSafeInteger(body?.nextAfter) ? (body?.nextAfter as number) : null, error: null };
    } catch (error) {
      return { items: [], nextAfter: null, error: networkWords(error) };
    }
  }, []);

  /**
   * Admit one computation (POST /api/riemann/computations under its key) — for the Atlas, zeta zeros or one of the
   * instrument layers; for Evidence, one Lean export check — then watch the run; when it ends the computed layer is
   * read again.
   */
  const computeZeros = async (request: LabComputationRequest, idempotencyKey: string) => {
    setComputeKind(request.kind);
    setComputeSubmit({ phase: "working", message: request.kind === "zeta-zeros" ? `Admitting a computation of ${request.count} zeros.` : `Admitting a ${request.kind} computation.`, result: null });
    try {
      const result = await read(await fetch("/api/riemann/computations", { method: "POST", headers: { ...jsonHeaders, "idempotency-key": idempotencyKey }, body: JSON.stringify(request) }));
      const run = result.ok ? parseRunView(result.body) : null;
      if (!run) {
        const missing = result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body);
        setComputeSubmit({ phase: "failed", message: result.ok ? "The computation route answered without a run." : missing ? "The computation route is not installed on this server (HTTP 404)." : errorText(result.body, result.status), result: null });
        return;
      }
      setComputeSubmit({ phase: "done", message: null, result: run.runId });
      computedAskedRef.current = true;
      watch(run.runId);
      void loadRuns();
    } catch (error) {
      setComputeSubmit({ phase: "failed", message: `${networkWords(error)} Pressing Compute again resends the same request under the same key, so it cannot admit twice.`, result: null });
    }
  };

  /* The Data and Exports library: the server's own source artifacts, plus this session's uploads not yet listed. */
  const listed = serverArtifacts.phase === "ready" ? serverArtifacts.items : [];
  const known = new Set(listed.map((item) => item.artifactId));
  const inputs: ServerArtifact[] = [...listed, ...library.filter((ref) => !known.has(ref.artifactId)).map(sessionItem)];

  return {
    capabilities, runs, library, inputs, serverArtifacts, generators, datasets, fixture, datasetAction, experimentSubmit, report,
    upload, submit, watched, cancelMessage, uploadFile, submitPack, cancelRun, watch, follow, reload: loadRuns,
    createFixture, createDatasetRevision, submitExperiment, loadReport, loadAllTrials, reloadArtifacts: loadArtifacts,
    recipients, identities, containers, addRecipient, reloadIdentities: loadIdentities, reloadContainers: loadContainers,
    computed, loadComputed, computeSubmit, computeZeros, compute: computeZeros, computeKind, loadTrialsPage,
  };
}

export type RiemannLabState = ReturnType<typeof useRiemannLab>;
