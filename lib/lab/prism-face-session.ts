import "server-only";
import { randomUUID } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { isInstalledEarlyFacePolicy } from "@/lib/lab/lab-early-face-policy";
import { readLabPrismLiveTap } from "@/lib/lab/lab-prism-taps-server";
import { decodeVerifiedPrismTinyTap, type VerifiedPrismTinyInput } from "@/lib/lab/lab-prism-tiny-decoder-server";
import { measureVerifiedPrismTinyFaces } from "@/lib/lab/lab-prism-face-measurements-server";
import { publishPrismFaceBundle, recoverPrismFaceBundle, PrismFaceBundleValidationError } from "@/lib/lab/prism-face-bundle-server";
import { assertPrismFaceObservation, type PrismFaceObservation, type PrismFaceRecord, type PrismFaceAuthority } from "@/lib/receipts/prism-face-observation";
import type { JsonValue } from "@/lib/receipts/types";
export interface EarlyFaceSlot {
  callbackIndex: 1 | 2;
  state: "waiting" | "running" | "sealed" | "appended";
  token: string | null;
  startedAt: string | null;
  tap: PrismFaceRecord["tap"];
  observation: PrismFaceObservation | null;
  appendError: string | null;
}
export interface EarlyFaceCheckpoint {
  version: 1;
  authority: PrismFaceAuthority;
  revision: number;
  slots: [
    EarlyFaceSlot,
    EarlyFaceSlot
  ];
  sealed: boolean;
}
export interface EarlyFaceSession {
  /** Existing render owner calls this only after observing its prompt active. */
  considerStop?():void;
  tick(): void;
  stop(reason: string): void;
  seal(reason: string): Promise<void>;
  dispose(): void;
}
export interface EarlyFaceDependencies {
  readTap: typeof readLabPrismLiveTap;
  decode: typeof decodeVerifiedPrismTinyTap;
  measure: typeof measureVerifiedPrismTinyFaces;
  publish: typeof publishPrismFaceBundle;
  recover: typeof recoverPrismFaceBundle;
  now: () => Date;
  token: () => string;
}
const defaults: EarlyFaceDependencies = { readTap: readLabPrismLiveTap, decode: decodeVerifiedPrismTinyTap, measure: measureVerifiedPrismTinyFaces, publish: publishPrismFaceBundle, recover: recoverPrismFaceBundle, now: () => new Date(), token: randomUUID };
const same = (a: unknown, b: unknown) => stableJsonSha256(a as JsonValue) === stableJsonSha256(b as JsonValue);
const exact = (value: unknown, names: string[]) => !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === names.sort().join();
const iso = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const frozenTap = (value: unknown) => exact(value, ["sha256", "indexSha256", "packSha256"]) && Object.values(value as Record<string, unknown>).every(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v));
const errorText = (value: unknown) => (value instanceof Error ? value.message : String(value)).slice(0, 2000) || "CPU observation unavailable.";
/** No timers, job claiming, render decisions or seed writes. tick schedules one bounded chain and returns. */
export function createEarlyFaceSession(input: {
  authority: PrismFaceAuthority;
  generation: number;
  checkpoint: unknown;
  assertLive: () => void;
  persist: (checkpoint: EarlyFaceCheckpoint) => void;
  publishReceipt: (observation: PrismFaceObservation, next: EarlyFaceCheckpoint) => void;
  unavailable: (reason: string) => void;
}, overrides: Partial<EarlyFaceDependencies> = {}): EarlyFaceSession {
  const deps = { ...defaults, ...overrides }, authority = structuredClone(input.authority);
  let disposed = false, stopping: string | null = null, flight: Promise<void> | null = null, controller: AbortController | null = null, restored = false;
  let state: EarlyFaceCheckpoint = { version: 1, authority, revision: 0, slots: [1, 2].map(callbackIndex => ({ callbackIndex, state: "waiting", token: null, startedAt: null, tap: null, observation: null, appendError: null })) as [
      EarlyFaceSlot,
      EarlyFaceSlot
    ], sealed: false };
  const active = () => { input.assertLive(); if (disposed)
    throw new Error("Observation owner was disposed."); };
  const save = () => { active(); state.revision++; input.persist(structuredClone(state)); };
  try {
    if (input.checkpoint !== undefined && input.checkpoint !== null) {
      const saved = structuredClone(input.checkpoint) as EarlyFaceCheckpoint;
      if (!exact(saved, ["version", "authority", "revision", "slots", "sealed"]) || saved.version !== 1 || !same(saved.authority, authority) || !Number.isSafeInteger(saved.revision) || saved.revision < 0 || typeof saved.sealed !== "boolean" || !Array.isArray(saved.slots) || saved.slots.length !== 2)
        throw new Error("Malformed early observation checkpoint; retained without replacement.");
      for (const [index, slot] of Array.from(saved.slots).entries()) {
        if (!exact(slot, ["callbackIndex", "state", "token", "startedAt", "tap", "observation", "appendError"]) || slot.callbackIndex !== index + 1 || !["waiting", "running", "sealed", "appended"].includes(slot.state) || (slot.appendError !== null && (typeof slot.appendError !== "string" || slot.appendError.length > 2000)))
          throw new Error("Malformed early observation callback checkpoint.");
        if (slot.state === "waiting") {
          if (slot.token !== null || slot.startedAt !== null || slot.tap !== null || slot.observation !== null)
            throw new Error("Waiting observation checkpoint contains work.");
        }
        else {
          if (typeof slot.token !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(slot.token))
            throw new Error("Invalid observation attempt identity.");
          if (slot.state === "running") {
            if (slot.observation !== null || !iso(slot.startedAt) || !frozenTap(slot.tap))
              throw new Error("Running observation checkpoint lacks frozen input.");
          }
          else {
            assertPrismFaceObservation(slot.observation, authority.runId);
            if (!same(slot.observation.authority, authority) || slot.observation.callbackIndex !== slot.callbackIndex || slot.observation.attempt.token !== slot.token || slot.observation.attempt.startedAt !== slot.startedAt || !same(slot.observation.tap, slot.tap))
              throw new Error("Sealed observation differs from its attempt.");
          }
        }
      }
      const tokens=saved.slots.flatMap(slot=>slot.token?[slot.token]:[]);
      if(new Set(tokens).size!==tokens.length)throw new Error("Observation callback attempts share an identity.");
      if (saved.sealed && saved.slots.some(slot => slot.state === "waiting" || slot.state === "running"))
        throw new Error("Sealed observation checkpoint still contains pending work.");
      state = saved;
    }
    else
      save();
  }
  catch (error) {
    input.unavailable(errorText(error));
    disposed = true;
  }
  function record(slot: EarlyFaceSlot, status: PrismFaceRecord["status"], reason: string | null): PrismFaceRecord {
    slot.token ??= deps.token();
    return { contractVersion: 1, scope: "prism-early-face", authority, callbackIndex: slot.callbackIndex, samplerStep: (slot.callbackIndex + 1) as 2 | 3, stage: "stage1", attempt: { token: slot.token, workerGeneration: input.generation, startedAt: slot.startedAt, completedAt: deps.now().toISOString() }, tap: slot.tap, status, reason, tiny: null, faces: null };
  }
  function sealSlot(slot: EarlyFaceSlot, observation: PrismFaceObservation) { active(); assertPrismFaceObservation(observation, authority.runId); slot.state = "sealed"; slot.observation = observation; save(); append(slot); }
  function append(slot: EarlyFaceSlot) {
    if (slot.state !== "sealed" || !slot.observation)
      return;
    active();
    const next = structuredClone(state);
    next.revision++;
    next.slots[slot.callbackIndex - 1].state = "appended";
    next.slots[slot.callbackIndex - 1].appendError = null;
    try {
      input.publishReceipt(slot.observation, next);
      state.revision = next.revision;
      slot.state = "appended";
      slot.appendError = null;
    }
    catch (error) {
      active();
      slot.appendError = errorText(error);
      save();
    }
  }
  async function recover() {
    if (restored)
      return;
    restored = true;
    for (const slot of state.slots) {
      active();
      if (slot.state === "running") {
        let bundle = null;
        try {
          bundle = await deps.recover(authority.runId, slot.token!);
        }
        catch (error) {
          active();
          sealSlot(slot, { ...record(slot, "unavailable", `Stored observation bundle cannot be verified: ${errorText(error)}`), bundle: null });
          continue;
        }
        active();
        if (bundle && same(bundle.observation.authority, authority) && bundle.observation.callbackIndex === slot.callbackIndex && bundle.observation.attempt.token === slot.token && bundle.observation.attempt.startedAt === slot.startedAt && same(bundle.observation.tap, slot.tap))
          sealSlot(slot, bundle.observation);
        else
          sealSlot(slot, { ...record(slot, "unavailable", "The previous CPU observation was interrupted before a complete frozen bundle; no inference was repeated."), bundle: null });
      }
      else
        append(slot);
    }
  }
  async function work() {
    await recover();
    active();
    if (stopping || state.sealed)
      return;
    const slot = state.slots.find(row => row.state === "waiting");
    if (!slot)
      return;
    let tap;
    try {
      tap = await deps.readTap(authority.runId, authority.promptId, slot.callbackIndex);
    }
    catch (error) {
      active();
      if (stopping)
        return;
      sealSlot(slot, { ...record(slot, "unavailable", errorText(error)), bundle: null });
      return;
    }
    active();
    if (stopping || !tap)
      return;
    slot.token = deps.token();
    slot.startedAt = deps.now().toISOString();
    slot.tap = { sha256: tap.sha256, indexSha256: tap.indexSha256, packSha256: tap.packSha256 };
    slot.state = "running";
    save();
    const token = slot.token;
    controller = new AbortController();
    const signal = controller.signal;
    const liveAttempt = () => { active(); if (stopping || signal.aborted || state.slots[slot.callbackIndex - 1].token !== token || slot.state !== "running")
      throw new Error("CPU observation ended before publication."); };
    try {
      if (!isInstalledEarlyFacePolicy(authority.policy))
        throw new Error("The frozen observation policy differs from the installed instrument. No inference was started and no pins were replaced.");
      const verified: VerifiedPrismTinyInput = { runId: authority.runId, promptId: authority.promptId, callbackIndex: slot.callbackIndex, tap };
      const tiny = await deps.decode(verified, { signal });
      liveAttempt();
      if (tiny.status !== "available")
        throw new Error(tiny.reason);
      const measurement = await deps.measure(verified, tiny.preview, { packageId: authority.packageId, revisionId: authority.revisionId, submittedGraphSha256: authority.submittedGraphSha256 }, { signal, expectedCodeSha256: authority.policy.face.codeSha256, cpuOwnership: "prism-preview" });
      liveAttempt();
      const measured = measurement.status === "available" && measurement.measurement.instrument.status === "available" && measurement.measurement.frames.every(frame => frame.status === "measured");
      const reason = measured ? null : measurement.status === "unavailable" ? measurement.reason : measurement.measurement.instrument.reason ?? "The face instrument could not measure every frame.";
      const body = record(slot, measured ? "measured" : "unavailable", reason);
      body.tiny = { ...tiny.preview, frames: tiny.preview.frames.map(frame => ({ frame: frame.frame, sha256: frame.sha256, byteLength: Buffer.from(frame.png, "base64").length })) };
      body.faces = measurement.status === "available" ? measurement.measurement : null;
      let observation: PrismFaceObservation = { ...body, bundle: null };
      try {
        observation = await deps.publish(body, tiny.preview.frames as never, liveAttempt);
      }
      catch (error) {
        liveAttempt();
        if (error instanceof PrismFaceBundleValidationError)
          throw error; /* Immutable facts survive a missing/full picture cache. */
        input.unavailable(`Pictures were not retained: ${errorText(error)}`);
      }
      liveAttempt();
      sealSlot(slot, observation);
    }
    catch (error) {
      if (disposed)
        return;
      active();
      if (stopping)
        return;
      sealSlot(slot, { ...record(slot, "unavailable", errorText(error)), bundle: null });
    }
    finally {
      controller = null;
    }
  }
  return { tick() { if (disposed || flight || stopping || state.sealed)
      return; flight = work().catch(error => { if (!disposed)
      try {
        active();
        input.unavailable(errorText(error));
      }
      catch { } }).finally(() => { flight = null; }); },
    stop(reason) { if (disposed)
      return; stopping = reason.slice(0, 2000); controller?.abort(); },
    async seal(reason) {
      if (disposed)
        return;
      stopping ??= reason.slice(0, 2000);
      controller?.abort();
      await flight;
      active();
      await recover();
      active();
      for (const slot of state.slots) {
        if (slot.state === "waiting" || slot.state === "running")
          sealSlot(slot, { ...record(slot, "cancelled", stopping), bundle: null });
        else
          append(slot);
      }
      state.sealed = true;
      save();
    }, dispose() { disposed = true; controller?.abort(); } };
}
