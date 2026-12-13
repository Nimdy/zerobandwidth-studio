#!/usr/bin/env python3
"""ZeroBandwidth Forensics reference-media corpus: acquire, derive, describe, verify and exercise.

Runs on the DGX Spark. Originals are downloaded from pinned sources and preserved byte for byte (0400).
Every derived control records its exact command and tool version. Expectations are admission or
instrument behaviour only; nothing here labels authenticity or qualifies a detector.

  acquire   download sources' licence documents, originals and C2PA validation reports into ROOT
  derive    build the documented controls from the originals
  manifest  write the machine-readable manifest (hashes, probes, documented codes, resolved expectations)
  verify    re-hash every file against a manifest
  exercise  drive a Forensics application's own HTTP routes with the corpus and record the outcomes
  lifecycle receipts, findings, a correction, reports and an independently verified archive for one case
"""
import argparse, hashlib, json, os, pathlib, re, shutil, subprocess, sys, tarfile, time, urllib.error, urllib.parse, urllib.request, uuid

HERE = pathlib.Path(__file__).resolve().parent
DOCS = HERE.parent.parent / 'docs/forensics/reference-corpus'
MAX_DOWNLOAD = 256 * 1024 ** 2
USER_AGENT = 'zerobandwidth-forensics-reference-corpus/1 (+https://github.com/Nimdy/zerobandwidth-studio)'
# The application's admission rules this corpus expects (lib/forensics/pixel-types.ts PIXEL_DOMAIN_LIMITS,
# lib/forensics/source-eligibility.ts c2paReaderOpens). tests/forensics-reference-corpus.test.mjs checks the
# resolved expectations in the committed manifest against the TypeScript rules themselves.
PIXEL_MAX, PIXEL_SIDE_MAX, PIXEL_SIDE_MIN = 4194304, 4096, 16
C2PA_MP4_BRANDS = ('isom', 'iso2', 'mp41', 'mp42', 'qt  ', 'M4V ')
INSTRUMENTS = {'image': ['metadata', 'container', 'c2pa', 'jpeg-structure', 'pixel-domain'],
               'video': ['metadata', 'container', 'c2pa', 'jpeg-structure', 'video-timing', 'video-inspection', 'video-navigation'],
               'audio': ['metadata', 'container', 'c2pa', 'jpeg-structure', 'audio-inspection', 'audio-navigation'],
               'application': ['metadata', 'container', 'c2pa', 'jpeg-structure']}


def sha_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def load(name):
    return json.loads((DOCS / name).read_text())


def fetch(url, dest):
    """Download to dest through a partial file; refuses anything over MAX_DOWNLOAD."""
    dest = pathlib.Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + '.part')
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as r, open(part, 'wb') as out:
        total = 0
        for chunk in iter(lambda: r.read(1 << 20), b''):
            total += len(chunk)
            if total > MAX_DOWNLOAD:
                raise RuntimeError(f'{url} exceeds {MAX_DOWNLOAD} bytes')
            out.write(chunk)
        final_url, content_type = r.geturl(), r.headers.get('Content-Type')
    os.replace(part, dest)
    return {'url': url, 'finalUrl': final_url, 'contentType': content_type, 'sha256': sha_file(dest), 'byteLength': dest.stat().st_size}


def raw_url(source, path):
    owner_repo = source['home'].split('github.com/')[1].strip('/')
    return f"https://raw.githubusercontent.com/{owner_repo}/{source['revision']}/{path}"


def original_url(sources, entry):
    return entry.get('url') or raw_url(sources['sources'][entry['source']], entry['path'])


def ext_of(entry):
    return pathlib.PurePosixPath(urllib.parse.urlparse(original_url(load('sources.json'), entry)).path).suffix.lower()


def acquire(root):
    sources, root = load('sources.json'), pathlib.Path(root)
    record_path = root / 'acquired.json'
    record = json.loads(record_path.read_text()) if record_path.exists() else {'documents': {}, 'originals': {}, 'detailed': {}}
    for name, source in sources['sources'].items():
        for url in source['documents']:
            key = f'{name}:{url}'
            if key not in record['documents']:
                target = root / 'sources' / name / hashlib.sha256(url.encode()).hexdigest()[:16]
                record['documents'][key] = {**fetch(url, target), 'file': str(target.relative_to(root)), 'acquiredAt': time.time()}
    if 'exiftool-13.60' in sources['sources']:  # the tool used by the timestamp control, from the same pinned revision
        src = sources['sources']['exiftool-13.60']
        archive = root / 'sources/exiftool-13.60/exiftool-13.60.tar.gz'
        if 'exiftool-archive' not in record['documents']:
            record['documents']['exiftool-archive'] = {**fetch(f"https://github.com/exiftool/exiftool/archive/{src['revision']}.tar.gz", archive), 'file': str(archive.relative_to(root)), 'acquiredAt': time.time()}
            with tarfile.open(archive) as t:
                t.extractall(root / 'sources/exiftool-13.60/tool', filter='data')
    for entry in sources['originals']:
        url, dest = original_url(sources, entry), root / 'originals' / (entry['id'] + ext_of(entry))
        if entry['id'] in record['originals']:
            if sha_file(dest) != record['originals'][entry['id']]['sha256']:
                raise RuntimeError(f"{entry['id']} no longer matches its acquired SHA-256")
        else:
            record['originals'][entry['id']] = {**fetch(url, dest), 'file': str(dest.relative_to(root)), 'acquiredAt': time.time()}
            os.chmod(dest, 0o400)
        if entry.get('detailed') and entry['id'] not in record['detailed']:
            target = root / 'sources/c2pa-detailed' / (entry['id'] + '.json')
            record['detailed'][entry['id']] = {**fetch(raw_url(sources['sources'][entry['source']], entry['detailed']), target), 'file': str(target.relative_to(root))}
        record_path.write_text(json.dumps(record, indent=1, sort_keys=True) + '\n')
    return {'originals': len(record['originals']), 'documents': len(record['documents']), 'detailed': len(record['detailed'])}


def tool_versions(root):
    ffmpeg = subprocess.run(['ffmpeg', '-version'], capture_output=True, text=True).stdout.splitlines()[0]
    exiftool = root / 'sources/exiftool-13.60/tool'
    found = next(exiftool.glob('*/exiftool'), None)
    et = subprocess.run(['perl', str(found), '-ver'], capture_output=True, text=True).stdout.strip() if found else None
    return {'ffmpeg': ffmpeg, 'exiftool': et, 'exiftoolPath': str(found.relative_to(root)) if found else None}


def jpeg_scan_offset(data, position):
    """An offset inside the first scan's entropy-coded data that is neither 0xFF nor followed by a marker."""
    at = 2
    while at + 4 <= len(data):
        assert data[at] == 0xFF, 'not at a JPEG marker'
        marker, length = data[at + 1], int.from_bytes(data[at + 2:at + 4], 'big')
        if marker == 0xDA:
            start = at + 2 + length
            end = data.index(b'\xff\xd9', start) if b'\xff\xd9' in data[start:] else len(data)
            candidate = start + int((end - start) * position)
            while data[candidate] in (0xFF, 0xFE) or data[candidate - 1] == 0xFF:
                candidate += 1
            return candidate
        at += 2 + length
    raise RuntimeError('no scan found')


def derive(root):
    root, derived, sources = pathlib.Path(root), load('derived.json'), load('sources.json')
    acquired = json.loads((root / 'acquired.json').read_text())['originals']
    versions = tool_versions(root)
    out_dir = root / 'derived'
    out_dir.mkdir(exist_ok=True)
    record_path = root / 'derived.json'
    record = json.loads(record_path.read_text()) if record_path.exists() else {}
    for d in derived['derived']:
        parent_entry = next(o for o in sources['originals'] if o['id'] == d['parent'])
        parent = root / 'originals' / (d['parent'] + ext_of(parent_entry))
        if sha_file(parent) != acquired[d['parent']]['sha256']:
            raise RuntimeError(f"parent {d['parent']} differs from its acquired identity")
        dest = out_dir / (d['id'] + d['ext'])
        if d['id'] in record and dest.exists():
            continue
        if dest.exists():
            os.chmod(dest, 0o600); dest.unlink()
        if d['recipe'] == 'ffmpeg':
            command = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', *d.get('inputArgs', []), '-i', str(parent), *d['args'], '-y', str(dest)]
            subprocess.run(command, check=True, capture_output=True)
        elif d['recipe'] == 'exiftool':
            command = ['perl', str(root / versions['exiftoolPath']), *d['args'], '-o', str(dest), str(parent)]
            subprocess.run(command, check=True, capture_output=True)
        elif d['recipe'] == 'truncate':
            data = parent.read_bytes()
            dest.write_bytes(data[:int(len(data) * d['params']['keepFraction'])])
            command = ['python: bytes[:int(len * %s)]' % d['params']['keepFraction']]
        elif d['recipe'] == 'jpeg-scan-byte':
            data = bytearray(parent.read_bytes())
            at = jpeg_scan_offset(data, d['params']['position'])
            data[at] ^= 0x01
            dest.write_bytes(bytes(data))
            command = [f'python: byte {at} XOR 0x01 inside the first scan']
        elif d['recipe'] == 'xor-bytes':
            data = bytearray(parent.read_bytes())
            start = int(len(data) * d['params']['offsetFraction'])
            for i in range(start, start + d['params']['length']):
                data[i] ^= 0xFF
            dest.write_bytes(bytes(data))
            command = [f"python: bytes {start}..{start + d['params']['length'] - 1} XOR 0xFF"]
        else:
            raise RuntimeError('unknown recipe ' + d['recipe'])
        os.chmod(dest, 0o400)
        record[d['id']] = {'parent': d['parent'], 'parentSha256': acquired[d['parent']]['sha256'], 'file': str(dest.relative_to(root)),
                           'sha256': sha_file(dest), 'byteLength': dest.stat().st_size, 'command': [str(c).replace(str(root) + '/', '') for c in command],
                           'tools': versions, 'derivedAt': time.time()}
        record_path.write_text(json.dumps(record, indent=1, sort_keys=True) + '\n')
    return {'derived': len(record)}


def probe(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)], capture_output=True, text=True)
    if r.returncode != 0:
        return {'readable': False, 'error': r.stderr.strip()[-300:]}
    j = json.loads(r.stdout)
    streams = [{k: s.get(k) for k in ('codec_type', 'codec_name', 'width', 'height', 'r_frame_rate', 'sample_rate', 'channels', 'bits_per_raw_sample') if s.get(k) is not None}
               for s in j.get('streams', [])]
    fmt = j.get('format', {})
    return {'readable': True, 'format': fmt.get('format_name'), 'duration': fmt.get('duration'), 'streams': streams}


def mp4_brand(path):
    head = pathlib.Path(path).read_bytes()[:16]
    return head[8:12].decode('latin1') if head[4:8] == b'ftyp' else None


def resolve(expect, facts, path):
    out = {}
    for instrument, value in expect.items():
        if value == 'by-dimensions':
            video = [s for s in facts.get('streams', []) if s.get('codec_type') == 'video' and s.get('width')]
            if not video:
                out[instrument] = 'eligible'  # no recognized dimensions establish nothing; the instrument decides
                continue
            w, h = video[0]['width'], video[0]['height']
            out[instrument] = 'refused:pixel-limit' if w * h > PIXEL_MAX or w > PIXEL_SIDE_MAX or h > PIXEL_SIDE_MAX else \
                'refused:pixel-minimum' if w < PIXEL_SIDE_MIN or h < PIXEL_SIDE_MIN else 'eligible'
        elif value == 'by-mp4-brand':
            out[instrument] = 'eligible' if mp4_brand(path) in C2PA_MP4_BRANDS else 'refused:c2pa-format-unsupported'
        else:
            out[instrument] = value
    return out


def documented_codes(path):
    """Every validation status code in a C2PA Tool detailed report, as published by the source."""
    if not path.exists():
        return None
    text = path.read_text()
    return sorted(set(re.findall(r'"code"\s*:\s*"([^"]+)"', text)))


def manifest(root, out):
    root, sources, derived = pathlib.Path(root), load('sources.json'), load('derived.json')
    acquired, made = json.loads((root / 'acquired.json').read_text()), json.loads((root / 'derived.json').read_text())
    entries = []
    for o in sources['originals']:
        a, path = acquired['originals'][o['id']], root / acquired['originals'][o['id']]['file']
        facts, src = probe(path), sources['sources'][o['source']]
        entries.append({'id': o['id'], 'role': 'original', 'kind': o['kind'], 'purpose': o['purpose'], 'file': a['file'], 'sha256': a['sha256'], 'byteLength': a['byteLength'],
                        'source': o['source'], 'url': a['url'], 'license': o.get('license', src['license']), 'attribution': src['attribution'], 'revision': src['revision'],
                        'documented': o.get('documented', {}), 'documentedC2paCodes': documented_codes(root / 'sources/c2pa-detailed' / (o['id'] + '.json')),
                        'mp4Brand': mp4_brand(path), 'probe': facts, 'expect': resolve(o['expect'], facts, path)})
    for d in derived['derived']:
        m, path = made[d['id']], root / made[d['id']]['file']
        facts, parent = probe(path), next(e for e in entries if e['id'] == d['parent'])
        entries.append({'id': d['id'], 'role': 'derived', 'kind': d['kind'], 'purpose': d['purpose'], 'file': m['file'], 'sha256': m['sha256'], 'byteLength': m['byteLength'],
                        'parent': d['parent'], 'parentSha256': m['parentSha256'], 'recipe': d['recipe'], 'command': m['command'], 'tools': m['tools'],
                        'construction': d['construction'], 'license': parent['license'], 'attribution': parent['attribution'] + ' Derived control made by ZeroBandwidth.',
                        'mp4Brand': mp4_brand(path), 'probe': facts, 'expect': resolve(d['expect'], facts, path)})
    doc = {'schema': 'forensics-reference-corpus-manifest/v1', 'policy': sources['policy'], 'rejectedSources': sources['rejected'],
           'sources': {k: {f: v[f] for f in ('name', 'home', 'revision', 'license', 'attribution')} for k, v in sources['sources'].items()},
           'tools': tool_versions(root), 'counts': {'originals': len(sources['originals']), 'derived': len(derived['derived'])},
           'totalBytes': sum(e['byteLength'] for e in entries), 'entries': entries}
    pathlib.Path(out).write_text(json.dumps(doc, indent=1, sort_keys=True) + '\n')
    return doc['counts'] | {'totalBytes': doc['totalBytes']}


def verify(root, manifest_path):
    root, doc = pathlib.Path(root), json.loads(pathlib.Path(manifest_path).read_text())
    bad = [e['id'] for e in doc['entries'] if not (root / e['file']).is_file() or sha_file(root / e['file']) != e['sha256']]
    return {'files': len(doc['entries']), 'mismatched': bad}


# ---- exercise: the application's own routes, never its data directory ----

def classify(status, body):
    message = (body or {}).get('error') if isinstance(body, dict) else None
    message = message or ''
    if status == 202:
        return 'admitted'
    if status == 503:
        return 'eligible'  # passed every eligibility check; no native service behind this instance
    for code, prefix in (('pixel-limit', "Image exceeds the Pixel Structure"), ('pixel-minimum', "Image is smaller than the Pixel Structure"),
                         ('source-not-jpeg', 'JPEG Structure requires JPEG-encoded'), ('c2pa-format-unsupported', 'The installed Content Credentials (C2PA) reader cannot open'),
                         ('byte-bound', "Evidence exceeds the analyzer's qualified byte bound")):
        if message.startswith(prefix):
            return 'refused:' + code
    return f'unexpected:{status}:{message[:120]}'


def operation_of(e):
    """The declared transformation for a derived control, from its recorded recipe, command and tool versions."""
    tools = e['tools']
    if e['recipe'] == 'ffmpeg':
        tool, version = 'FFmpeg', tools['ffmpeg'].split()[2]
    elif e['recipe'] == 'exiftool':
        tool, version = 'ExifTool', tools['exiftool']
    else:
        tool, version = 'scripts/forensics-corpus/corpus.py', None
    return {'name': f"{e['recipe']}: {e['purpose']}"[:120], 'tool': tool, 'toolVersion': version, 'description': ' '.join(e['construction'])[:1000]}


def transformation_manifest(e, parent):
    """forensic-known-transformation-manifest/v1 for one derived control; supplied documentation, never authenticated authorship."""
    return {'schema': 'forensic-known-transformation-manifest/v1', 'source': {'sha256': parent['sha256'], 'byteLength': parent['byteLength']},
            'target': {'sha256': e['sha256'], 'byteLength': e['byteLength']}, 'operation': operation_of(e),
            'documentation': ('Reference-corpus derived control ' + e['id'] + '. Command: ' + ' '.join(e['command']))[:1500]}


def exercise(root, manifest_path, base, out_path, mode):
    root, doc = pathlib.Path(root), json.loads(pathlib.Path(manifest_path).read_text())

    def call(path, body=None, headers=None):
        headers = {'Origin': base, **(headers or {})}
        if isinstance(body, dict):
            body, headers['content-type'] = json.dumps(body).encode(), 'application/json'
        try:
            with urllib.request.urlopen(urllib.request.Request(base + path, data=body, headers=headers), timeout=300) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, {'error': raw[:200].decode('utf-8', 'replace')}

    def acquire_bytes(raw, filename, mime):
        return call(f'/api/forensics/cases/{case}/evidence', raw, {'content-type': 'application/octet-stream',
                                                                  'x-forensic-filename': urllib.parse.quote(filename), 'x-forensic-declared-mime': mime})

    status, created = call('/api/forensics/cases', {'title': f'Reference corpus {time.strftime("%Y-%m-%d %H:%M")}', 'description': 'Disposable isolated state; independently sourced reference media and derived controls.'})
    assert status == 201, created
    case, rows, acquired = created['case']['id'], [], {}
    for e in doc['entries']:
        status, r = acquire_bytes((root / e['file']).read_bytes(), pathlib.Path(e['file']).name, e['kind'])
        row = {'id': e['id'], 'acquisition': status, 'identityMatches': status in (200, 201) and r['evidence']['original']['sha256'] == e['sha256'], 'instruments': {}}
        if status in (200, 201):
            evidence = r['evidence']['id']
            acquired[e['id']] = {'evidenceId': evidence, 'artifact': r['evidence']['original']}
            for instrument in INSTRUMENTS[e['kind'].split('/')[0]]:
                s, b = call('/api/forensics/experiments', {'caseId': case, 'evidenceId': evidence, 'analyzerId': instrument, 'idempotencyKey': str(uuid.uuid4())})
                observed = classify(s, b)
                expected = e['expect'].get(instrument, 'eligible')
                comparable = 'eligible' if expected == 'eligible-not-applicable' else expected
                if mode == 'private' and comparable == 'eligible':
                    ok = observed == 'eligible'
                else:
                    ok = observed == comparable or (comparable == 'eligible' and observed == 'admitted')
                row['instruments'][instrument] = {'expected': expected, 'observed': observed, 'matches': ok, 'message': (b or {}).get('error') if s >= 300 else None}
        rows.append(row)
        print(json.dumps({'id': e['id'], 'acquisition': status, 'mismatches': [k for k, v in row['instruments'].items() if not v['matches']]}), flush=True)
    lineage = declare_lineage(doc, acquired, acquire_bytes, call, case)
    detail = call(f'/api/forensics/cases/{case}')[1]
    readback = {e['original']['sha256'] for e in detail['evidence']}
    result = {'mode': mode, 'base': base, 'caseId': case, 'files': len(rows), 'acquired': sum(1 for r in rows if r['identityMatches']),
              'identityReadback': sum(1 for e in doc['entries'] if e['sha256'] in readback),
              'checks': sum(len(r['instruments']) for r in rows), 'mismatches': [{'id': r['id'], 'instrument': k, **v} for r in rows for k, v in r['instruments'].items() if not v['matches']],
              'lineage': lineage, 'after': {'experiments': len(detail['experiments']), 'attempts': len(detail['attempts']), 'evidence': len(detail['evidence'])}, 'rows': rows}
    pathlib.Path(out_path).write_text(json.dumps(result, indent=1) + '\n')
    return {k: result[k] for k in ('mode', 'files', 'acquired', 'identityReadback', 'checks', 'after')} | {'mismatches': len(result['mismatches']),
            'lineage': {k: lineage[k] for k in ('declared', 'readBack', 'listed', 'failures')}}


def declare_lineage(doc, acquired, acquire_bytes, call, case):
    """Declare every derived control as a documented known transformation of its parent, read each declaration back,
    and check one deliberately mismatched manifest is refused. Declarations are supplied context: the application
    must keep shared origin, execution and authenticity UNKNOWN."""
    entries, rows, failures = {e['id']: e for e in doc['entries']}, [], []
    unknown = {'sharedOrigin': 'UNKNOWN', 'transformationExecuted': 'UNKNOWN', 'authenticity': 'UNKNOWN'}
    manifests = {}
    for e in (e for e in doc['entries'] if e['role'] == 'derived'):
        material = json.dumps(transformation_manifest(e, entries[e['parent']]), sort_keys=True, separators=(',', ':')).encode()
        status, r = acquire_bytes(material, e['id'] + '.known-transformation.json', 'application/json')
        if status not in (200, 201):
            failures.append({'id': e['id'], 'step': 'manifest-acquisition', 'status': status, 'error': r.get('error')})
            continue
        manifests[e['id']] = {'evidenceId': r['evidence']['id'], 'artifact': r['evidence']['original']}
        body = {'source': acquired[e['parent']], 'target': acquired[e['id']], 'operation': operation_of(e), 'manifest': manifests[e['id']],
                'note': 'Reference-corpus derived control; construction recorded in the corpus manifest.', 'supersedes': None}
        status, r = call(f'/api/forensics/cases/{case}/lineage', body)
        view = r.get('lineage') or {}
        declaration = view.get('declaration') or {}
        ok = status == 201 and declaration.get('support') == 'DOCUMENTED_DECLARATION' and declaration.get('byteIdentity') == 'DIFFERENT_SHA256_OR_LENGTH' \
            and declaration.get('inferences') == unknown and view.get('verification') == 'SELECTED_ARTIFACTS_REVERIFIED'
        row = {'id': e['id'], 'status': status, 'declared': ok, 'eventId': (view.get('event') or {}).get('id'), 'eventSha256': view.get('eventSha256')}
        if ok:
            s, back = call(f'/api/forensics/cases/{case}/lineage?declarationId={row["eventId"]}')
            again = (back or {}).get('lineage') or {}
            row['readBack'] = s == 200 and again.get('declaration') == declaration and again.get('eventSha256') == row['eventSha256'] \
                and again.get('status') == 'CURRENT' and again.get('verification') == 'SELECTED_ARTIFACTS_REVERIFIED'
        else:
            failures.append({'id': e['id'], 'step': 'declaration', 'status': status, 'error': r.get('error')})
        rows.append(row)
    # Negative control: a manifest that binds a different target must be refused, and nothing recorded.
    derived = [e['id'] for e in doc['entries'] if e['role'] == 'derived' and e['id'] in manifests]
    wrong = {'source': acquired[entries[derived[0]]['parent']], 'target': acquired[derived[0]], 'operation': operation_of(entries[derived[1]]),
             'manifest': manifests[derived[1]], 'note': '', 'supersedes': None}
    status, r = call(f'/api/forensics/cases/{case}/lineage', wrong)
    refusal = {'target': derived[0], 'manifestOf': derived[1], 'status': status, 'error': r.get('error'), 'refused': status == 409}
    if not refusal['refused']:
        failures.append({'step': 'mismatched-manifest', **refusal})
    s, listed = call(f'/api/forensics/cases/{case}/lineage')
    current = [v for v in (listed or {}).get('lineages', []) if v.get('status') == 'CURRENT']
    return {'declared': sum(1 for r in rows if r['declared']), 'readBack': sum(1 for r in rows if r.get('readBack')), 'listed': len(current),
            'mismatchedManifest': refusal, 'failures': failures, 'rows': rows}


# ---- lifecycle: one case's analyses through receipts, findings, reports and verified archives ----

VIEW_ROUTES = {'jpeg-structure': 'jpeg', 'pixel-domain': 'pixel', 'video-timing': 'video-timing', 'video-inspection': 'video-inspection',
               'video-navigation': 'video-navigation', 'audio-inspection': 'audio', 'audio-navigation': 'audio-navigation'}


def http(base):
    """JSON (or raw bytes with headers) over the application's own routes, as a same-origin client."""
    def call(path, body=None, raw=False):
        headers = {'Origin': base}
        data = None
        if body is not None:
            data, headers['content-type'] = json.dumps(body).encode(), 'application/json'
        try:
            with urllib.request.urlopen(urllib.request.Request(base + path, data=data, headers=headers), timeout=600) as r:
                payload = r.read()
                return (r.status, payload, dict(r.headers)) if raw else (r.status, json.loads(payload))
        except urllib.error.HTTPError as e:
            payload = e.read()
            try:
                return (e.code, json.loads(payload)) if not raw else (e.code, payload, dict(e.headers))
            except ValueError:
                return (e.code, {'error': payload[:300].decode('utf-8', 'replace')}) if not raw else (e.code, payload, dict(e.headers))
    return call


def c2pa_projection(receipt):
    value = next((f['value'] for f in receipt['findings'] if f['name'] == 'c2pa-offline-report'), None) or {}
    codes = set()

    def walk(v):
        if isinstance(v, dict):
            for k, x in v.items():
                codes.add(x) if k == 'code' and isinstance(x, str) else walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    walk(value.get('raw'))
    categorised = {s['code'] for key in ('assetBinding', 'signature', 'timestamp', 'timestampTrust', 'revocation', 'signerTrust') for s in (value.get(key) or {}).get('statuses', [])}
    return {'manifestPresence': value.get('manifestPresence'), **{k: (value.get(k) or {}).get('state') for k in ('assetBinding', 'signature', 'signerTrust', 'timestamp')},
            'codes': sorted(codes), 'uncategorised': sorted(codes - categorised)}


def lifecycle(base, case, manifest_path, out_path, verifier):
    """Steps 4-11 of the reference lifecycle against one case whose analyses have settled."""
    call, doc = http(base), json.loads(pathlib.Path(manifest_path).read_text())
    by_sha = {e['sha256']: e for e in doc['entries']}
    status, detail = call(f'/api/forensics/cases/{case}')
    assert status == 200, detail
    evidence, specs = {e['id']: e for e in detail['evidence']}, {s['id']: s for s in detail['experiments']}
    out = {'base': base, 'caseId': case, 'checks': {}, 'receipts': [], 'c2pa': [], 'failures': []}

    def check(name, ok, **facts):
        out['checks'][name] = {'ok': bool(ok), **facts}
        if not ok:
            out['failures'].append(name)

    # 4. sealed receipts and their source bindings; 5. adopted outputs through each instrument's own view
    for r in detail['receipts']:
        s, again = call(f"/api/forensics/receipts/{r['id']}")
        spec = specs.get(r['experimentId'])
        sources = [evidence[i['evidenceId']]['original'] for i in spec['inputs']] if spec else None
        row = {'id': r['id'], 'analyzer': r['analyzer']['id'], 'completion': r['completion'], 'receiptSha256': r['receiptSha256'],
               'corpusEntry': by_sha.get(sources[0]['sha256'], {}).get('id') if sources else None,
               'readBack': s == 200 and again.get('receipt') == r, 'specBound': bool(spec) and r['specSha256'] == spec['specSha256'],
               'sourcesBound': sources == r['inputs'], 'outputs': len(r['outputs']), 'findings': len(r['findings'])}
        if r['analyzer']['id'] in VIEW_ROUTES and r['completion'] == 'complete':
            row['view'] = call(f"/api/forensics/{VIEW_ROUTES[r['analyzer']['id']]}/{r['id']}?caseId={case}")[0]
        out['receipts'].append(row)
        # 6. C2PA against the source's published validation codes, with binding, signature and trust kept apart
        if r['analyzer']['id'] == 'c2pa' and r['completion'] == 'complete' and row['corpusEntry']:
            projection, documented = c2pa_projection(r), by_sha[sources[0]['sha256']].get('documentedC2paCodes')
            out['c2pa'].append({'entry': row['corpusEntry'], **projection, 'documented': documented,
                                'documentedNotObserved': sorted(set(documented or []) - set(projection['codes'])) if documented is not None else None})
    check('receipts-read-back-and-bound', all(r['readBack'] and r['specBound'] and r['sourcesBound'] for r in out['receipts']), receipts=len(out['receipts']))
    check('complete-receipts-readable-through-their-views', all(r.get('view', 200) == 200 for r in out['receipts']),
          views=sum(1 for r in out['receipts'] if 'view' in r))

    complete = [r for r in detail['receipts'] if r['completion'] == 'complete' and r['findings']]
    cited = next((r for r in complete if r['analyzer']['id'] == 'c2pa' and c2pa_projection(r)['assetBinding'] == 'invalid'), complete[0])
    spec = specs[cited['experimentId']]
    source = {'evidenceId': spec['inputs'][0]['evidenceId'], 'artifact': evidence[spec['inputs'][0]['evidenceId']]['original']}
    ref = lambda record: {'entityId': record['record']['entityId'], 'eventId': record['event']['id'], 'eventSha256': record['eventSha256']}

    # 7. an investigator question and a finding that cites an exact sealed receipt
    qid = str(uuid.uuid4())
    s, q = call(f'/api/forensics/cases/{case}/investigation', {'requestId': qid, 'previous': None, 'record': {
        'kind': 'question', 'entityId': qid, 'title': 'Does this file\'s Content Credentials hard binding still match its bytes?',
        'description': 'Reference-corpus lifecycle check.', 'evidence': [source], 'status': 'open'}})
    check('question-recorded', s == 201, status=s, error=q.get('error') if s != 201 else None)
    finding_ids = [f['id'] for f in cited['findings']][:1]
    fid = str(uuid.uuid4())
    finding = {'kind': 'finding', 'entityId': fid, 'source': source, 'question': ref(q['record']) if s == 201 else None, 'anchor': None,
               'observation': 'The offline credential report records the asset binding as invalid.', 'interpretation': None, 'hypothesis': None,
               'limitations': ['Signer trust is not established offline; this observation says nothing about how or why the bytes differ.'],
               'review': {'status': 'draft', 'note': ''},
               'citations': [{'receiptId': cited['id'], 'receiptSha256': cited['receiptSha256'], 'findingIds': finding_ids, 'relation': 'supports', 'coverage': {'kind': 'recorded-scope'}}]}
    s, f1 = call(f'/api/forensics/cases/{case}/investigation', {'requestId': fid, 'previous': None, 'record': finding})
    check('finding-with-receipt-citation-recorded', s == 201, status=s, error=f1.get('error') if s != 201 else None)

    # 8. a superseding correction
    corrected = {**finding, 'observation': 'The offline credential report records the asset binding as invalid while the claim signature validates.',
                 'review': {'status': 'reviewed', 'note': 'Corrected to state the signature result separately.'}}
    s, f2 = call(f'/api/forensics/cases/{case}/investigation', {'requestId': str(uuid.uuid4()), 'previous': ref(f1['record']) if 'record' in f1 else None, 'record': corrected})
    check('correction-recorded', s == 201, status=s, error=f2.get('error') if s != 201 else None)
    _, inv = call(f'/api/forensics/cases/{case}/investigation')
    states = {v['event']['id']: v['status'] for v in inv['investigation']['findings']}
    check('original-finding-superseded-correction-current', 'record' in f2 and states.get(f1['record']['event']['id']) == 'SUPERSEDED' and states.get(f2['record']['event']['id']) == 'CURRENT', states=states)

    # 9. the cited receipt's own export package, verified offline; then the investigator report that requires it, and its print
    s, receipt_export = call('/api/forensics/exports', {'receiptId': cited['id'], 'includeOriginals': False})
    supporting = []
    if s == 201:
        record = receipt_export['record']
        ds, tar, headers = call(f"/api/forensics/exports/{receipt_export['exportId']}", raw=True)
        bundle = pathlib.Path(out_path).with_suffix('.receipt-export.tar')
        bundle.write_bytes(tar)
        verified = subprocess.run([sys.executable, '-I', '-B', verifier, str(bundle), '--expected-sha256', record['sha256']], capture_output=True, text=True)
        check('receipt-archive-verified', ds == 200 and hashlib.sha256(tar).hexdigest() == record['sha256'] and verified.returncode == 0, sha256=record['sha256'], bytes=len(tar),
              verifier=verified.stdout.strip()[-300:] or verified.stderr.strip()[-300:])
        supporting = [{'exportId': receipt_export['exportId'], 'receiptId': cited['id'], 'receiptSha256': cited['receiptSha256'], 'sha256': record['sha256'],
                       'byteLength': record['byteLength'], 'includeOriginals': False}]
    else:
        check('receipt-archive-verified', False, status=s, error=receipt_export.get('error'))
    s, report = call(f'/api/forensics/cases/{case}/investigator-reports', {'schema': 'forensic-investigator-report-selection/v1', 'requestId': str(uuid.uuid4()), 'caseId': case,
                     'title': 'Reference corpus lifecycle', 'questions': [ref(q['record'])] if 'record' in q else [], 'findings': [ref(f2['record'])] if 'record' in f2 else [],
                     'includeOriginals': False, 'supportingExports': supporting})
    check('investigator-report-created', s == 201, status=s, error=report.get('error') if s != 201 else None)
    if s == 201:
        exp = report['record']['id']
        ps, html, headers = call(f'/api/forensics/cases/{case}/investigator-reports?exportId={exp}&format=print-v1', raw=True)
        check('investigator-report-print-readable', ps == 200 and b'<html' in html.lower()[:2000], status=ps, sha256=headers.get('x-content-sha256'), bytes=len(html))
        out['investigatorReport'] = {'exportId': exp, 'printSha256': headers.get('x-content-sha256')}

    # Supplied transformations: each derived control present in the case, declared against its parent with a documented manifest.
    acquired = {by_sha[e['original']['sha256']]['id']: {'evidenceId': e['id'], 'artifact': e['original']} for e in detail['evidence'] if e['original']['sha256'] in by_sha}
    present = {**doc, 'entries': [e for e in doc['entries'] if e['id'] in acquired and (e['role'] == 'original' or e['parent'] in acquired)]}

    def acquire_bytes(raw, filename, mime):
        request = urllib.request.Request(f'{base}/api/forensics/cases/{case}/evidence', data=raw, headers={'Origin': base, 'content-type': 'application/octet-stream',
                                         'x-forensic-filename': urllib.parse.quote(filename), 'x-forensic-declared-mime': mime})
        try:
            with urllib.request.urlopen(request, timeout=300) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')
    lineage = declare_lineage(present, acquired, acquire_bytes, call, case) if sum(e['role'] == 'derived' for e in present['entries']) >= 2 else None
    check('known-transformations-declared-and-read-back', lineage is not None and lineage['declared'] == lineage['readBack'] == len([e for e in present['entries'] if e['role'] == 'derived'])
          and lineage['mismatchedManifest']['refused'], declared=lineage and lineage['declared'], failures=lineage and lineage['failures'])
    # A cited declaration must touch a selected receipt's source ancestry: take up to four, each with a completed receipt on one endpoint.
    entries_by_id, declarations, chosen = {e['id']: e for e in present['entries']}, [], []
    receipt_on = lambda evidence_id: next((r for r in complete if specs[r['experimentId']]['inputs'][0]['evidenceId'] == evidence_id and r not in chosen), None)
    for row in [r for r in (lineage or {}).get('rows', []) if r.get('declared')]:
        endpoint = receipt_on(acquired[row['id']]['evidenceId']) or receipt_on(acquired[entries_by_id[row['id']]['parent']]['evidenceId'])
        if endpoint and len(declarations) < 4:
            declarations.append({'eventId': row['eventId'], 'eventSha256': row['eventSha256']}); chosen.append(endpoint)
    chosen += [r for r in complete if r not in chosen][:8 - len(chosen)]

    # 10. a case report export with originals, downloaded and verified offline by the independent verifier
    s, case_report = call(f'/api/forensics/cases/{case}/reports', {'schema': 'forensic-case-report-selection/v1', 'caseId': case, 'title': 'Reference corpus lifecycle',
                          'receipts': [{'receiptId': r['id'], 'receiptSha256': r['receiptSha256'], 'findingIds': [r['findings'][0]['id']]} for r in chosen],
                          'notes': [], 'knownTransformations': declarations, 'includeOriginals': True})
    check('case-report-created', s == 201, status=s, error=case_report.get('error') if s != 201 else None)
    if s == 201:
        ds, tar, headers = call(case_report['downloadUrl'], raw=True)
        bundle = pathlib.Path(out_path).with_suffix('.case-report.tar')
        bundle.write_bytes(tar)
        digest = hashlib.sha256(tar).hexdigest()
        verified = subprocess.run([sys.executable, '-I', '-B', verifier, str(bundle), '--expected-sha256', case_report['record']['sha256']], capture_output=True, text=True)
        check('case-archive-verified', ds == 200 and digest == headers.get('x-content-sha256') == case_report['record']['sha256'] and verified.returncode == 0,
              sha256=digest, bytes=len(tar), verifier=verified.stdout.strip()[-600:] or verified.stderr.strip()[-600:])
        out['caseReport'] = {'exportId': case_report['exportId'], 'sha256': digest, 'receipts': len(chosen)}

    # 11. reopen: every recorded identity is unchanged
    _, again = call(f'/api/forensics/cases/{case}')
    _, inv2 = call(f'/api/forensics/cases/{case}/investigation')
    # New records were appended above (supplied manifests, receipt exports); every earlier identity must be exactly as first read.
    receipts_again, evidence_again = {r['id']: r['receiptSha256'] for r in again['receipts']}, {e['id']: e['original']['sha256'] for e in again['evidence']}
    findings_again = {v['event']['id']: v['eventSha256'] for v in inv2['investigation']['findings']}
    check('identities-unchanged-on-reopen', all(receipts_again.get(r['id']) == r['receiptSha256'] for r in detail['receipts'])
          and all(evidence_again.get(e['id']) == e['original']['sha256'] for e in detail['evidence'])
          and all(findings_again.get(v['event']['id']) == v['eventSha256'] for v in inv['investigation']['findings']),
          receipts=len(detail['receipts']), evidence=len(detail['evidence']), findings=len(inv['investigation']['findings']))
    pathlib.Path(out_path).write_text(json.dumps(out, indent=1) + '\n')
    return {'receipts': len(out['receipts']), 'c2pa': len(out['c2pa']), 'checks': {k: v['ok'] for k, v in out['checks'].items()}, 'failures': out['failures']}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('command', choices=['acquire', 'derive', 'manifest', 'verify', 'exercise', 'lifecycle'])
    ap.add_argument('--root')
    ap.add_argument('--case')
    ap.add_argument('--verifier', default=str(HERE.parent / 'verify-forensic-bundle.py'))
    ap.add_argument('--manifest', default=str(DOCS / 'manifest.json'))
    ap.add_argument('--base')
    ap.add_argument('--out')
    ap.add_argument('--mode', choices=['private', 'full'], default='private')
    a = ap.parse_args()
    if a.command != 'lifecycle' and not a.root:
        ap.error('--root is required')
    if a.command == 'lifecycle' and not (a.base and a.case and a.out):
        ap.error('lifecycle requires --base, --case and --out')
    if a.command == 'acquire':
        result = acquire(a.root)
    elif a.command == 'derive':
        result = derive(a.root)
    elif a.command == 'manifest':
        result = manifest(a.root, a.manifest)
    elif a.command == 'verify':
        result = verify(a.root, a.manifest)
    elif a.command == 'lifecycle':
        result = lifecycle(a.base, a.case, a.manifest, a.out, a.verifier)
    else:
        result = exercise(a.root, a.manifest, a.base, a.out, a.mode)
    print(json.dumps(result, indent=1))


if __name__ == '__main__':
    sys.exit(main())
