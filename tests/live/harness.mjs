/**
 * Live end-to-end harness — drives the RUNNING cockpit over HTTP.
 *
 * WHY THIS EXISTS SEPARATELY FROM `npm test`
 *
 * The hermetic suite proves functions behave. It cannot prove the app is wired:
 * every store is sandboxed, every route is bypassed, and a control that posts to
 * an endpoint nobody implemented passes it happily. Every serious bug this
 * session — a parity check that wedged renders after the ComfyUI POST, telemetry
 * scraping node ids that do not exist, a panel describing a graph it was not
 * running — was invisible to unit tests and obvious the moment something real
 * ran. So this suite asserts against the real server, the real stores, and the
 * real GPU path.
 *
 * THE RULE THAT OUTRANKS EVERY TEST HERE
 *
 * Heavy models are loaded ONLY through the governed routes, and never two at
 * once. LTX 2.5 peaks near 29 GiB on a 32GB card; a second heavy model resident
 * at the same time freezes the whole WSL box, and a CUDA OOM corrupts the
 * allocator so badly that ComfyUI has to be restarted. So:
 *
 *   - Tests NEVER call ComfyUI (:8188) directly. Everything goes through the
 *     cockpit's own routes so `prepareEngine` and the LTX lock both run.
 *   - Heavy work is serialised by `withGpu` below, which is process-wide. Two
 *     tests cannot queue renders concurrently even if the runner interleaves.
 *   - The concurrency guard is asserted by DESIGN, not by racing: one render is
 *     queued, and a second request is expected to be REFUSED. Proving the refusal
 *     is what makes it safe to have only one render in flight.
 *
 * WHY THE ASSERTIONS GO THROUGH THE API
 *
 * A live test could reach into `data/cockpit.db` and read the truth directly.
 * It mostly does not, on purpose: if a fact the producer needs is not observable
 * through the API, the glass box is broken, and a test that reads around the API
 * would hide that. Where this file does read the database, it is to check
 * something the API is not supposed to expose.
 */

import assert from "node:assert/strict";
import http from "node:http";

export const BASE = process.env.COCKPIT_BASE_URL ?? "http://127.0.0.1:3000";

/** Next dev compiles a route on first hit; the first call to a cold route is slow. */
const DEFAULT_TIMEOUT_MS = 120_000;

export class LiveHttpError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} -> ${status}: ${typeof body === "string" ? body.slice(0, 400) : JSON.stringify(body).slice(0, 400)}`);
    this.name = "LiveHttpError";
    this.status = status;
    this.body = body;
    this.method = method;
    this.path = path;
  }
}

/**
 * One HTTP call. Returns `{status, body}` rather than throwing on a non-2xx,
 * because most assertions here are ABOUT the status — a 409 from a busy GPU is
 * the correct answer, not a failure.
 */
export async function api(path, init = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init;
  const method = rest.method ?? "GET";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        ...(rest.body ? { "content-type": "application/json" } : {}),
        ...(rest.headers ?? {}),
      },
    });
    const text = await res.text();
    let body = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* a route that returns HTML or NDJSON is reported as raw text */
    }
    return { status: res.status, body, headers: res.headers };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`${method} ${path} timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** `api`, but a non-2xx is a test failure. Use where only success is meaningful. */
export async function ok(path, init = {}) {
  const res = await api(path, init);
  if (res.status < 200 || res.status >= 300) {
    throw new LiveHttpError(init.method ?? "GET", path, res.status, res.body);
  }
  return res.body;
}

export const post = (path, body, init = {}) =>
  api(path, { ...init, method: "POST", body: JSON.stringify(body ?? {}) });
export const patch = (path, body, init = {}) =>
  api(path, { ...init, method: "PATCH", body: JSON.stringify(body ?? {}) });
export const put = (path, body, init = {}) =>
  api(path, { ...init, method: "PUT", body: JSON.stringify(body ?? {}) });
export const del = (path, init = {}) => api(path, { ...init, method: "DELETE" });

/**
 * A POST that may legitimately answer after several minutes: a Director writing
 * pass on the local brain (writing Direction A, B and C measured 351 s on the
 * DGX Spark, 2026-11-07). `fetch` cannot carry one whatever its abort timer
 * says, because undici gives up on response headers after 300 s; node:http has
 * no headers timeout, so this waits for the answer up to `timeoutMs`.
 */
export function postLong(path, body, { timeoutMs }) {
  const payload = Buffer.from(JSON.stringify(body ?? {}));
  return new Promise((resolve, reject) => {
    const request = http.request(`${BASE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": payload.length },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try { parsed = text ? JSON.parse(text) : null; } catch { /* raw text */ }
        resolve({ status: response.statusCode, body: parsed });
      });
      response.on("error", reject);
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`POST ${path} timed out after ${timeoutMs}ms`)));
    request.on("error", reject);
    request.end(payload);
  });
}

// ── preflight ────────────────────────────────────────────────────────────────

let preflight = null;

/**
 * Confirm the stack is up before asserting anything about it.
 *
 * This FAILS rather than skips. A live suite that quietly skips when the server
 * is down reports green for a run that tested nothing, which is worse than red —
 * the whole reason this suite exists is that silent success is the failure mode
 * we keep getting bitten by.
 */
export async function requireStack({ needsGpu = false } = {}) {
  if (!preflight) preflight = probeStack();
  const state = await preflight;
  assert.ok(
    state.cockpit,
    `The cockpit is not answering on ${BASE}. Start it with 'npm run dev' (this suite never starts it for you — the stack is the operator's) and re-run.`,
  );
  if (needsGpu) {
    assert.ok(
      state.comfy,
      `ComfyUI is not answering on ${state.comfyUrl}. Start it and re-run; this suite will not queue a render it cannot observe.`,
    );
  }
  return state;
}

async function probeStack() {
  const comfyUrl = process.env.COMFY_URL ?? "http://127.0.0.1:8188";
  const [cockpit, comfy] = await Promise.all([
    reachable(`${BASE}/api/projects`),
    reachable(`${comfyUrl}/system_stats`),
  ]);
  return { cockpit, comfy, comfyUrl, base: BASE };
}

async function reachable(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      return res.status < 500;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

// ── the GPU serialiser ───────────────────────────────────────────────────────

let gpuChain = Promise.resolve();

/**
 * Run `fn` with exclusive claim on heavy work FOR THIS PROCESS.
 *
 * This is belt-and-braces, not the real guard — the real guard is the server's
 * LTX lock, which this suite also asserts. But `node --test` interleaves async
 * tests freely, and two tests each queueing a 24GB model because the runner
 * happened to overlap them is not a bug worth discovering on a frozen box.
 *
 * Note this only serialises within one process. `node --test` gives each FILE
 * its own process, so heavy work must live in exactly one file — see
 * governed-render.test.mjs, which is the only file permitted to queue renders.
 */
export function withGpu(fn) {
  const run = gpuChain.then(fn, fn);
  gpuChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// ── polling ──────────────────────────────────────────────────────────────────

/**
 * Poll until `predicate(value)` holds. Returns the value that satisfied it.
 *
 * On timeout this throws with the LAST observed value in the message, because
 * "timed out" alone has cost us hours: the useful question is always what the
 * state was stuck at, and a render that sits at `attempts: 59, last_error: null`
 * tells a completely different story from one stuck at `queued`.
 */
export async function until(fetchValue, predicate, { timeoutMs = 600_000, intervalMs = 3_000, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    last = await fetchValue();
    if (predicate(last)) return last;
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${label}. Last observed: ${JSON.stringify(last)?.slice(0, 600)}`,
      );
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

// ── fixtures ─────────────────────────────────────────────────────────────────

/**
 * Project names are stamped so a failed run's leftovers are identifiable and a
 * later run never collides with them. `cleanupLiveProjects` removes the whole
 * family; individual tests remove their own.
 */
export const LIVE_PREFIX = "zb-live-e2e";

export function liveName(suffix) {
  return `${LIVE_PREFIX}-${suffix}-${process.pid}`;
}

// ── project fixtures ─────────────────────────────────────────────────────────

/**
 * Create a project on the REAL server.
 *
 * These land in the operator's `data/db.json` — a live dev server sets neither
 * NODE_TEST_CONTEXT nor ZB_TEST_PROJECT_DATA_DIR, so there is no sandbox and
 * there cannot be one without the tests ceasing to test the running app. Hence
 * the `zb-live-e2e-` prefix on every name: a crashed run leaves identifiable
 * litter that `cleanupLiveProjects` can sweep, rather than anonymous junk beside
 * the operator's real work.
 */
export async function createLiveProject(suffix, overrides = {}) {
  const res = await post("/api/projects", { name: liveName(suffix), ...overrides });
  assert.equal(
    res.status,
    201,
    `POST /api/projects should create; got ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`,
  );
  return res.body.project;
}

/**
 * Delete a project, tolerating the maintenance fence.
 *
 * DELETE is NOT a plain delete: it runs `withProjectDestructiveMaintenance`,
 * which claims the shared LTX slot and refuses while ComfyUI has anything
 * queued. A 409 here therefore means the guard is doing its job, and a test
 * teardown that treated it as a failure would report a red run for correct
 * behaviour. It is reported and left behind instead, for the sweeper.
 */
export async function deleteLiveProject(projectId) {
  if (!projectId) return { status: 0, skipped: true };
  const res = await del(`/api/projects/${projectId}`);
  if (res.status === 409) {
    console.log(
      `  [cleanup] project ${projectId} not deleted — the GPU maintenance fence refused: ` +
        `${res.body?.error ?? "(no message)"}. Re-run 'npm run test:live' when the rig is idle.`,
    );
  }
  return res;
}

/** Sweep every project this suite has ever created. Safe: matches the prefix only. */
export async function cleanupLiveProjects() {
  const { projects = [] } = (await api("/api/projects")).body ?? {};
  const mine = projects.filter((p) => typeof p?.name === "string" && p.name.startsWith(LIVE_PREFIX));
  const results = [];
  for (const p of mine) results.push({ id: p.id, status: (await deleteLiveProject(p.id)).status });
  return results;
}

/** Create a shot on a live project. Empty body is valid and fully defaulted. */
export async function createLiveShot(projectId, body = {}) {
  const res = await post(`/api/projects/${projectId}/shots`, body);
  assert.equal(
    res.status,
    201,
    `POST shots should create; got ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`,
  );
  return res.body.shot;
}

export async function getProject(projectId) {
  const res = await api(`/api/projects/${projectId}`);
  assert.equal(res.status, 200, `GET project ${projectId} -> ${res.status}`);
  return res.body.project;
}

export async function getShot(projectId, shotId) {
  const project = await getProject(projectId);
  const shot = project.shots.find((s) => s.id === shotId);
  assert.ok(shot, `shot ${shotId} is not in project ${projectId}`);
  return shot;
}

/**
 * Refuse to run mutation tests while a render holds the heavy slot.
 *
 * Shot PATCH, project PATCH and project DELETE all run through the destructive
 * maintenance fence, which claims the shared LTX slot and reads ComfyUI's queue.
 * While a render is in flight they answer 409 — correctly. Without this check a
 * suite run during a render fails a dozen assertions with unrelated-looking
 * messages, and the natural conclusion is that the product broke. One clear
 * failure that names the holder is worth more than twelve that do not.
 */
export async function requireIdleGpu() {
  const busy = (await api("/api/gpu/busy")).body?.busy ?? null;
  assert.equal(
    busy,
    null,
    `The heavy GPU slot is held: ${busy}\n` +
      "Mutation routes go through the maintenance fence and will 409 until it clears. " +
      "Wait for the render to finish and re-run — this is the guard working, not a failure.",
  );
}
