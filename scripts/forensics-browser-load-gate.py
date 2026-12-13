#!/usr/bin/env python3
"""Load a disposable production build using native Firefox, without backend access.

This is a UI integration gate, not service availability or scientific evidence.
Run inside the same CPU/device, filesystem and private-network fence as the
disposable Next server. Only /rnd/forensics and compiled static assets reach
that server. All API responses are explicitly labeled deterministic fixtures;
no API request or mutation is forwarded. No browser/dependency install occurs.
Firefox Remote Settings uses its installed offline automation URL. Every TLS
tunnel remains denied with HTTP 403 and fails this gate.
"""
import argparse
import base64
import copy
import datetime
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request


CASE_ID = "isolated-browser-fixture"
SCENE_PATH = "/api/forensics/research-scenes/lego-30k"
NAV_PREFETCH_PATHS = frozenset(("/rnd", "/styles", "/canvas", "/projects", "/signal"))
OBSERVER = """<script>
window.__zbLoadGate={errors:[]};
addEventListener('error',e=>window.__zbLoadGate.errors.push(String(e.message||'resource error')));
addEventListener('unhandledrejection',e=>window.__zbLoadGate.errors.push(String(e.reason)));
const originalError=console.error;
console.error=(...a)=>{window.__zbLoadGate.errors.push(a.map(String).join(' '));originalError(...a)};
</script>"""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n")


def fixtures(scene):
    case = {"id": CASE_ID, "title": "ISOLATED UI FIXTURE — no forensic evidence",
            "status": "open", "createdAt": "2026-10-25T00:00:00.000Z"}
    evidence = {"id": "isolated-evidence-fixture", "originalFilename": "UI fixture (no source bytes)",
                "declaredMime": None, "receivedAt": case["createdAt"],
                "original": {"id": "isolated-original-fixture", "sha256": "0" * 64, "byteLength": 0}}
    ids = ["container", "metadata", "c2pa", "native-frames", "image-measurements",
           "frame-selection", "scene-geometry", "arc-analysis"]
    analyzers = [{"id": name, "label": name, "description": "Isolated browser fixture; execution unavailable.",
                  "available": False, "reason": "No live backend in this UI gate.", "defaultParameters": {},
                  "resources": {}, "revision": None, "capabilities": {}} for name in ids]
    return {
        "/api/forensics/cases": {"cases": [case]},
        f"/api/forensics/cases/{CASE_ID}": {"case": case, "evidence": [evidence], "experiments": [],
                                            "attempts": [], "receipts": [], "audit": [], "acquisitions": []},
        "/api/forensics/analyzers": {"analyzers": analyzers, "service": {"available": False,
                                         "reason": "ISOLATED UI FIXTURE; no production backend."}},
        SCENE_PATH: scene,
        "/api/health": {"online": False, "url": "isolated-fixture", "profileId": "dgx-spark",
                         "hostLabel": "ISOLATED UI FIXTURE"},
        "/api/gpu": {"available": False},
        "/api/status": {"batch": None, "separation": None, "gpuJob": None, "brain": False},
        "/api/queue": {"items": [], "comfyReachable": False},
        "/api/radio": {"tracks": []},
        "/api/director": {"ledger": [], "findings": [], "pipeline": [], "project": None,
                           "stats": {"open": 0, "blocks": 0, "rewarded": 0, "corrected": 0},
                           "evidenceEpoch": "isolated-ui-fixture", "review": {"state": "not-run", "completedAt": None},
                           "brainOnline": False},
    }


class WebDriver:
    def __init__(self, port):
        self.origin = f"http://127.0.0.1:{port}"
        self.session = None

    def call(self, method, path, value=None):
        data = None if value is None else json.dumps(value).encode()
        request = urllib.request.Request(self.origin + path, data=data, method=method,
                                         headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                result = json.load(response)
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"WebDriver {method} {path}: {error.read().decode()}") from error
        value = result.get("value")
        if isinstance(value, dict) and value.get("error"):
            raise RuntimeError(value)
        return value

    def execute(self, script):
        return self.call("POST", f"/session/{self.session}/execute/sync", {"script": script, "args": []})

    def wait(self, script, label, seconds=25):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if self.execute(script):
                return
            time.sleep(0.1)
        raise RuntimeError(f"Browser assertion timed out: {label}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", required=True, help="Disposable Next origin, 127.0.0.1 high port only")
    parser.add_argument("--scene-fixture", required=True, type=Path, help="Preserved metadata JSON; never changed")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--firefox", default="/snap/firefox/current/usr/lib/firefox/firefox")
    parser.add_argument("--geckodriver", default="/snap/firefox/current/usr/lib/firefox/geckodriver")
    parser.add_argument("--proxy-port", type=int, default=37192)
    parser.add_argument("--driver-port", type=int, default=37193)
    parser.add_argument("--marionette-port", type=int, default=37194)
    args = parser.parse_args()
    upstream = urllib.parse.urlsplit(args.upstream)
    if upstream.scheme != "http" or upstream.hostname != "127.0.0.1" or not upstream.port or upstream.port < 20000 or upstream.path not in ("", "/"):
        raise SystemExit("Only a disposable 127.0.0.1 high-port upstream is admitted")
    ports = [upstream.port, args.proxy_port, args.driver_port, args.marionette_port]
    if len(set(ports)) != 4 or any(not 20000 <= port <= 65535 for port in ports):
        raise SystemExit("Four distinct, explicit high ports are required")
    if os.environ.get("ZB_CPU_DEVICE_FENCE") != "landlock-device-tools/v2":
        raise SystemExit("Inherited CPU kernel device fence is required")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    original = args.scene_fixture.read_bytes()
    scene = copy.deepcopy(json.loads(original))
    scene["navigation"]["enabled"] = False
    scene["navigation"]["reason"] = "ISOLATED UI FIXTURE: no live backend; GPU rendering unavailable."
    # Preserve the input evidence. Omit historical image URLs in this in-memory
    # fixture rather than synthesizing pixels or connecting to the live archive.
    for camera in scene["cameras"]:
        camera["source"] = None
        camera["retained"] = {}
    scene["limitations"].append("ISOLATED UI FIXTURE: historical image assets omitted; no new render.")
    responses = fixtures(scene)
    write_json(output / "disabled-scene-fixture.json", scene)
    requests = []
    failures = []
    request_lock = threading.Lock()
    document_started = threading.Event()
    stop = threading.Event()

    def request_record(method, path):
        with request_lock:
            if method == "GET" and path == "/rnd/forensics":
                document_started.set()
            entry = {"method": method, "path": path, "forwarded": False,
                     "timestampUtc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                     "monotonicNs": time.monotonic_ns(),
                     "phase": "application" if document_started.is_set() else "browser-startup"}
            requests.append(entry)
            return entry

    class Proxy(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, status, content, content_type):
            self.send_response(status)
            self.send_header("content-type", content_type)
            self.send_header("content-length", str(len(content)))
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            entry = request_record("GET", parsed.path)
            entry.update({"query": parsed.query, "rsc": self.headers.get("RSC"),
                          "nextRouterPrefetch": self.headers.get("Next-Router-Prefetch")})
            if parsed.netloc and parsed.netloc != f"127.0.0.1:{self.server.server_port}":
                failures.append({**entry, "error": "External network request denied"})
                return self.respond(403, b"External network denied", "text/plain")
            path = parsed.path
            if path in responses:
                entry["fixture"] = True
                return self.respond(200, json.dumps(responses[path]).encode(), "application/json")
            if path == "/api/comfy/events":
                entry["fixture"] = True
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.send_header("cache-control", "no-store")
                self.end_headers()
                try:
                    while not stop.is_set():
                        self.wfile.write(b": isolated UI fixture; no Comfy connection\n\n")
                        self.wfile.flush()
                        stop.wait(1)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return
            if path == "/favicon.ico":
                return self.respond(204, b"", "image/x-icon")
            if path in NAV_PREFETCH_PATHS and (entry["rsc"] == "1" or entry["nextRouterPrefetch"] == "1"):
                entry["fixture"] = True
                entry["fixtureReason"] = "Global navigation prefetch suppressed; unrelated page not loaded"
                return self.respond(204, b"", "text/x-component")
            if path not in ("/rnd/forensics", "/icon.svg") and not path.startswith("/_next/static/"):
                failures.append({**entry, "error": "Unexpected request denied"})
                return self.respond(403, b"Unexpected route denied", "text/plain")
            connection = http.client.HTTPConnection("127.0.0.1", upstream.port, timeout=30)
            try:
                target = path + (("?" + parsed.query) if parsed.query else "")
                connection.request("GET", target, headers={"host": upstream.netloc, "accept-encoding": "identity"})
                response = connection.getresponse()
                content = response.read()
                kind = response.getheader("content-type", "application/octet-stream")
                entry.update({"forwarded": True, "status": response.status, "sha256": digest(content)})
                if response.status != 200:
                    failures.append({**entry, "error": "Disposable asset/route failed"})
                if path == "/rnd/forensics":
                    (output / "production-route.html").write_bytes(content)
                    content = content.replace(b"<head>", b"<head>" + OBSERVER.encode(), 1)
                    if b"window.__zbLoadGate" not in content:
                        raise RuntimeError("Could not insert browser error observer")
                self.respond(response.status, content, kind)
            except Exception as error:
                failures.append({**entry, "error": str(error)})
                self.respond(502, str(error).encode(), "text/plain")
            finally:
                connection.close()

        def do_POST(self):
            entry = request_record(self.command, self.path)
            failures.append({**entry, "error": "Mutation denied"})
            self.respond(403, b"Mutation denied", "text/plain")

        do_DELETE = do_POST
        do_PUT = do_POST
        do_PATCH = do_POST

        def do_CONNECT(self):
            entry = request_record("CONNECT", self.path)
            entry["denied"] = True
            failures.append({**entry, "error": "External TLS tunnel denied"})
            self.respond(403, b"External TLS tunnel denied", "text/plain")

    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", args.proxy_port), Proxy)
    proxy.daemon_threads = True
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    driver_port = args.driver_port
    driver = WebDriver(driver_port)
    driver_log = (output / "geckodriver.log").open("wb")
    process = subprocess.Popen([args.geckodriver, "--host", "127.0.0.1", "--port", str(driver_port),
                                "--marionette-host", "127.0.0.1", "--marionette-port", str(args.marionette_port)],
                               stdout=driver_log, stderr=subprocess.STDOUT, start_new_session=True,
                               env={**os.environ, "MOZ_HEADLESS": "1", "MOZ_REMOTE_SETTINGS_DEVTOOLS": "1"})
    result = {"schema": "forensics-isolated-browser-load/v1", "verdict": "FAIL", "fixtureOnly": True,
              "inputMetadataSha256": digest(original), "upstream": args.upstream,
              "upstreamApiForwarding": False, "gpuExecution": False, "productionServiceAccess": False,
              "htmlErrorObserverInjected": True, "compiledClientCodeModified": False,
              "viewport": {"width": 1920, "height": 1080}, "checks": []}
    try:
        deadline = time.monotonic() + 15
        while True:
            try:
                driver.call("GET", "/status")
                break
            except (OSError, RuntimeError):
                if process.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Native geckodriver did not become ready")
                time.sleep(0.1)
        prefs = {"layers.acceleration.disabled": True, "gfx.webrender.software": True,
                 "webgl.disabled": True, "dom.webgpu.enabled": False,
                 "media.hardware-video-decoding.enabled": False,
                 "network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": proxy.server_port,
                 "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": proxy.server_port,
                 "network.proxy.no_proxies_on": "", "network.proxy.allow_hijacking_localhost": True,
                 "network.trr.mode": 5, "network.captive-portal-service.enabled": False,
                 "network.connectivity-service.enabled": False, "toolkit.telemetry.enabled": False,
                 "datareporting.healthreport.uploadEnabled": False, "extensions.update.enabled": False,
                 "services.settings.server": "data:,#remote-settings-dummy/v1", "app.normandy.enabled": False,
                 "app.shield.optoutstudies.enabled": False, "extensions.blocklist.enabled": False,
                 "browser.safebrowsing.malware.enabled": False, "browser.safebrowsing.phishing.enabled": False}
        session = driver.call("POST", "/session", {"capabilities": {"alwaysMatch": {
            "browserName": "firefox", "moz:firefoxOptions": {"binary": args.firefox,
            "args": ["-headless"], "prefs": prefs}}}})
        driver.session = session["sessionId"]
        result["browserCapabilities"] = session["capabilities"]
        driver.call("POST", f"/session/{driver.session}/window/rect", {"width": 1920, "height": 1080})
        dimensions = driver.execute("return {width:innerWidth,height:innerHeight}")
        driver.call("POST", f"/session/{driver.session}/window/rect",
                    {"width": 3840 - dimensions["width"], "height": 2160 - dimensions["height"]})
        result["viewport"] = driver.execute("return {width:innerWidth,height:innerHeight}")
        if result["viewport"] != {"width": 1920, "height": 1080}:
            raise RuntimeError("Could not establish the required 1920×1080 viewport")
        driver.call("POST", f"/session/{driver.session}/url", {"url": f"http://127.0.0.1:{proxy.server_port}/rnd/forensics"})
        driver.wait("return !!window.__zbLoadGate && !!document.querySelector('section[aria-label=\"Forensics Lab\"]')", "Forensics workspace")
        driver.wait("return [...document.querySelectorAll('button')].some(b=>b.textContent.includes('ISOLATED UI FIXTURE — no forensic evidence'))", "case fixture hydrated")
        driver.execute("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ISOLATED UI FIXTURE — no forensic evidence')).click()")
        driver.wait("return !!document.querySelector('section[aria-label=\"Static camera and scene geometry\"]') && !!document.querySelector('section[aria-label=\"Spatial reconstruction and consistency\"]')", "F4 and F5 workbenches")
        for title in ["Provenance", "Container", "Metadata", "Media measurements", "Receipts and derived artifacts", "Compare Bench"]:
            if not driver.execute(f"return [...document.querySelectorAll('h2')].some(h=>h.textContent==={json.dumps(title)})"):
                raise RuntimeError(f"Existing workspace section missing: {title}")
        result["checks"].append("F1–F4 controls and geometry workspace rendered from deterministic case fixture")
        driver.execute("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Open LEGO 30K research scene')).click()")
        driver.wait("return !!document.querySelector('section[aria-label=\"LEGO 30K research scene viewer\"]')", "actual LEGO viewer after Open LEGO")
        driver.wait("return [...document.querySelectorAll('[role=status]')].some(n=>n.textContent.includes('Gaussian navigation requires controlled activation'))", "disabled navigation status")
        if not driver.execute("return document.querySelectorAll('aside[aria-label=\"F5 research qualification status\"]').length===2"):
            raise RuntimeError("QualificationNotice did not render in both workbenches")
        if not driver.execute("return [...document.querySelectorAll('button')].filter(b=>['Render navigation view','Orbit left','Orbit right','Zoom in','Zoom out','Reset camera'].includes(b.textContent)).every(b=>b.disabled)"):
            raise RuntimeError("Research GPU controls are enabled")
        driver.execute("[...document.querySelectorAll('button')].find(b=>b.textContent==='TEST r_0').click()")
        driver.wait("return document.body.innerText.includes('TEST · test:r_0')", "read-only TEST source-camera selection")
        driver.execute("[...document.querySelectorAll('button')].find(b=>b.textContent==='TRAIN r_0').click()")
        driver.wait("return document.body.innerText.includes('TRAIN · train:r_0')", "read-only TRAIN source-camera selection")
        result["checks"].extend(["Open LEGO mounts actual production-built viewer", "SpatialQualificationNotice mounts in SpatialWorkbench and ResearchSceneViewer",
                                "disabled navigation state rendered; GPU controls disabled", "TRAIN/TEST camera metadata selection remains read-only"])
        result["browserErrors"] = driver.execute("return window.__zbLoadGate.errors")
        result["domText"] = driver.execute("return document.body.innerText")
        screenshot = driver.call("GET", f"/session/{driver.session}/screenshot")
        (output / "disabled-viewer.png").write_bytes(base64.b64decode(screenshot))
        if result["browserErrors"] or failures:
            raise RuntimeError("Browser error or denied/failed request; see evidence")
        if any(request["method"] in ("POST", "PUT", "PATCH", "DELETE") for request in requests):
            raise RuntimeError("Unexpected mutation request")
        result["verdict"] = "PASS"
    except Exception as error:
        result["error"] = str(error)
        if driver.session:
            try:
                result["browserErrors"] = driver.execute("return window.__zbLoadGate?.errors ?? ['observer missing']")
                result["domText"] = driver.execute("return document.body.innerText")
                (output / "failure.png").write_bytes(base64.b64decode(driver.call("GET", f"/session/{driver.session}/screenshot")))
            except Exception as capture_error:
                result["captureError"] = str(capture_error)
    finally:
        if driver.session:
            try:
                driver.call("DELETE", f"/session/{driver.session}")
            except Exception as error:
                result["browserCleanupError"] = str(error)
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        if process.poll() is None:
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
        driver_log.close()
        stop.set()
        proxy.shutdown()
        proxy.server_close()
        result["requests"] = requests
        result["requestFailures"] = failures
        result["forwardedApiCount"] = sum(1 for request in requests if request["forwarded"] and request["path"].startswith("/api/"))
        result["mutationCount"] = sum(1 for failure in failures if failure["method"] in ("POST", "PUT", "PATCH", "DELETE"))
        result["tunnelDenialCount"] = sum(1 for request in requests if request["method"] == "CONNECT")
        write_json(output / "result.json", result)
    print(json.dumps({key: result.get(key) for key in ["verdict", "error", "forwardedApiCount", "mutationCount", "checks"]}))
    return 0 if result["verdict"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
