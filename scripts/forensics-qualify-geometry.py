#!/usr/bin/env python3
"""Explicit, resumable F4 qualification through Cockpit HTTP; no direct runtime IO.

prepare: hash synthetic corpus and encode bounded FFV1/yuv444p fixture videos.
run: sequential case acquisition and four governed analyzer jobs per fixture.
Uncertain POSTs are sticky. Never clear holds, retry admission, or start a second
owner. Ground truth stays in this local qualifier, never an analyzer request.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
MAX_JSON = 64*1024**2
MAX_ARTIFACT = 256*1024**2
STAGES = ("image-measurements", "frame-selection", "scene-geometry", "arc-analysis")
TERMINAL = {"succeeded", "failed", "refused", "interrupted", "cancelled"}
SHA = re.compile(r"[0-9a-f]{64}\Z")


class Halt(RuntimeError): pass
class Awaiting(RuntimeError): pass


def sha(data): return hashlib.sha256(data).hexdigest()
def encoded(value): return (json.dumps(value, sort_keys=True, indent=2, allow_nan=False)+"\n").encode()


def save(path, value):
    path = pathlib.Path(path)
    temporary = path.with_name(path.name+".new")
    with open(temporary, "xb") as stream:
        stream.write(encoded(value)); stream.flush(); os.fsync(stream.fileno())
    os.replace(temporary, path)


def read(path, maximum=MAX_JSON):
    path = pathlib.Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > maximum: raise Halt("Expected a bounded regular evidence file")
    data = path.read_bytes()
    if len(data)>maximum: raise Halt("Evidence file grew beyond bound")
    return data


def json_read(path): return json.loads(read(path))


def canonical_hash(value):
    # Invoke the actual application canonical owner, including JavaScript number
    # formatting. Never duplicate its float rules in a qualification script.
    module = (ROOT/"lib/forensics/canonical.ts").as_uri()
    code = "import {forensicHash} from "+json.dumps(module)+"; let s=''; for await(const c of process.stdin){s+=c;if(s.length>67108864)throw Error('bounded');}process.stdout.write(forensicHash(JSON.parse(s)));"
    result = subprocess.run(["node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--input-type=module", "-e", code],
                            input=encoded(value), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, check=True)
    value = result.stdout.decode()
    if not SHA.fullmatch(value): raise Halt("Canonical owner did not return a digest")
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs): raise Halt("HTTP redirect refused")


class Client:
    def __init__(self, base):
        parsed = urllib.parse.urlsplit(base)
        if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost", "::1") or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
            raise Halt("Use an explicit local Cockpit HTTP tunnel origin")
        self.base = base.rstrip("/")
        self.opener = urllib.request.build_opener(NoRedirect)

    def request(self, path, value=None, raw=None, headers=None, maximum=MAX_JSON):
        if not path.startswith("/api/") or ".." in path: raise Halt("Only fixed Cockpit API paths permitted")
        if value is not None and raw is not None: raise Halt("One request body only")
        body = encoded(value) if value is not None else raw
        hdrs = {"origin": self.base}
        if value is not None: hdrs["content-type"] = "application/json"
        hdrs.update(headers or {})
        request = urllib.request.Request(self.base+path, data=body, headers=hdrs, method="POST" if body is not None else "GET")
        try:
            with self.opener.open(request, timeout=30) as response:
                data = response.read(maximum+1)
                if len(data)>maximum: raise Halt("HTTP response exceeds evidence bound")
                if not 200<=response.status<300: raise Halt("Unexpected HTTP status")
                return data
        except urllib.error.HTTPError:
            raise Halt("HTTP refusal; no automatic retry")
        except (urllib.error.URLError, TimeoutError) as error:
            if body is None: raise Awaiting("Read unavailable; preserve accepted attempt for explicit GET-only resume") from error
            raise Halt("POST outcome uncertain; this operation will not be retried") from error

    def get(self, path): return json.loads(self.request(path))
    def post(self, path, value): return json.loads(self.request(path, value=value))


def prepare(corpus, out, ffmpeg_path=None):
    corpus, out = pathlib.Path(corpus).resolve(), pathlib.Path(out).resolve()
    manifest_bytes = read(corpus/"ground-truth-qualification-only.json")
    manifest = json.loads(manifest_bytes)
    if manifest.get("schema") != "forensic-camera-corpus/v1" or manifest.get("qualificationOnly") is not True or len(manifest.get("cases", [])) != 20:
        raise Halt("The frozen twenty-case qualification-only corpus is required")
    out.mkdir(parents=True, exist_ok=False)
    (out/"ground-truth-qualification-only.json").write_bytes(manifest_bytes)
    ffmpeg = str(pathlib.Path(ffmpeg_path).resolve()) if ffmpeg_path else shutil.which("ffmpeg")
    if not ffmpeg: raise Halt("Provisioned local FFmpeg required for synthetic fixture preparation")
    version = subprocess.run([ffmpeg, "-version"], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10).stdout.decode()
    result = {"schema": "forensic-f4-prepared-corpus/v1", "driverSha256": sha(read(__file__)),
              "manifestSha256": sha(manifest_bytes), "ffmpeg": {"sha256": sha(read(ffmpeg, MAX_ARTIFACT)), "version": version},
              "conversion": "synthetic RGB8 PNG -> explicit yuv444p -> lossless FFV1; RGB/YUV rounding recorded, no original-byte identity claim",
              "cases": []}
    for case in manifest["cases"]:
        name = case["id"]
        if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,50}", name): raise Halt("Invalid fixture name")
        directory = out/name; directory.mkdir()
        frames = case["frames"]
        if not 2<=len(frames)<=16: raise Halt("Fixture frame count outside F4 bound")
        for index, frame in enumerate(frames):
            source = (corpus/frame["file"]).resolve()
            if not source.is_relative_to(corpus): raise Halt("Corpus image escapes root")
            data = read(source, 16*1024**2)
            if sha(data)!=frame["sha256"] or len(data)!=frame["byteLength"]: raise Halt("Corpus source bytes changed")
            (directory/f"input-{index:03d}.png").write_bytes(data)
        # Preserve known missing source ordinals as PTS gaps, not repeated frames.
        # Matroska's output time-base quantization is observed through F3, not
        # mistaken for the ideal generator's exact 1/12 clock.
        expression = str(frames[-1]["ordinal"])
        for index in range(len(frames)-2, -1, -1): expression = f"if(eq(N,{index}),{frames[index]['ordinal']},{expression})"
        video = directory/"input.mkv"
        args = [ffmpeg, "-v", "error", "-nostdin", "-n", "-threads", "1", "-filter_threads", "1", "-framerate", "12",
                "-i", str(directory/"input-%03d.png"), "-vf", "setpts='("+expression+")/(12*TB)',format=yuv444p",
                "-fps_mode", "passthrough", "-enc_time_base", "1:12", "-an", "-c:v", "ffv1", "-level", "3", "-threads", "1",
                "-fflags", "+bitexact", "-flags:v", "+bitexact", "-map_metadata", "-1", str(video)]
        subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
        data = read(video, 64*1024**2)
        if len(data)<100: raise Halt("Prepared fixture video is implausibly small")
        result["cases"].append({"id": name, "video": f"{name}/input.mkv", "sha256": sha(data), "byteLength": len(data),
                                "frameCount": len(frames), "groundTruthOrdinals": [f["ordinal"] for f in frames], "encodeArguments": args})
    save(out/"prepared.json", result)
    return result


class Qualification:
    def __init__(self, prepared, out, client, timeout=1200):
        self.prepared, self.out, self.client = pathlib.Path(prepared).resolve(), pathlib.Path(out).resolve(), client
        self.timeout = timeout
        raw = read(self.prepared/"prepared.json"); self.inputs = json.loads(raw)
        self.truth = json_read(self.prepared/"ground-truth-qualification-only.json")
        if self.inputs["manifestSha256"] != sha(read(self.prepared/"ground-truth-qualification-only.json")):
            raise Halt("Qualification ground-truth identity changed")
        if self.inputs["driverSha256"] != sha(read(__file__)): raise Halt("Preparation belongs to different driver bytes")
        self.out.mkdir(parents=True, exist_ok=True)
        self.state_file = self.out/"run.json"
        self.state = json_read(self.state_file) if self.state_file.exists() else {
            "schema": "forensic-f4-qualification-run/v1", "preparedSha256": sha(raw), "driverSha256": sha(read(__file__)),
            "base": client.base, "registry": None, "cases": [], "status": "ready"}
        if self.state["preparedSha256"] != sha(raw) or self.state["driverSha256"] != sha(read(__file__)) or self.state["base"] != client.base:
            raise Halt("Refuse to repin an existing qualification cursor")
        if self.state["status"] in ("halted", "uncertain"): raise Halt("This cursor is sticky; explicit read-only diagnosis is required")

    def persist(self): save(self.state_file, self.state)

    def idle(self):
        queue = self.client.get("/api/queue")
        system = self.client.get("/api/system")
        if queue.get("items") != [] or system.get("busy") is not None:
            raise Halt("Shared worker must be entirely idle before a new qualification operation")

    def registry(self):
        result = self.client.get("/api/forensics/analyzers")
        if result.get("service", {}).get("available") is not True: raise Halt("Forensic service is unavailable")
        expected = {}
        for name in STAGES:
            candidates = [r for r in result["analyzers"] if r["id"] == name]
            if len(candidates)!=1 or candidates[0].get("available") is not True: raise Halt("Required analyzer is not available: "+name)
            expected[name] = candidates[0]["revision"]
        if self.state["registry"] is None: self.state["registry"] = expected; self.persist()
        elif self.state["registry"] != expected: raise Halt("Installed analyzer identities drifted; do not repin this run")

    def post_once(self, record, key, path, body=None, raw=None, headers=None):
        previous = record.get(key)
        if previous is not None:
            if previous["state"] != "acknowledged": raise Halt("Prior POST is uncertain; it will not be retried")
            return previous["response"]
        record[key] = {"state": "uncertain", "path": path, "request": body, "rawSha256": sha(raw) if raw is not None else None}
        self.persist()
        response = self.client.post(path, body) if raw is None else json.loads(self.client.request(path, raw=raw, headers=headers))
        record[key].update(state="acknowledged", response=response); self.persist()
        return response

    def receipt(self, admission, case_id, receipt):
        spec, attempt = admission["experiment"], admission["attempt"]
        for field, value in (("caseId", case_id), ("attemptId", attempt["id"]), ("id", attempt["id"]), ("experimentId", spec["id"]), ("specSha256", spec["specSha256"]), ("analyzer", spec["analyzer"]), ("environmentSha256", spec["analyzer"]["environmentSha256"])):
            if receipt.get(field)!=value: raise Halt("Receipt differs from the accepted experiment: "+field)
        if receipt.get("inputs") != [v["artifact"] for v in spec["inputs"]]: raise Halt("Receipt rewrote ordered inputs")
        for value, field in ((spec, "specSha256"), (receipt, "receiptSha256")):
            material = {k:v for k,v in value.items() if k!=field}
            if canonical_hash(material)!=value[field]: raise Halt("Canonical sealed identity differs: "+field)

    def settle(self, record, stage, admission, case_id):
        deadline = time.monotonic()+self.timeout
        while True:
            detail = self.client.get("/api/forensics/cases/"+case_id)
            rows = [a for a in detail["attempts"] if a["id"] == admission["attempt"]["id"]]
            if len(rows)!=1: raise Halt("Accepted attempt missing or duplicated")
            attempt = rows[0]
            if attempt["status"] in TERMINAL:
                matches = [r for r in detail["receipts"] if r["attemptId"]==attempt["id"]]
                record["terminal"] = attempt
                if len(matches)!=1:
                    self.persist(); raise Halt("Terminal attempt lacks its sealed failure/result receipt")
                receipt = matches[0]; self.receipt(admission, case_id, receipt)
                record["receipt"] = receipt; self.persist()
                path = self.out/case_id/stage; path.mkdir(parents=True, exist_ok=True)
                save(path/"receipt.json", receipt)
                reports = {}
                for artifact in receipt["outputs"]:
                    derived = [d for d in detail["derivations"] if d["attemptId"]==attempt["id"] and d["output"]==artifact]
                    if len(derived)!=1: raise Halt("Sealed output has no exact derivation")
                    basename = derived[0]["outputName"]
                    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,180}", basename) or ".." in basename: raise Halt("Unsafe output name")
                    data = self.client.request(f"/api/forensics/artifacts/{artifact['id']}?caseId={case_id}", maximum=MAX_ARTIFACT)
                    if len(data)!=artifact["byteLength"] or sha(data)!=artifact["sha256"]: raise Halt("Retained artifact bytes differ from receipt")
                    file = path/basename
                    if file.exists() and read(file, MAX_ARTIFACT)!=data: raise Halt("Retained local evidence changed")
                    if not file.exists(): file.write_bytes(data)
                    if basename.endswith(".json"):
                        try: reports[basename] = json.loads(data)
                        except (ValueError, UnicodeError): pass  # Raw parser diagnostics may be opaque despite a suffix.
                record["artifactsVerified"] = True; self.persist()
                if attempt["status"] in ("refused", "cancelled", "interrupted"):
                    raise Halt("STOP after terminal "+attempt["status"]+": "+json.dumps(attempt.get("details", {})))
                return receipt, reports
            if time.monotonic()>=deadline: raise Awaiting("Accepted job exceeded the verification window; no successor admitted")
            time.sleep(1)

    def stage(self, case, name, parameters, evidence=None, upstream=None):
        record = case.setdefault("stages", {}).setdefault(name, {})
        case_id = case["create"]["response"]["case"]["id"]
        if "admit" not in record:
            self.idle(); self.registry()
            body = {"caseId": case_id, "analyzerId": name, "parameters": parameters, "idempotencyKey": str(uuid.uuid4())}
            if evidence: body["evidenceId"] = evidence["id"]
            else: body["sourceReceiptIds"] = [upstream["id"]]
            record["body"] = body; self.persist()
        else: body = record["body"]
        admission = self.post_once(record, "admit", "/api/forensics/experiments", body)
        spec = admission["experiment"]
        if spec["caseId"]!=case_id or spec["analyzer"]!=self.state["registry"][name]: raise Halt("Accepted analyzer/case drifted")
        if (spec["parameters"].get("policy") if name!="image-measurements" else spec["parameters"])!=parameters:
            raise Halt("Accepted experiment changed explicit qualification parameters")
        if evidence and not any(i["artifact"]["sha256"]==evidence["original"]["sha256"] for i in spec["inputs"]): raise Halt("Native inspection is not bound to acquired bytes")
        if upstream and not any(i["artifact"]["sha256"] in {a["sha256"] for a in upstream["outputs"]} for i in spec["inputs"]): raise Halt("Downstream experiment omitted its upstream sealed artifact")
        return self.settle(record, name, admission, case_id)

    def run(self):
        self.registry()
        for entry in self.inputs["cases"]:
            cases = [c for c in self.state["cases"] if c["fixtureId"]==entry["id"]]
            case = cases[0] if cases else {"fixtureId": entry["id"], "status": "ready"}
            if not cases: self.state["cases"].append(case); self.persist()
            if case["status"] in ("complete", "analytical-failure"): continue
            if "create" not in case: self.idle()
            created = self.post_once(case, "create", "/api/forensics/cases", {"title": "F4 controlled geometry — "+entry["id"], "description": "Synthetic qualification fixture. Ground-truth cameras remain outside analyzer requests. No authenticity verdict."})
            case_id = created["case"]["id"]
            video = read(self.prepared/entry["video"], 64*1024**2)
            if sha(video)!=entry["sha256"] or len(video)!=entry["byteLength"]: raise Halt("Prepared video bytes changed")
            acquired = self.post_once(case, "acquire", f"/api/forensics/cases/{case_id}/evidence", raw=video,
                                      headers={"content-type": "application/octet-stream", "x-forensic-filename": entry["id"]+".mkv", "x-forensic-declared-mime": "video/x-matroska"})
            evidence = acquired["evidence"]
            if evidence["caseId"]!=case_id or evidence["original"]["sha256"]!=entry["sha256"] or evidence["original"]["byteLength"]!=entry["byteLength"]: raise Halt("Acquired identity differs from prepared fixture")
            native, reports = self.stage(case, "image-measurements", {"streamIndex": 0, "frameOrdinals": list(range(entry["frameCount"]))}, evidence=evidence)
            if native["completion"]!="complete": case["status"]="analytical-failure"; self.persist(); continue
            native_report = reports.get("report.json", {})
            if [f["decodedOrdinal"] for f in native_report.get("frames", [])]!=list(range(entry["frameCount"])): raise Halt("Native frame scope differs from requested ordinals")
            select_policy = {"version": "frame-selection-policy/v1", "sourceMode": "video", "maxFrames": 16, "minSharpness": 0,
                             "duplicateDifference": .002, "minTemporalDistanceSeconds": 0, "sceneChangeThreshold": .6, "sceneSegment": 0, "excludedFrames": [], "masks": []}
            selected, _ = self.stage(case, "frame-selection", select_policy, upstream=native)
            if selected["completion"]!="complete": case["status"]="analytical-failure"; self.persist(); continue
            geometry_policy = {"version": "reference-geometry-policy/v1", "cameraModel": "PINHOLE", "intrinsicsMode": "assumed", "calibrationEvidenceId": None,
                               "focalLengthFactor": 1.2, "maxFeatures": 1024, "matchRatio": .8, "ransacMaxError": 2, "randomSeed": 7, "sensitivity": "bounded-v1"}
            reconstructed, geometry_reports = self.stage(case, "scene-geometry", geometry_policy, upstream=selected)
            if reconstructed["completion"]!="complete": case["status"]="analytical-failure"; self.persist(); continue
            arc, arc_reports = self.stage(case, "arc-analysis", {"version": "arc-analysis-policy/v1", "thresholds": "trajectory-thresholds/v1"}, upstream=reconstructed)
            if arc["completion"]!="complete": case["status"]="analytical-failure"; self.persist(); continue
            geometry, analysis, trajectory = geometry_reports["geometry.json"], arc_reports["path-analysis.json"], arc_reports["trajectory.json"]
            geometry_artifact = next(a for a in reconstructed["outputs"] if a["sha256"]==analysis["sourceGeometrySha256"])
            if trajectory["sourceGeometrySha256"]!=geometry_artifact["sha256"]: raise Halt("Trajectory and analysis refer to different geometry")
            truth = next(c for c in self.truth["cases"] if c["id"]==entry["id"])
            join = {}
            for frame in geometry["frames"]:
                if frame["sourceEvidenceId"]!=evidence["id"] or frame["id"]!=native["id"]+":"+str(frame["decodedOrdinal"]): raise Halt("Geometry frame is outside exact native receipt")
                ordinal = frame["decodedOrdinal"]
                if not 0<=ordinal<entry["frameCount"]: raise Halt("Geometry ordinal outside prepared fixture")
                join[frame["id"]] = entry["groundTruthOrdinals"][ordinal]
            sys.path.insert(0, str(ROOT/"forensics-server/tests"))
            from geometry_qualification_metrics import compare_solution
            metrics = compare_solution(geometry, truth["frames"], join)
            case["qualification"] = {"pathClassification": analysis["classification"], "metrics": metrics,
                                      "sourceGeometrySha256": geometry_artifact["sha256"], "arcReceiptId": arc["id"],
                                      "groundTruthJoin": join, "sourceManifestSha256": self.inputs["manifestSha256"]}
            case["status"]="complete"; self.persist()
        self.state["status"]="complete"; self.persist()
        return self.state


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="mode", required=True)
    p=sub.add_parser("prepare"); p.add_argument("--corpus", required=True); p.add_argument("--out", required=True); p.add_argument("--ffmpeg")
    r=sub.add_parser("run"); r.add_argument("--prepared", required=True); r.add_argument("--out", required=True); r.add_argument("--base", required=True)
    args=parser.parse_args(argv)
    owner=None; outcome="ERROR"
    try:
        if args.mode=="prepare": result=prepare(args.corpus,args.out,args.ffmpeg)
        else:
            owner=Qualification(args.prepared,args.out,Client(args.base)); result=owner.run()
        outcome="COMPLETE"
        print(json.dumps({"status": outcome,"cases":len(result["cases"]),"out":args.out}))
        return 0
    except Exception as error:
        status = "AWAITING" if isinstance(error, Awaiting) else "HALTED"
        if owner is not None:
            owner.state["status"]=status.lower(); owner.state["error"]=str(error); owner.persist()
        print(json.dumps({"status":status,"reason":str(error)}),file=sys.stderr)
        return 1
    finally:
        print("FORENSIC_F4_QUALIFICATION_EXIT "+outcome,flush=True)


if __name__=="__main__": raise SystemExit(main())
