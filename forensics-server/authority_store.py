"""Service-owned immutable admission generations; no authority-schema changes.

The witness and anchor detect replacement/deletion inside the service-owned
store. They do not claim protection against coordinated owner-level rewriting
of the witness, records and independent launch evidence. Service startup also
checks retained launch bindings rather than trusting a reconstructed latest ID.
"""
import contextlib
import copy
import fcntl
import hashlib
import json
import os
import pathlib
import stat
import tempfile

from protocol import Refusal, canonical, digest

DOMAIN = 'spatial-d1c'
LEGACY = {'d1c-execution-admission.json': DOMAIN,
          'scene-execution-admission.json': 'spatial-scene/legacy'}


def require(condition, message):
    if not condition:
        raise Refusal('admission-generation-refused', message)


def file_identity(st):
    return {'device': st.st_dev, 'inode': st.st_ino}


def read_file(path, maximum=8 * 1024**2):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid()
                and stat.S_IMODE(before.st_mode) == 0o600 and before.st_nlink == 1
                and before.st_size <= maximum, 'Authority file is not a private bounded regular leaf')
        chunks = []; size = 0
        while True:
            data = os.read(fd, 65536)
            if not data: break
            size += len(data); require(size <= maximum, 'Authority file grew beyond its bound'); chunks.append(data)
        stable = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(stable(before) == stable(os.fstat(fd)) == stable(os.stat(path, follow_symlinks=False)),
                'Authority file changed while being read')
        raw = b''.join(chunks)
        return raw, {**file_identity(before), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw),
                     'ctimeNs': str(before.st_ctime_ns)}
    finally:
        os.close(fd)


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try: os.fsync(fd)
    finally: os.close(fd)


def key_for(admission, domain=DOMAIN):
    require(isinstance(admission, dict), 'Admission is missing')
    implementation = admission.get('implementationSha256')
    require(isinstance(implementation, str) and len(implementation) == 64
            and all(c in '0123456789abcdef' for c in implementation), 'Admission implementation identity is invalid')
    if domain == DOMAIN:
        require(admission.get('schema') == 'forensic-spatial-d1c-admission/v1', 'D1c admission schema differs')
        scope = admission.get('scopeSha256')
        require(isinstance(scope, str) and len(scope) == 64 and all(c in '0123456789abcdef' for c in scope),
                'D1c admission scope identity is invalid')
    else:
        require(domain == 'spatial-scene/legacy' and admission.get('schema') == 'forensic-scene-execution-admission/v1',
                'Historical scene admission schema differs')
        scope = digest({k: admission.get(k) for k in ('purpose', 'actions', 'compatibilitySha256', 'environmentSha256', 'profile')})
    # The complete existing payload includes gate/receipt basis, host and both modes.
    return {'schema': 'forensic-authority-generation-key/v1', 'domain': domain,
            'scopeSha256': scope, 'implementationSha256': implementation, 'contractSha256': digest(admission)}


class AdmissionStore:
    def __init__(self, root):
        self.root = pathlib.Path(root)
        self.directory = self.root / 'authority-generations'
        self.anchor = self.root / 'authority-generations.anchor.json'
        self.lock_path = self.root / 'authority-generations.lock'
        self.log = self.directory / 'witness.jsonl'
        # Construction/registry/status remain read-only. Only qualify calls append.
        with self.locked() as lock:
            self.load(lock)

    def initialize(self, lock):
        require(not self.directory.exists() and not self.directory.is_symlink(),
                'Authority store anchor is missing from an existing store')
        self.directory.mkdir(mode=0o700)
        fd = os.open(self.log, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try: os.fsync(fd)
        finally: os.close(fd)
        value = {'schema': 'forensic-authority-store-anchor/v1',
                 'directory': file_identity(self.directory.stat()), 'log': file_identity(self.log.stat()),
                 'lock': file_identity(os.fstat(lock))}
        self.publish(self.anchor, canonical(value).encode()); self.sync()
        rows = {}
        for entry in self.legacy_rows().values():
            self.append_witness(rows, {k: v for k, v in entry['entry'].items()
                                      if k not in ('schema', 'sequence', 'previousSha256')})
            rows = self.load(lock)

    def legacy_rows(self):
        rows = {}
        for basename, domain in LEGACY.items():
            path = self.root / basename
            if path.exists() or path.is_symlink():
                raw, facts = read_file(path); admission = json.loads(raw); key = key_for(admission, domain)
                generation = digest(key)
                require(generation not in rows, 'Legacy admission aliases another stored generation')
                previous = digest(next(reversed(rows.values()))['entry']) if rows else None
                entry = {'schema': 'forensic-authority-witness/v1', 'sequence': len(rows), 'previousSha256': previous,
                         'kind': 'legacy', 'generationId': generation, 'key': key, 'legacyBasename': basename, 'file': facts}
                rows[generation] = {'entry': entry, 'admission': admission}
        return rows

    @contextlib.contextmanager
    def locked(self, *, create=False):
        if not create and not self.anchor.exists():
            require(not self.anchor.is_symlink() and not self.directory.exists() and not self.directory.is_symlink()
                    and not self.lock_path.exists() and not self.lock_path.is_symlink(),
                    'Authority store anchor is missing from an existing store')
            yield None
            return
        fresh = False
        flags = os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC
        if create:
            try:
                fd = os.open(self.lock_path, flags | os.O_CREAT | os.O_EXCL, 0o600); fresh = True
            except FileExistsError:
                fd = os.open(self.lock_path, flags)
        else:
            fd = os.open(self.lock_path, flags)
        try:
            st = os.fstat(fd)
            require(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o600
                    and st.st_nlink == 1, 'Authority lock identity is invalid')
            fcntl.flock(fd, fcntl.LOCK_EX)
            require(file_identity(os.fstat(fd)) == file_identity(self.lock_path.stat(follow_symlinks=False)),
                    'Authority lock was replaced')
            if create and not self.anchor.exists():
                require(fresh and not self.anchor.is_symlink(), 'Authority initialization was interrupted')
                self.initialize(fd)
            yield fd
        finally:
            os.close(fd)

    def sync(self):
        sync_directory(self.directory)
        sync_directory(self.root)

    @staticmethod
    def publish(path, raw):
        fd, temporary = tempfile.mkstemp(prefix='.' + path.stem + '.', suffix='.receiving', dir=path.parent)
        try:
            try:
                remaining = memoryview(raw)
                while remaining: remaining = remaining[os.write(fd, remaining):]
                os.fsync(fd)
            finally: os.close(fd)
            os.link(temporary, path, follow_symlinks=False)
        finally:
            os.unlink(temporary)
            sync_directory(path.parent)

    def load(self, lock):
        if lock is None:
            return self.legacy_rows()
        raw, _ = read_file(self.anchor); anchor = json.loads(raw)
        directory = self.directory.stat(follow_symlinks=False)
        require(stat.S_ISDIR(directory.st_mode) and directory.st_uid == os.getuid()
                and stat.S_IMODE(directory.st_mode) == 0o700, 'Authority generation directory is not private')
        require(anchor == {'schema': 'forensic-authority-store-anchor/v1', 'directory': file_identity(directory),
                           'log': file_identity(self.log.stat(follow_symlinks=False)), 'lock': file_identity(os.fstat(lock))},
                'Authority store directory, log or lock was replaced')
        raw, _ = read_file(self.log, 16 * 1024**2)
        require(not raw or raw.endswith(b'\n'), 'Authority witness append is incomplete')
        rows = {}; previous = None; names = {'witness.jsonl'}; legacy_names = set(); seals = {}
        for number, line in enumerate(raw.splitlines()):
            entry = json.loads(line)
            require(canonical(entry).encode() == line and entry.get('schema') == 'forensic-authority-witness/v1'
                    and entry.get('sequence') == number and entry.get('previousSha256') == previous,
                    'Authority witness sequence changed')
            generation = entry.get('generationId'); key = entry.get('key')
            require(generation == digest(key), 'Authority generation key changed')
            kind = entry.get('kind')
            if kind == 'seal':
                require(generation in rows and generation not in seals
                        and rows[generation]['entry']['kind'] == 'generation' and rows[generation]['entry']['key'] == key,
                        'Authority generation seal is missing, duplicated or ambiguous')
                seals[generation] = entry
                previous = digest(entry)
                continue
            require(generation not in rows, 'Authority generation is duplicated or changed')
            if kind == 'legacy':
                name = entry.get('legacyBasename')
                require(name in LEGACY and name not in legacy_names, 'Historical authority mapping is ambiguous')
                legacy_names.add(name); path = self.root / name; domain = LEGACY[name]
            else:
                require(kind == 'generation', 'Unknown authority witness kind')
                name = generation + '.json'; names.add(name); path = self.directory / name; domain = DOMAIN
            payload, facts = read_file(path)
            reserved = facts if kind == 'legacy' else {k: v for k, v in facts.items() if k != 'ctimeNs'}
            require(reserved == entry.get('file'), 'Authority generation was changed, deleted or recreated')
            value = json.loads(payload)
            if kind == 'generation':
                require(set(value) == {'schema', 'generationId', 'key', 'admission'}
                        and value['schema'] == 'forensic-authority-generation/v1'
                        and value['generationId'] == generation and value['key'] == key, 'Generation envelope differs')
                admission = value['admission']
            else: admission = value
            require(key_for(admission, domain) == key, 'Stored admission contract differs from its generation')
            rows[generation] = {'entry': entry, 'admission': admission, 'facts': facts}
            previous = digest(entry)
        for generation, row in rows.items():
            if row['entry']['kind'] == 'generation':
                require(generation in seals and seals[generation].get('file') == row['facts'],
                        'Authority generation lacks its exact final lifetime seal')
        require(all(p.name in names or p.name.startswith('.') and p.name.endswith('.receiving')
                    for p in self.directory.iterdir()), 'Unwitnessed or ambiguous authority generation exists')
        return rows

    def append_witness(self, rows, value):
        raw, _ = read_file(self.log, 16 * 1024**2)
        require(not raw or raw.endswith(b'\n'), 'Authority witness append is incomplete')
        lines = raw.splitlines()
        previous = digest(json.loads(lines[-1])) if lines else None
        entry = {'schema': 'forensic-authority-witness/v1', 'sequence': len(lines), 'previousSha256': previous, **value}
        data = (canonical(entry) + '\n').encode()
        fd = os.open(self.log, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_CLOEXEC)
        try:
            remaining = memoryview(data)
            while remaining: remaining = remaining[os.write(fd, remaining):]
            os.fsync(fd)
        finally: os.close(fd)
        self.sync()

    def append(self, admission):
        key = key_for(admission); generation = digest(key)
        with self.locked(create=True) as lock:
            rows = self.load(lock)
            matches = [r for r in rows.values() if all(r['entry']['key'][k] == key[k]
                       for k in ('domain', 'scopeSha256', 'implementationSha256'))]
            require(len(matches) <= 1, 'Authority generation lookup is ambiguous')
            if matches:
                require(matches[0]['entry']['generationId'] == generation and matches[0]['admission'] == admission,
                        'Existing scope and implementation have a different immutable authority')
                self.sync(); return generation
            value = {'schema': 'forensic-authority-generation/v1', 'generationId': generation, 'key': key,
                     'admission': copy.deepcopy(admission)}
            raw = canonical(value).encode(); path = self.directory / (generation + '.json')
            fd, temporary = tempfile.mkstemp(prefix='.' + generation + '.', suffix='.receiving', dir=self.directory)
            try:
                try:
                    remaining = memoryview(raw)
                    while remaining: remaining = remaining[os.write(fd, remaining):]
                    os.fsync(fd)
                    facts = {**file_identity(os.fstat(fd)), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}
                finally: os.close(fd)
                # Reserve the immutable identity first. An interrupted publication
                # remains a fail-closed witness, never permission to recreate it.
                self.append_witness(rows, {'kind': 'generation', 'generationId': generation, 'key': key, 'file': facts})
                os.link(temporary, path, follow_symlinks=False)
            finally:
                os.unlink(temporary)
                sync_directory(self.directory)
            # link/unlink changes ctime. Seal the final lifetime after the owned
            # temporary is gone so even same-inode recreation cannot alias it.
            _, facts = read_file(path)
            self.append_witness(rows, {'kind': 'seal', 'generationId': generation, 'key': key, 'file': facts})
            self.load(lock)
            return generation

    def select(self, gpu, implementation):
        tool = getattr(gpu, 'tool', None) or {}
        with self.locked() as lock:
            rows = self.load(lock)
            if tool.get('probePurpose') not in ('spatial-d1c-gate/v1', 'spatial-d1c-scene/v1'): return None
            from spatial_d1c_probe import descriptor, read_scope, read_record
            d = descriptor(tool); scope = read_scope(d)
            matches = [r for r in rows.values() if r['entry']['key']['domain'] == DOMAIN
                       and r['entry']['key']['scopeSha256'] == d['scope']['sha256']
                       and r['entry']['key']['implementationSha256'] == implementation]
            require(len(matches) <= 1, 'Authority generation lookup is ambiguous')
            if not matches: return None
            admission = matches[0]['admission']
            require(admission['scope'] == scope and all(admission[k + 'Sha256'] == d[k]['sha256']
                    for k in ('scope', 'catalog', 'criteria', 'buildManifest')), 'Selected authority scope differs')
            if d['phase'] == 'gate':
                prospective = {}
                for rec in d['trainingCapsules']:
                    capsule = json.loads(read_record(rec, 16 * 1024**2)); child = descriptor(capsule, verify=True)
                    require(child['phase'] not in prospective, 'Prospective authority modes are ambiguous')
                    prospective[child['phase']] = {'environmentSha256': digest(capsule), 'descriptor': child}
                require(admission['trainingEnvironments'] == prospective, 'Selected authority changes prospective modes')
            else:
                require(admission['trainingEnvironments'][d['phase']] == {'environmentSha256': gpu.environment, 'descriptor': d},
                        'Selected authority mode or environment differs')
            return copy.deepcopy(admission)

    def binding(self, admission, mode, implementation, environment, descriptor, *, legacy_only=False):
        require(mode in ('atomic', 'deterministic'), 'Unknown D1c authority mode')
        key = key_for(admission); generation = digest(key)
        with self.locked() as lock:
            rows = self.load(lock); stored = rows.get(generation)
            require(stored is not None and stored['admission'] == admission, 'Unknown or missing authority generation')
            if legacy_only:
                require(stored['entry'].get('legacyBasename') == 'd1c-execution-admission.json',
                        'Historical execution lacks its original legacy authority')
            require(key['implementationSha256'] == implementation and descriptor.get('phase') == mode
                    and admission['trainingEnvironments'].get(mode) == {'environmentSha256': environment, 'descriptor': descriptor},
                    'Authority generation implementation or execution mode differs')
            resolution = {'schema': 'forensic-authority-resolution-key/v1', 'domain': DOMAIN + '/' + mode,
                          'generationId': generation, 'implementationSha256': implementation,
                          'environmentSha256': environment, 'descriptorSha256': digest(descriptor)}
            return {'schema': 'forensic-authority-launch-binding/v1', 'generationId': generation,
                    'resolutionSha256': digest(resolution), 'mode': mode, 'contractSha256': key['contractSha256']}

    def verify_row(self, row):
        request = row.get('request', {}); analyzer = request.get('analyzer', {})
        if analyzer.get('id') not in ('gaussian-train', 'spatial-render'): return
        context = row.get('d1cContext')
        manifest = row.get('manifest') or {}
        require(isinstance(manifest, dict), 'Execution manifest shape differs')
        execution = manifest.get('execution', {})
        require(isinstance(execution, dict), 'Execution authority envelope shape differs')
        if 'authorityGeneration' in row or any(k in execution for k in ('d1cAdmission', 'd1cDescriptor', 'd1cScope')):
            require(isinstance(context, dict), 'Execution lost its generation authority context')
        if context is None:
            with self.locked() as lock:
                known = [r['admission'] for r in self.load(lock).values()
                         if r['entry']['key']['domain'] == DOMAIN and r['entry']['key']['implementationSha256'] == analyzer.get('implementationSha256')]
                require(not any(v.get('environmentSha256') == analyzer.get('environmentSha256')
                                for a in known for v in a.get('trainingEnvironments', {}).values()),
                        'Known D1c execution lost its original authority context')
        if context is not None:
            require(isinstance(context, dict), 'D1c execution authority context is malformed')
            admission = context.get('d1cAdmission'); descriptor = context.get('d1cDescriptor', {})
            require(isinstance(admission, dict) and admission.get('scope') == context.get('d1cScope'),
                    'Execution is missing its exact D1c authority')
            if manifest:
                require(all(execution.get(k) == context.get(k) for k in ('d1cAdmission', 'd1cDescriptor', 'd1cScope')),
                        'Retained manifest differs from its original generation authority')
            expected = self.binding(admission, descriptor.get('phase'), analyzer.get('implementationSha256'),
                                    analyzer.get('environmentSha256'), descriptor,
                                    legacy_only='authorityGeneration' not in row)
            if 'authorityGeneration' in row:
                require(row['authorityGeneration'] == expected, 'Execution generation binding is stale or changed')
        elif execution.get('sceneExecutionAdmission') is not None:
            admission = execution['sceneExecutionAdmission']; generation = digest(key_for(admission, 'spatial-scene/legacy'))
            with self.locked() as lock:
                stored = self.load(lock).get(generation)
                require(stored is not None and stored['entry'].get('legacyBasename') == 'scene-execution-admission.json'
                        and stored['admission'] == admission and admission['implementationSha256'] == analyzer.get('implementationSha256')
                        and admission.get('environmentSha256') == analyzer.get('environmentSha256'),
                        'Historical scene authority differs from its original record')
