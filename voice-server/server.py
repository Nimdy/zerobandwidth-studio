#!/usr/bin/env python3
"""Voice Designer server — Kokoro-82M TTS with voice BLENDING (CPU-only).

The cockpit's voice-creation engine: 54 base voices whose style embeddings can
be weighted and summed into brand-new voices (60% adam + 40% george = someone
who doesn't exist). Apache-2.0 model, ~330MB ONNX, loads in <1s, synthesizes
faster than realtime on CPU — the 5090's VRAM stays with ComfyUI.

Zero web-framework deps by design (stdlib http.server + kokoro-onnx +
soundfile), mirroring the audio-analysis bridge.

  GET  /health           → {"ok": true, "voices": 54}
  GET  /voices           → {"voices": ["af_bella", ...]}
  POST /tts              → audio/wav (16-bit PCM mono 24k), X-Seconds header
       {"text": "...", "blend": [{"voice": "am_adam", "weight": 0.6}, ...],
        "speed": 0.95, "lang": "en-us"}
"""
import io
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

MODEL_DIR = os.environ.get(
    "VOICE_MODEL_DIR",
    os.path.join(os.environ.get("VOICE_HOME", os.path.expanduser("~/.cockpit-voice")), "models"),
)
PORT = int(os.environ.get("VOICE_PORT", "8095"))

kokoro = Kokoro(
    os.path.join(MODEL_DIR, "kokoro-v1.0.onnx"),
    os.path.join(MODEL_DIR, "voices-v1.0.bin"),
)
VOICES = sorted(kokoro.get_voices())
print(f"voice-server: kokoro loaded, {len(VOICES)} voices", flush=True)


def blend_style(blend):
    """Weighted sum of voice style embeddings — the CREATION primitive."""
    total = 0.0
    acc = None
    for part in blend:
        name = part.get("voice")
        w = float(part.get("weight", 0))
        if name not in VOICES or w <= 0:
            continue
        style = kokoro.get_voice_style(name)
        acc = style * w if acc is None else acc + style * w
        total += w
    if acc is None or total <= 0:
        raise ValueError("blend needs at least one known voice with weight > 0")
    return acc / total


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "voices": len(VOICES)})
        if self.path == "/voices":
            return self._json(200, {"voices": VOICES})
        return self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/tts":
            return self._json(404, {"error": "not found"})
        try:
            n = int(self.headers.get("content-length", "0"))
            req = json.loads(self.rfile.read(n) or b"{}")
            text = str(req.get("text", "")).strip()[:2000]
            if not text:
                return self._json(400, {"error": "text required"})
            speed = min(2.0, max(0.5, float(req.get("speed", 1.0))))
            lang = str(req.get("lang", "en-us"))
            blend = req.get("blend") or [{"voice": "am_adam", "weight": 1.0}]
            audio, sr = kokoro.create(text, voice=blend_style(blend), speed=speed, lang=lang)
            buf = io.BytesIO()
            sf.write(buf, np.asarray(audio), sr, format="WAV", subtype="PCM_16")
            body = buf.getvalue()
            self.send_response(200)
            self.send_header("content-type", "audio/wav")
            self.send_header("content-length", str(len(body)))
            self.send_header("x-seconds", f"{len(audio) / sr:.2f}")
            self.end_headers()
            self.wfile.write(body)
        except Exception as e:  # noqa: BLE001 — surface the reason to the UI
            self._json(500, {"error": str(e)})


if __name__ == "__main__":
    print(f"voice-server on 127.0.0.1:{PORT}", flush=True)
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)
