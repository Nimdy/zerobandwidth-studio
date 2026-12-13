#!/usr/bin/env python3
"""Headless Firefox driver for the editor's real-media acceptance (zs#2): codec probe, viewports, paused frames.

The Spark's Playwright shell cannot decode H.264, so the Program and Source monitors are driven in the installed
Firefox through geckodriver, with a stdlib W3C client (the F14-B/M3 pattern). Run it INSIDE the same CPU fence as the
sandbox it drives, so the browser can reach nothing but the fence's ports. It has three steps:

  probe     canPlayType for H.264 (baseline/main/high) and AAC, WebCodecs `VideoDecoder.isConfigSupported`, then a REAL
            decode of one take through the sandbox (readyState >= 2, videoWidth/videoHeight) and of its sound.
  open      at each viewport (default 1314x969, 1440x900, 1920x1080; the inner size is set exactly and both inner and
            outer sizes are recorded) open the project's Edit stage, wait until the Program canvas PRESENTS frame 0
            (`data-presented-frame`, set only when every decoder is at its exact frame), then record the decoded
            sources, horizontal overflow, where the transport controls sit, a screenshot, a full-page screenshot, the
            page text and the canvas itself at its native size (canvas.toDataURL).
  seek      at the last viewport, type each frame into "Sequence playhead frame", press Enter and wait until that frame
            is presented; record the time it took and whether every layer's decoded source frame equals the
            requested one, then save the canvas.

Every non-GET request the page makes (fetch, XMLHttpRequest, sendBeacon) is logged to actions.jsonl with its request
and response heads; a dry run must log none. Screens are named NN-step-<viewport>{,-full}.png with NN-step-<viewport>.txt.

Usage: firefox-driver.py --base http://127.0.0.1:PORT --project ID --out DIR [--steps probe,open,seek]
                         [--viewports 1314x969,1440x900,1920x1080] [--seek-frames 500,1076] [--probe-media URL]
                         [--firefox PATH] [--geckodriver PATH] [--driver-port P] [--marionette-port P] [--timeout S]
"""
import argparse
import base64
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ELEMENT = "element-6066-11e4-a52e-4f735466cecf"
FIREFOX = "/snap/firefox/current/usr/lib/firefox/firefox"
GECKODRIVER = "/snap/firefox/current/usr/lib/firefox/geckodriver"
CANVAS = 'document.querySelector(\'canvas[aria-label="Sequence program picture"]\')'
PLAYHEAD = 'document.querySelector(\'input[aria-label="Sequence playhead frame"]\')'
OBSERVE = r"""
if (!window.__zb) {
  window.__zb = { errors: [], actions: [] };
  addEventListener('error', e => window.__zb.errors.push(String(e.message || 'resource error')));
  addEventListener('unhandledrejection', e => window.__zb.errors.push(String(e.reason)));
  const ce = console.error; console.error = (...a) => { window.__zb.errors.push(a.map(String).join(' ').slice(0, 400)); ce(...a); };
  const head = v => typeof v === 'string' ? v.slice(0, 400) : v == null ? null : '[' + (v.constructor && v.constructor.name) + ']';
  const of = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const method = String(init.method || (input && input.method) || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') return of(input, init);
    const row = { at: new Date().toISOString(), via: 'fetch', method, url: String(input && input.url || input), request: head(init.body) };
    window.__zb.actions.push(row);
    const r = await of(input, init);
    row.status = r.status; try { row.response = (await r.clone().text()).slice(0, 400); } catch (e) { row.response = null; }
    return r;
  };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__zb = { method: String(m).toUpperCase(), url: String(u) }; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    const meta = this.__zb;
    if (meta && meta.method !== 'GET' && meta.method !== 'HEAD') {
      const row = { at: new Date().toISOString(), via: 'xhr', method: meta.method, url: meta.url, request: head(b) };
      window.__zb.actions.push(row);
      this.addEventListener('loadend', () => { row.status = this.status; row.response = String(this.responseText || '').slice(0, 400); });
    }
    return send.apply(this, arguments);
  };
  if (navigator.sendBeacon) { const sb = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, d) => { window.__zb.actions.push({ at: new Date().toISOString(), via: 'beacon', method: 'POST', url: String(u), request: head(d) }); return sb(u, d); }; }
}
return true;
"""


class Driver:
    def __init__(self, port):
        self.port, self.session = port, None

    def call(self, method, path, value=None, timeout=120):
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method,
                                         data=None if value is None else json.dumps(value).encode(),
                                         headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                result = json.load(response).get("value")
        except urllib.error.HTTPError as error:
            raise RuntimeError(error.read().decode()[:2000]) from error
        if isinstance(result, dict) and result.get("error"):
            raise RuntimeError(json.dumps(result)[:2000])
        return result

    def s(self, path):
        return f"/session/{self.session}{path}"

    def js(self, script, args=None, timeout=120):
        return self.call("POST", self.s("/execute/sync"), {"script": script, "args": args or []}, timeout)

    def js_async(self, script, args=None, timeout=180):
        return self.call("POST", self.s("/execute/async"), {"script": script, "args": args or []}, timeout)

    def go(self, url):
        self.call("POST", self.s("/url"), {"url": url}, timeout=300)

    def wait(self, script, label, seconds):
        deadline, last = time.monotonic() + seconds, None
        while time.monotonic() < deadline:
            try:
                last = self.js(script)
                if last:
                    return last
            except RuntimeError as error:
                last = str(error)[:300]
            time.sleep(0.2)
        raise TimeoutError(f"{label} (last: {str(last)[:300]})")

    def inner_size(self, width, height):
        """Set the window so innerWidth x innerHeight is exactly width x height; return both sizes."""
        self.call("POST", self.s("/window/rect"), {"width": width, "height": height})
        inner = self.js("return [innerWidth, innerHeight]")
        self.call("POST", self.s("/window/rect"), {"width": 2 * width - inner[0], "height": 2 * height - inner[1]})
        self.wait(f"return innerWidth === {width} && innerHeight === {height}", f"exact {width}x{height} viewport", 20)
        rect = self.call("GET", self.s("/window/rect"))
        return {"inner": [width, height], "outer": [rect["width"], rect["height"]]}

    def screenshot(self, path, full=False):
        data = self.call("GET", self.s("/moz/screenshot/full" if full else "/screenshot"), timeout=180)
        path.write_bytes(base64.b64decode(data))

    def element(self, script):
        found = self.js(script)
        if not (isinstance(found, dict) and ELEMENT in found):
            raise RuntimeError("element missing: " + script[:200])
        return found[ELEMENT]


def media_probe(d, media_url, out):
    result = d.js("""
      const v = document.createElement('video'), a = document.createElement('audio');
      const kinds = {h264Baseline: 'video/mp4; codecs="avc1.42E01E"', h264Main: 'video/mp4; codecs="avc1.4D401E"',
        h264High: 'video/mp4; codecs="avc1.640028"', aac: 'audio/mp4; codecs="mp4a.40.2"', mp3: 'audio/mpeg', webm: 'video/webm; codecs="vp9"'};
      const out = {}; for (const [k, t] of Object.entries(kinds)) out[k] = (k === 'aac' || k === 'mp3' ? a : v).canPlayType(t);
      out.userAgent = navigator.userAgent; out.webcodecs = typeof VideoDecoder === 'function'; out.audioDecoder = typeof AudioDecoder === 'function';
      return out;""")
    if result.get("webcodecs"):
        result["webcodecsH264High1088"] = d.js_async("""
          const done = arguments[arguments.length - 1];
          VideoDecoder.isConfigSupported({codec: 'avc1.640028', codedWidth: 1920, codedHeight: 1088}).then(r => done(r.supported), e => done('error: ' + e));""")
    if media_url:
        for tag in ("video", "audio"):
            result[f"{tag}Decode"] = d.js_async("""
              const [tag, url] = arguments, done = arguments[arguments.length - 1], m = document.createElement(tag), t0 = performance.now();
              m.muted = true; m.preload = 'auto'; m.src = url; document.body.appendChild(m);
              const finish = ok => done({ok, readyState: m.readyState, videoWidth: m.videoWidth || null, videoHeight: m.videoHeight || null,
                duration: m.duration, error: m.error ? m.error.code + ' ' + (m.error.message || '') : null, ms: Math.round(performance.now() - t0)});
              m.addEventListener('loadeddata', () => finish(m.readyState >= 2), {once: true});
              m.addEventListener('error', () => finish(false), {once: true});
              setTimeout(() => finish(false), 60000);""", [tag, media_url], timeout=90)
    (out / "codec-probe.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


def page_facts(d):
    return d.js("""
      const box = e => { if (!e) return null; const r = e.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(Math.min(Math.max(cx, 0), innerWidth - 1), Math.min(Math.max(cy, 0), innerHeight - 1));
        return {x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
          inViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, centreHitsItself: !!hit && (hit === e || e.contains(hit))}; };
      const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
      const c = document.querySelector('canvas[aria-label="Sequence program picture"]');
      return {innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth, scrollHeight: document.documentElement.scrollHeight,
        canvas: c && {...box(c), requestedFrame: c.dataset.requestedFrame ?? null, presentedFrame: c.dataset.presentedFrame ?? null,
          decoder: c.dataset.decoder ?? null, decodedSources: JSON.parse(c.dataset.decodedSources || '[]'), width: c.width, height: c.height},
        controls: {play: box(button('Play sequence') || button('Pause sequence')), playhead: box(document.querySelector('input[aria-label="Sequence playhead frame"]')),
          timecode: box(document.querySelector('output[aria-label="Sequence timecode"]')), previousFrame: box(button('Previous sequence frame')),
          nextFrame: box(button('Next sequence frame'))},
        readiness: document.querySelector('[data-preview-readiness]')?.getAttribute('data-preview-readiness') ?? null,
        timecode: document.querySelector('output[aria-label="Sequence timecode"]')?.textContent ?? null,
        alerts: [...document.querySelectorAll('[role="alert"]')].map(e => e.textContent.trim()).filter(Boolean).slice(0, 10),
        title: document.title};""")


def save_canvas(d, path):
    data = d.js(f"const c = {CANVAS}; return c ? c.toDataURL('image/png') : null")
    if data and data.startswith("data:image/png;base64,"):
        path.write_bytes(base64.b64decode(data.split(",", 1)[1]))
        return True
    return False


def drain_actions(d, log):
    rows = d.js("const z = window.__zb; if (!z) return {actions: [], errors: []}; const r = {actions: z.actions.splice(0), errors: z.errors.splice(0)}; return r;")
    with log.open("a") as stream:
        for row in rows["actions"]:
            stream.write(json.dumps(row) + "\n")
    return rows


def open_editor(d, base, project, timeout):
    d.go(f"{base}/projects/{project}?stage=edit")
    d.js(OBSERVE)
    t0 = time.monotonic()
    d.wait(f"return !!{CANVAS}", "Program canvas mounted", timeout)
    mounted = time.monotonic() - t0
    d.wait(f"return {CANVAS}?.dataset.presentedFrame === '0'", "frame 0 presented", timeout)
    return {"canvasMountedSeconds": round(mounted, 2), "frame0PresentedSeconds": round(time.monotonic() - t0, 2)}


def seek(d, frame, timeout):
    playhead = d.element(f"return {PLAYHEAD}")
    t0 = time.monotonic()
    d.call("POST", d.s(f"/element/{playhead}/clear"), {})
    d.call("POST", d.s(f"/element/{playhead}/value"), {"text": f"{frame}"})
    d.wait(f"return {CANVAS}?.dataset.requestedFrame === '{frame}'", f"frame {frame} requested", timeout)
    d.wait(f"return {CANVAS}?.dataset.presentedFrame === '{frame}'", f"frame {frame} presented", timeout)
    seconds = time.monotonic() - t0
    facts = d.js(f"const c = {CANVAS}; return {{decoder: c.dataset.decoder, decoded: JSON.parse(c.dataset.decodedSources || '[]')}}")
    exact = bool(facts["decoded"]) and all(row["requestedSourceFrame"] == row["decodedSourceFrame"] for row in facts["decoded"])
    return {"frame": frame, "presentedSeconds": round(seconds, 2), "exact": exact, "layers": len(facts["decoded"]), **facts}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--steps", default="probe,open,seek")
    parser.add_argument("--viewports", default="1314x969,1440x900,1920x1080")
    parser.add_argument("--seek-frames", default="500,1076")
    parser.add_argument("--probe-media", help="a take URL for the real decode (default: the cut's first source)")
    parser.add_argument("--firefox", default=FIREFOX)
    parser.add_argument("--geckodriver", default=GECKODRIVER)
    parser.add_argument("--driver-port", type=int, default=37192)
    parser.add_argument("--marionette-port", type=int, default=37193)
    parser.add_argument("--timeout", type=int, default=240)
    args = parser.parse_args()
    out, steps = args.out.absolute(), [s.strip() for s in args.steps.split(",") if s.strip()]
    out.mkdir(mode=0o700, parents=True)
    actions = out / "actions.jsonl"
    actions.touch()
    result = {"schema": "zb-editor-firefox-driver/v1", "base": args.base, "project": args.project, "steps": steps, "status": "FAILED"}
    driver, started = Driver(args.driver_port), time.monotonic()
    log = (out / "geckodriver.log").open("xb")
    process = None
    try:
        process = subprocess.Popen([args.geckodriver, "--host", "127.0.0.1", "--port", str(args.driver_port), "--marionette-host",
                                    "127.0.0.1", "--marionette-port", str(args.marionette_port)], stdout=log, stderr=subprocess.STDOUT,
                                   close_fds=True, start_new_session=True)
        deadline = time.monotonic() + 20
        while True:
            try:
                driver.call("GET", "/status", timeout=5)
                break
            except OSError:
                if process.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("geckodriver did not start")
                time.sleep(0.2)
        prefs = {"layers.acceleration.disabled": True, "gfx.webrender.software": True, "webgl.disabled": True,
                 "dom.webgpu.enabled": False, "media.hardware-video-decoding.enabled": False, "media.autoplay.default": 0,
                 "network.trr.mode": 5, "network.captive-portal-service.enabled": False, "network.connectivity-service.enabled": False,
                 "toolkit.telemetry.enabled": False, "datareporting.healthreport.uploadEnabled": False, "extensions.update.enabled": False,
                 "services.settings.server": "data:,#remote-settings-dummy/v1", "app.normandy.enabled": False,
                 "app.shield.optoutstudies.enabled": False, "extensions.blocklist.enabled": False,
                 "browser.safebrowsing.malware.enabled": False, "browser.safebrowsing.phishing.enabled": False,
                 "network.proxy.type": 0}
        session = driver.call("POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "firefox", "pageLoadStrategy": "eager",
                              "timeouts": {"script": 300000, "pageLoad": 300000},
                              "moz:firefoxOptions": {"binary": args.firefox, "args": ["-headless"], "prefs": prefs}}}}, timeout=120)
        driver.session = session["sessionId"]
        result["browser"] = {k: session["capabilities"].get(k) for k in ("browserName", "browserVersion", "platformName")}
        viewports = [tuple(int(n) for n in v.split("x")) for v in args.viewports.split(",") if v]
        if "probe" in steps:
            driver.inner_size(*viewports[-1])
            media = args.probe_media
            if not media:
                cut = json.load(urllib.request.urlopen(f"{args.base}/api/projects/{args.project}/edit-sequence", timeout=120))
                ref = cut["sequence"]["sources"][0]["ref"]
                media = f"{args.base}/api/comfy/view?" + urllib.parse.urlencode({"filename": ref["filename"], "subfolder": ref.get("subfolder", ""), "type": ref.get("type", "output")})
            # A same-origin page: WebCodecs is exposed only in a secure context, which about:blank is not.
            driver.go(f"{args.base}/zb-codec-probe-not-a-page")
            result["probe"] = media_probe(driver, media, out)
            result["probe"]["media"] = media
        n = 1
        if "open" in steps or "seek" in steps:
            result["viewports"] = []
            for width, height in (viewports if "open" in steps else viewports[-1:]):
                name = f"{width}x{height}"
                size = driver.inner_size(width, height)
                row = {"viewport": name, **size}
                try:
                    row.update(open_editor(driver, args.base, args.project, args.timeout))
                    row["presented"] = True
                except (TimeoutError, RuntimeError) as error:
                    row.update(presented=False, error=str(error)[:500])
                time.sleep(1)
                row["facts"] = page_facts(driver)
                stem = f"{n:02d}-open-{name}"
                driver.screenshot(out / f"{stem}.png")
                driver.screenshot(out / f"{stem}-full.png", full=True)
                (out / f"{stem}.txt").write_text(driver.js("return document.body.innerText"))
                row["canvasSaved"] = save_canvas(driver, out / f"{stem}-canvas.png")
                drained = drain_actions(driver, actions)
                row["writes"], row["consoleErrors"] = len(drained["actions"]), drained["errors"][:20]
                result["viewports"].append(row)
                n += 1
        if "seek" in steps:
            result["seeks"] = []
            for frame in [int(f) for f in args.seek_frames.split(",") if f]:
                try:
                    row = seek(driver, frame, args.timeout)
                except (TimeoutError, RuntimeError) as error:
                    row = {"frame": frame, "exact": False, "error": str(error)[:500]}
                stem = f"{n:02d}-seek-{frame}"
                driver.screenshot(out / f"{stem}.png")
                row["canvasSaved"] = save_canvas(driver, out / f"{stem}-canvas.png")
                drained = drain_actions(driver, actions)
                row["writes"], row["consoleErrors"] = len(drained["actions"]), drained["errors"][:20]
                result["seeks"].append(row)
                n += 1
        writes = sum(1 for line in actions.read_text().splitlines() if line.strip())
        result["writes"] = writes
        ok_open = all(row.get("presented") for row in result.get("viewports", [])) if ("open" in steps or "seek" in steps) else True
        ok_seek = all(row.get("exact") for row in result.get("seeks", [])) if "seek" in steps else True
        result["status"] = "PASSED" if ok_open and ok_seek and writes == 0 else "FAILED"
    except BaseException as error:  # noqa: BLE001 - every failure is recorded with what the page showed
        result["error"] = repr(error)[:2000]
        if driver.session:
            try:
                result["failureText"] = driver.js("return document.body ? document.body.innerText : ''")[:20000]
                driver.screenshot(out / "failure.png")
            except BaseException as capture:  # noqa: BLE001
                result["captureError"] = repr(capture)[:500]
    finally:
        if driver.session:
            try:
                driver.call("DELETE", f"/session/{driver.session}", timeout=30)
            except BaseException:  # noqa: BLE001
                pass
        if process is not None and process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
        log.close()
        result["seconds"] = round(time.monotonic() - started, 1)
        (out / "RESULT.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps({"status": result["status"], "writes": result.get("writes"), "error": result.get("error")}), flush=True)
    return 0 if result["status"] == "PASSED" else 1


if __name__ == "__main__":
    sys.exit(main())
