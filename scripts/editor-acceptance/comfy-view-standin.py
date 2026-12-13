#!/usr/bin/env python3
"""Read-only stand-in for ComfyUI's GET /view, for a private Studio sandbox (editor acceptance, zs#2).

WHY IT EXISTS. A sandbox Studio must not reach the real ComfyUI: its GPU worker would claim and submit. But the Studio
serves every take, still and master through `/api/comfy/view`, which proxies ComfyUI's own `/view` (lib/comfy/client.ts
`fetchView`), so a sandbox with ComfyUI simply closed cannot show a single picture. This answers exactly that one
endpoint (and its `/api/view` alias) from the sandbox's own `comfy-output/`, `comfy-input/` and `comfy-temp/` trees,
the way ComfyUI v0.45 answers it with aiohttp's FileResponse: a single byte range (206 / 416), `ETag`
"<mtime_ns hex>-<size hex>", `Last-Modified`, `If-None-Match` (304), `Content-Disposition` and `nosniff`.

ONE READ IS ANSWERED AS WHAT IT TRULY IS: `GET /queue` returns an empty queue. The sandbox has no ComfyUI, so nothing
is queued, and the Studio's source-mutation fence (`inspectComfyQueueSafety`) refuses every song, narration or gain
edit when the queue cannot be read; without this answer the sandbox could not attach a sound at all.

EVERYTHING ELSE IS REFUSED with 503 and logged: `/prompt`, `/interrupt`, `/free`, `/upload/*`, `/history`,
`/system_stats`, `/ws` and every non-GET method. Nothing is ever forwarded anywhere, so a sandbox that points COMFY_URL
here can read its own copies of the project's media and can never submit, upload, interrupt or free anything.

Usage: comfy-view-standin.py --root STATE_DIR --port PORT [--host 127.0.0.1] [--log FILE] [--ready FILE]
  STATE_DIR holds comfy-output/, comfy-input/ and comfy-temp/ (the sandbox's COMFY_OUTPUT_DIR / COMFY_INPUT_DIR).
  --port 0 binds a free port; the bound port is printed as `LISTENING <port>` and written to --ready.
  --log appends one JSON line per request: method, path, status, bytes, refused.
"""
import argparse
import email.utils
import http.server
import json
import mimetypes
import os
import re
import sys
import threading
import time
import urllib.parse
from pathlib import Path

VIEW_PATHS = ("/view", "/api/view")
QUEUE_PATHS = ("/queue", "/api/queue")
EMPTY_QUEUE = json.dumps({"queue_running": [], "queue_pending": []}).encode()
DIRS ={"output": "comfy-output", "input": "comfy-input", "temp": "comfy-temp"}
# ComfyUI v0.45 forces these to download (folder_paths.is_dangerous_content_type); the Studio never asks for them.
DANGEROUS = ("text/html", "image/svg+xml", "application/javascript", "text/javascript", "text/css", "application/xml",
             "text/xml", "application/xhtml+xml")
RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


def etag_for(stat):
    """aiohttp FileResponse's strong ETag: hex nanosecond mtime and hex size."""
    return f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'


def resolve(root, query):
    """The file ComfyUI's /view would open for this query, or (status, None). Mirrors server.py's checks."""
    filename = query.get("filename", [None])[0]
    if not filename:
        return 400, None
    if filename[0] == "/" or ".." in filename:
        return 400, None
    kind = query.get("type", ["output"])[0]
    if kind not in DIRS:
        return 400, None
    base = (root / DIRS[kind]).resolve()
    folder = base
    if "subfolder" in query:
        folder = (base / query["subfolder"][0]).resolve()
        if os.path.commonpath((str(folder), str(base))) != str(base):
            return 403, None
    target = folder / os.path.basename(filename)
    if not target.is_file():
        return 404, None
    if os.path.commonpath((str(target.resolve()), str(base))) != str(base):
        return 403, None
    return 200, target


def byte_range(header, size):
    """(start, end) inclusive for one satisfiable range, None for no range, or 'unsatisfiable'."""
    if not header:
        return None
    match = RANGE.match(header.strip())
    if not match or (not match.group(1) and not match.group(2)):
        return "unsatisfiable"
    first, last = match.group(1), match.group(2)
    if not first:
        length = int(last)
        if length == 0:
            return "unsatisfiable"
        return max(0, size - length), size - 1
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    if start >= size or end < start:
        return "unsatisfiable"
    return start, end


def make_handler(root, log_path, lock):
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "zb-comfy-view-standin/1"

        def log_message(self, *_):
            pass

        def record(self, status, sent, refused):
            if not log_path:
                return
            row = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "method": self.command,
                   "path": self.path[:500], "status": status, "bytes": sent, "refused": refused}
            with lock, open(log_path, "a", encoding="utf-8") as stream:
                stream.write(json.dumps(row) + "\n")

        def refuse(self):
            body = json.dumps({"error": "sandbox: ComfyUI is closed here; only GET /view is served"}).encode()
            # Drain a request body so the connection stays well formed, then close it.
            length = int(self.headers.get("content-length") or 0)
            if 0 < length <= 1 << 20:
                self.rfile.read(length)
            self.send_response(503)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.send_header("connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
            self.close_connection = True
            self.record(503, 0, True)

        def plain(self, status):
            self.send_response(status)
            self.send_header("content-length", "0")
            self.end_headers()
            self.record(status, 0, False)

        def empty_queue(self, head):
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(EMPTY_QUEUE)))
            self.end_headers()
            if not head:
                self.wfile.write(EMPTY_QUEUE)
            self.record(200, 0 if head else len(EMPTY_QUEUE), False)

        def view(self, head):
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.path in QUEUE_PATHS and not parsed.query:
                return self.empty_queue(head)
            if parsed.path not in VIEW_PATHS:
                return self.refuse()
            query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            if "preview" in query or "channel" in query:
                # Picture conversions are a ComfyUI frontend feature the Studio never requests.
                return self.refuse()
            status, target = resolve(root, query)
            if target is None:
                return self.plain(status)
            stat = target.stat()
            etag = etag_for(stat)
            name = target.name.replace("\\", "\\\\").replace('"', '\\"')
            kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            disposition = f'filename="{name}"'
            if kind in DANGEROUS:
                kind, disposition = "application/octet-stream", f'attachment; filename="{name}"'
            matches = self.headers.get("if-none-match")
            if matches and any(tag.strip() in (etag, "*") or tag.strip().removeprefix("W/") == etag for tag in matches.split(",")):
                self.send_response(304)
                self.send_header("etag", etag)
                self.end_headers()
                return self.record(304, 0, False)
            span = byte_range(self.headers.get("range"), stat.st_size)
            if span == "unsatisfiable":
                self.send_response(416)
                self.send_header("content-range", f"bytes */{stat.st_size}")
                self.send_header("content-length", "0")
                self.end_headers()
                return self.record(416, 0, False)
            start, end = span if span else (0, stat.st_size - 1)
            length = max(0, end - start + 1)
            self.send_response(206 if span else 200)
            self.send_header("content-type", kind)
            self.send_header("content-disposition", disposition)
            self.send_header("x-content-type-options", "nosniff")
            self.send_header("accept-ranges", "bytes")
            self.send_header("etag", etag)
            self.send_header("last-modified", email.utils.formatdate(stat.st_mtime, usegmt=True))
            self.send_header("content-length", str(length))
            if span:
                self.send_header("content-range", f"bytes {start}-{end}/{stat.st_size}")
            self.end_headers()
            sent = 0
            if not head and length:
                with open(target, "rb") as stream:
                    try:
                        sent = self.connection.sendfile(stream, offset=start, count=length) or 0
                    except (BrokenPipeError, ConnectionResetError):
                        self.close_connection = True
            self.record(206 if span else 200, sent, False)

        def do_GET(self):
            self.view(False)

        def do_HEAD(self):
            self.view(True)

        do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_CONNECT = do_TRACE = refuse

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--log", type=Path)
    parser.add_argument("--ready", type=Path)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    if args.host not in ("127.0.0.1", "::1", "localhost"):
        raise SystemExit("the stand-in listens on loopback only")
    for name in DIRS.values():
        (root / name).mkdir(exist_ok=True)

    class Server(http.server.ThreadingHTTPServer):
        daemon_threads = True
        allow_reuse_address = False

    server = Server((args.host, args.port), make_handler(root, args.log, threading.Lock()))
    port = server.server_address[1]
    print(f"LISTENING {port}", flush=True)
    if args.ready:
        args.ready.write_text(f"{port}\n")
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    sys.exit(main())
