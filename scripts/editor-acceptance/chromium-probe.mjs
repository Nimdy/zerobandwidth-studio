#!/usr/bin/env node
/**
 * Real-time probe of the editor's Edit stage in an H.264-capable Chromium (editor acceptance, zs#2).
 *
 * The Spark's headless shell cannot decode H.264, so real-time playback is measured in a desktop-class Chromium on the
 * owner's path: the studio:dgx tunnel (http://127.0.0.1:3001, the live app, `--mode live`) or an SSH tunnel to a
 * private sandbox (`--mode sandbox`). One run measures, at one viewport:
 *
 *  - load: time to the Program canvas and to frame 0 PRESENTED (`data-presented-frame`, set only when every decoder is
 *    at its exact frame);
 *  - playback: Play, then every 250 ms the timecode, readiness, requested/presented frame, skipped frames and the
 *    preview's A/V offset (each playing clip-sound element against the playing picture element of the same frozen
 *    source: audio.currentTime - video.currentTime, which the code lets drift to 0.12 s before it re-seeks);
 *  - paused seeks: N deterministic frames typed into "Sequence playhead frame", each timed to presented and checked
 *    exact (every layer's decoded source frame equals the requested one);
 *  - Source monitor: N takes opened from the source bin, each timed to a decoded picture (readyState >= 2);
 *  - wire bytes by category (CDP encodedDataLength): image, full-take, proxy, sprite, peaks, script, style, font,
 *    document, api, other; plus every request count.
 *
 * THE GUARD (request-guard.mjs) intercepts every request type that can carry a write (CDP Fetch, so the HTTP cache
 * and the media pipeline are untouched) and refuses all non-GET requests in live mode and every export-verdict body in
 * any mode; a page `request` observer also stops the run if any non-GET request is seen at all. A live run must end
 * with 0 writes attempted.
 *
 * Usage (needs playwright-core 1.61+ and its Chromium on the machine running it):
 *   node chromium-probe.mjs --base http://127.0.0.1:3001 --project ID --out DIR --mode live
 *     [--viewport 1920x1080] [--play-seconds 60] [--seeks 20] [--source-takes 3] [--prewait-ms 0] [--seed 7]
 *     [--allow-writes]   (sandbox only, never with the live ports)
 */
import fs from "node:fs";
import path from "node:path";
import { GUARDED_RESOURCE_TYPES, guardDecision, writesPermitted } from "./request-guard.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((rows, value, index, all) => {
  if (value.startsWith("--")) rows.push([value.slice(2), all[index + 1] && !all[index + 1].startsWith("--") ? all[index + 1] : "true"]);
  return rows;
}, []));
for (const required of ["base", "project", "out", "mode"]) if (!args[required]) { console.error(`--${required} is required`); process.exit(2); }
if (!["live", "sandbox"].includes(args.mode)) { console.error("--mode is live or sandbox"); process.exit(2); }
const base = args.base.replace(/\/$/, ""), out = path.resolve(args.out), [vw, vh] = (args.viewport ?? "1920x1080").split("x").map(Number);
const playSeconds = Number(args["play-seconds"] ?? 60), seekCount = Number(args.seeks ?? 20), sourceTakes = Number(args["source-takes"] ?? 3);
const writes = writesPermitted({ mode: args.mode, base, allowWrites: args["allow-writes"] === "true" });
if (args["allow-writes"] === "true" && !writes) { console.error("refused: --allow-writes is for a sandbox run on a non-live port only"); process.exit(2); }
fs.mkdirSync(out, { recursive: true, mode: 0o700 });

let chromium;
try { ({ chromium } = await import("playwright-core")); }
catch { console.error("playwright-core is not installed where this runs (e.g. npx -p playwright-core@1.61.1)"); process.exit(2); }

const result = { schema: "zb-editor-chromium-probe/v1", startedAt: new Date().toISOString(), base, project: args.project, mode: args.mode,
  writesPermitted: writes, viewport: [vw, vh], guard: { intercepted: 0, refused: [], observedWrites: [] }, consoleErrors: [], status: "FAILED" };
const save = () => fs.writeFileSync(path.join(out, "RESULT.json"), JSON.stringify(result, null, 1) + "\n");
const canvasSel = 'canvas[aria-label="Sequence program picture"]';

const browser = await chromium.launch({ headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: vw, height: vh } });
const page = await context.newPage();
let stopReason = null;
try {
  const cdp = await context.newCDPSession(page);
  /* The guard: every request type that can carry a body is paused, decided and continued or failed. */
  /* A Chromium that does not know one of the types refuses the whole filter; drop exactly that one and say so. */
  let guarded = [...GUARDED_RESOURCE_TYPES];
  for (;;) {
    try { await cdp.send("Fetch.enable", { patterns: guarded.map(resourceType => ({ urlPattern: "*", resourceType, requestStage: "Request" })) }); break; }
    catch (error) {
      const unknown = /Unknown resource type in fetch filter: '([^']+)'/.exec(String(error))?.[1];
      if (!unknown || !guarded.includes(unknown) || guarded.length === 1) throw error;
      guarded = guarded.filter(type => type !== unknown);
    }
  }
  result.guard.resourceTypes = guarded;
  cdp.on("Fetch.requestPaused", async event => {
    result.guard.intercepted++;
    const decision = guardDecision({ method: event.request.method, url: event.request.url, postData: event.request.postData }, { writes });
    try {
      if (decision.action === "continue") await cdp.send("Fetch.continueRequest", { requestId: event.requestId });
      else {
        result.guard.refused.push({ at: new Date().toISOString(), method: event.request.method, url: event.request.url, reason: decision.reason, body: (event.request.postData ?? "").slice(0, 300) });
        await cdp.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" });
      }
    } catch { /* the page navigated away */ }
  });
  /* Belt and braces: every non-GET the page attempts is recorded whether or not the guard intercepted it (a worker's
   * request may not pass the page's Fetch domain), and on a read-only run the first one stops the run. */
  context.on("request", request => {
    const method = request.method();
    if (["GET", "HEAD", "OPTIONS"].includes(method)) return;
    result.guard.observedWrites.push({ at: new Date().toISOString(), method, url: request.url(), type: request.resourceType() });
    if (!writes) stopReason = `a ${method} was attempted on a read-only run`;
  });
  /* Wire bytes by category. */
  await cdp.send("Network.enable");
  const urls = new Map(), types = new Map(), wire = {}, counts = {};
  const category = (url, type) => {
    const u = url.replace(/^https?:\/\/[^/]+/, "");
    if (/kind=proxy/.test(u)) return "proxy";
    if (/kind=sprite/.test(u)) return "sprite";
    if (/kind=peaks/.test(u)) return "peaks";
    if (/\/api\/comfy\/view/.test(u)) return /\.(mp4|webm|mov|mkv)(&|$)/i.test(decodeURIComponent(u)) ? "full-take" : /\.(wav|mp3|m4a|flac|ogg|aac)(&|$)/i.test(decodeURIComponent(u)) ? "audio" : "image";
    if (type === "Script") return "script";
    if (type === "Stylesheet") return "style";
    if (type === "Font") return "font";
    if (type === "Document") return "document";
    if (/^\/api\//.test(u)) return "api";
    if (type === "Image") return "image-static";
    if (type === "Media") return "media-other";
    return "other";
  };
  let marker = null;
  /* `wire` sums dataReceived.encodedDataLength, the method of the earlier pb2 baseline, so the two compare. Per request
   * the probe also keeps loadingFinished's total (it includes headers and bodies Chromium reports only at the end), and
   * `complete` takes the larger of the two for each request; `byPath` groups that by route. */
  const received = new Map(), finished = new Map();
  const tally = (id, bytes) => {
    const key = category(urls.get(id) ?? "", types.get(id) ?? "");
    wire[key] = (wire[key] ?? 0) + bytes;
    if (marker) marker[key] = (marker[key] ?? 0) + bytes;
    received.set(id, (received.get(id) ?? 0) + bytes);
  };
  const pathKey = (url, type) => {
    const kind = category(url, type);
    if (["full-take", "image", "audio"].includes(kind)) return `/api/comfy/view (${kind})`;
    let parsed; try { parsed = new URL(url); } catch { return url.slice(0, 80); }
    const media = /kind=(\w+)/.exec(parsed.search)?.[1];
    return parsed.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":id").replace(/\/[0-9a-f]{64}\b/g, "/:sha") + (media ? `?kind=${media}` : "");
  };
  cdp.on("Network.requestWillBeSent", event => { urls.set(event.requestId, event.request.url); types.set(event.requestId, event.type ?? ""); const k = category(event.request.url, event.type ?? ""); counts[k] = (counts[k] ?? 0) + 1; });
  cdp.on("Network.dataReceived", event => tally(event.requestId, event.encodedDataLength || 0));
  cdp.on("Network.loadingFinished", event => finished.set(event.requestId, event.encodedDataLength || 0));
  const completeWire = () => {
    const byCategory = {}, byPath = {};
    for (const id of new Set([...received.keys(), ...finished.keys(), ...urls.keys()])) {
      const bytes = Math.max(received.get(id) ?? 0, finished.get(id) ?? 0), url = urls.get(id) ?? "", type = types.get(id) ?? "";
      const k = category(url, type), p = pathKey(url, type);
      byCategory[k] = (byCategory[k] ?? 0) + bytes;
      byPath[p] = { bytes: (byPath[p]?.bytes ?? 0) + bytes, requests: (byPath[p]?.requests ?? 0) + 1 };
    }
    const top = Object.fromEntries(Object.entries(byPath).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 25));
    return { total: Object.values(byCategory).reduce((a, b) => a + b, 0), byCategory, topPaths: top };
  };
  page.on("console", message => { if (message.type() === "error") result.consoleErrors.push(message.text().slice(0, 300)); });
  page.on("pageerror", error => result.consoleErrors.push(`pageerror: ${String(error).slice(0, 300)}`));
  const snapshotWire = () => Object.fromEntries(Object.entries(wire).map(([k, v]) => [k, v]));

  /* The cut, read once (GET), for the instance -> source map the A/V offset pairs on. */
  const reading = await (await context.request.get(`${base}/api/projects/${args.project}/edit-sequence`)).json();
  const sourceOf = Object.fromEntries((reading.sequence?.instances ?? []).map(row => [row.id, row.sourceId]));
  const duration = reading.plan?.durationFrames ?? 0;
  result.cut = { expected: reading.expected, revision: reading.editor?.revision, durationFrames: duration, sources: reading.sequence?.sources?.length };

  /* 1. Load. */
  const t0 = Date.now();
  await page.goto(`${base}/projects/${args.project}?stage=edit`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForSelector(canvasSel, { timeout: 180000 });
  const mounted = (Date.now() - t0) / 1000;
  await page.waitForFunction(sel => document.querySelector(sel)?.dataset.presentedFrame === "0", canvasSel, { timeout: 180000, polling: 100 });
  result.load = { canvasMountedSeconds: mounted, frame0PresentedSeconds: (Date.now() - t0) / 1000 };
  if (Number(args["prewait-ms"] ?? 0) > 0) await page.waitForTimeout(Number(args["prewait-ms"]));
  result.load.wireAtFrame0 = snapshotWire();
  await page.screenshot({ path: path.join(out, "01-loaded.png") });
  if (stopReason) throw new Error(stopReason);

  /* 2. Playback. */
  const readState = () => page.evaluate(({ sel, sourceOf }) => {
    const c = document.querySelector(sel), readiness = document.querySelector("[data-preview-readiness]")?.getAttribute("data-preview-readiness");
    const timecode = document.querySelector('output[aria-label="Sequence timecode"]')?.textContent?.trim();
    const videos = [...document.querySelectorAll("video[data-editor-video]")].filter(v => !v.paused), audios = [...document.querySelectorAll("audio[data-editor-audio]")].filter(a => !a.paused);
    const pairs = [];
    for (const a of audios) {
      const v = videos.find(row => sourceOf[row.dataset.editorVideo] && sourceOf[row.dataset.editorVideo] === sourceOf[a.dataset.editorAudio]);
      if (v) pairs.push({ audio: a.dataset.editorAudio, offsetSeconds: a.currentTime - v.currentTime });
    }
    return { timecode, readiness, requested: c?.dataset.requestedFrame ?? null, presented: c?.dataset.presentedFrame ?? null,
      diagnostics: document.querySelector('[aria-label="Sequence preview diagnostics"]')?.textContent ?? null, playingVideos: videos.length, playingAudios: audios.length, pairs };
  }, { sel: canvasSel, sourceOf });
  const play = page.getByRole("button", { name: /^Play sequence$/ }).first();
  const startFrame = Number(await page.locator(canvasSel).getAttribute("data-requested-frame"));
  marker = {};
  const tp = Date.now(), samples = [];
  if (playSeconds > 0) await play.click();
  while (Date.now() - tp < playSeconds * 1000) {
    samples.push({ t: (Date.now() - tp) / 1000, ...(await readState()) });
    if (stopReason) throw new Error(stopReason);
    await page.waitForTimeout(250);
  }
  const pause = page.getByRole("button", { name: /^Pause sequence$/ }).first();
  if (await pause.isVisible().catch(() => false)) await pause.click();
  const wall = (Date.now() - tp) / 1000;
  await page.screenshot({ path: path.join(out, "02-after-playback.png") });
  const frames = samples.map(s => Number(s.requested)).filter(Number.isFinite);
  const offsets = samples.flatMap(s => s.pairs.map(p => p.offsetSeconds));
  const abs = offsets.map(Math.abs).sort((a, b) => a - b), pct = q => abs.length ? abs[Math.min(abs.length - 1, Math.floor(q * abs.length))] : null;
  const states = samples.reduce((m, s) => ({ ...m, [s.readiness]: (m[s.readiness] ?? 0) + 1 }), {});
  let stalls = 0, stallSeconds = 0, run = 0, longest = 0;
  for (let i = 1; i < samples.length; i++) {
    const advanced = Number(samples[i].requested) > Number(samples[i - 1].requested), step = samples[i].t - samples[i - 1].t;
    if (!advanced) run += step; else { if (run > 0.4) { stalls++; stallSeconds += run; longest = Math.max(longest, run); } run = 0; }
  }
  const lastDiag = samples.at(-1)?.diagnostics ?? "";
  result.playback = {
    startFrame, endFrame: frames.at(-1) ?? null, filmSeconds: frames.length ? (frames.at(-1) - startFrame) / (reading.sequence?.fps ?? 24) : null,
    wallSeconds: wall, samples: samples.length, states, stallsOver400ms: stalls, stallSeconds, longestStallSeconds: longest,
    skippedPreviewFrames: Number(/(\d+) skipped/.exec(lastDiag)?.[1] ?? NaN),
    avOffset: { pairedSamples: offsets.length, meanSeconds: offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : null,
      p50AbsSeconds: pct(0.5), p95AbsSeconds: pct(0.95), maxAbsSeconds: abs.at(-1) ?? null, over45ms: abs.filter(v => v > 0.045).length },
    wire: marker,
    /* Everything from navigation to the end of playback: the span an earlier playback baseline (pb2) measured. */
    cumulativeWire: snapshotWire(),
    cumulativeComplete: completeWire(),
  };
  marker = null;
  fs.writeFileSync(path.join(out, "playback-samples.json"), JSON.stringify(samples) + "\n");

  /* 3. Paused seeks: deterministic frames across the cut. */
  let seed = Number(args.seed ?? 7);
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const targets = Array.from({ length: seekCount }, () => Math.floor(next() * Math.max(1, duration - 1)));
  const seekRows = [];
  for (const frame of targets) {
    const input = page.locator('input[aria-label="Sequence playhead frame"]');
    const ts = Date.now();
    await input.fill(String(frame));
    await input.press("Enter");
    let presented = true;
    try { await page.waitForFunction(({ sel, f }) => document.querySelector(sel)?.dataset.presentedFrame === String(f), { sel: canvasSel, f: frame }, { timeout: 60000, polling: 50 }); }
    catch { presented = false; }
    const seconds = (Date.now() - ts) / 1000;
    const decoded = JSON.parse(await page.locator(canvasSel).getAttribute("data-decoded-sources") ?? "[]");
    const decoder = await page.locator(canvasSel).getAttribute("data-decoder");
    seekRows.push({ frame, presented, seconds, decoder, layers: decoded.length, exact: presented && decoded.length > 0 && decoded.every(r => r.requestedSourceFrame === r.decodedSourceFrame) });
    if (stopReason) throw new Error(stopReason);
  }
  const latencies = seekRows.filter(r => r.presented).map(r => r.seconds).sort((a, b) => a - b);
  result.seeks = { rows: seekRows, presented: latencies.length, exact: seekRows.filter(r => r.exact).length,
    p50Seconds: latencies[Math.floor(latencies.length / 2)] ?? null, maxSeconds: latencies.at(-1) ?? null };
  await page.screenshot({ path: path.join(out, "03-after-seeks.png") });

  /* 4. Source monitor on N takes. */
  result.sourceMonitor = [];
  if (sourceTakes > 0) {
    const bin = page.locator("#sequence-source-bin");
    if (!(await bin.isVisible().catch(() => false))) await page.getByRole("button", { name: /^Sources$/ }).first().click();
    await bin.waitFor({ state: "visible", timeout: 30000 });
    const buttons = bin.locator("button[title]:visible");
    const total = await buttons.count();
    const picks = [0, Math.floor(total / 2), total - 1].slice(0, sourceTakes).filter((v, i, all) => v >= 0 && all.indexOf(v) === i);
    for (const index of picks) {
      const button = buttons.nth(index), label = await button.getAttribute("title");
      const ts = Date.now();
      await button.click();
      /* Choosing a source does not switch the monitor; the artist presses the Source tab, and so does the probe. */
      const tab = page.getByRole("tab", { name: /^Source$/ }).first();
      if ((await tab.getAttribute("aria-selected").catch(() => null)) !== "true") await tab.click();
      let ok = true;
      try {
        await page.waitForFunction(() => { const m = document.querySelector('[aria-label="Sequence source monitor"]'), v = m?.querySelector("video");
          return !!m && !m.classList.contains("hidden") && !!v && v.readyState >= 2 && v.videoWidth > 0; }, null, { timeout: 60000, polling: 100 });
      } catch { ok = false; }
      const facts = await page.evaluate(() => { const m = document.querySelector('[aria-label="Sequence source monitor"]'), v = m?.querySelector("video");
        return v ? { visible: !m.classList.contains("hidden"), readyState: v.readyState, videoWidth: v.videoWidth, videoHeight: v.videoHeight, duration: v.duration,
          src: (v.currentSrc || "").replace(/^https?:\/\/[^/]+/, "").slice(0, 160), error: v.error?.code ?? null } : null; });
      result.sourceMonitor.push({ label, decoded: ok, seconds: (Date.now() - ts) / 1000, ...facts });
      await page.screenshot({ path: path.join(out, `04-source-${index}.png`) });
      if (stopReason) throw new Error(stopReason);
    }
    const back = page.getByRole("button", { name: /^Back to Program$/ }).first();
    if (await back.isVisible().catch(() => false)) await back.click();
  }

  result.wire = { total: Object.values(wire).reduce((a, b) => a + b, 0), byCategory: wire, requestsByCategory: counts, complete: completeWire() };
  result.writesAttempted = result.guard.observedWrites.length;
  result.status = stopReason ? "FAILED" : result.writesAttempted === 0 || writes ? "PASSED" : "FAILED";
} catch (error) {
  result.error = String(error?.stack ?? error).slice(0, 2000);
  await page.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
} finally {
  result.finishedAt = new Date().toISOString();
  save();
  await browser.close();
}
const mb = v => v == null ? "?" : (v / 1e6).toFixed(1);
console.log(JSON.stringify({ status: result.status, writesAttempted: result.writesAttempted, error: result.error?.slice(0, 300),
  load: result.load && { mounted: result.load.canvasMountedSeconds, frame0: result.load.frame0PresentedSeconds },
  playback: result.playback && { film: result.playback.filmSeconds?.toFixed(2), wall: result.playback.wallSeconds.toFixed(2), states: result.playback.states, stalls: result.playback.stallsOver400ms, av: result.playback.avOffset },
  seeks: result.seeks && { presented: result.seeks.presented, exact: result.seeks.exact, p50: result.seeks.p50Seconds, max: result.seeks.maxSeconds },
  source: result.sourceMonitor?.map(r => ({ decoded: r.decoded, s: r.seconds })),
  wireMB: result.wire && Object.fromEntries(Object.entries(result.wire.byCategory).map(([k, v]) => [k, mb(v)])), totalMB: mb(result.wire?.total) }, null, 1));
process.exit(result.status === "PASSED" ? 0 : 1);
