"""Research synthetic-view splats: a staged synthetic-view bundle for the governed reconstruction job. Standard library only.

RESEARCH ONLY, NEVER EVIDENCE (issue #18). A synthetic view is machine-generated; a splat trained with one is a research
artefact. This module names no generator: the bundle declares its generator as data (reconstruction_policy
synthetic_generator), and nothing here depends on which one.

It adds no execution stack. The service turns one `research-synthetic-splat` request into the ordinary `execute` of the
`gaussian-reconstruction` analyzer it wraps (same admission, Runner, candidate GPU child, capsule, sentinel proof,
memory/time accounting, frozen configuration and single active attempt), plus one thing the plain request cannot carry:
where the bundle is. Its bytes are then STAGED, hash-checked, into the attempt's own private scratch, and
reconstruction_job.plan() binds them through Staging.bind() under the existing native bundle policy
(reconstruction_policy.validate_synthetic_bundle: labels, hashes, held-back refusal, designed poses).

  {"version": 1, "action": "research-synthetic-splat",
   "execute": <a protocol `execute` of gaussian-reconstruction, a synthetic configuration and its syntheticBundleSha256>,
   "research": {"root": "<one directory name under the qualification base>", "bundle": "<relative directory in it>"}}

- Off by default. The service-side switch is the file SWITCH_NAME in the service root, holding exactly SWITCH_TEXT, owned by
  the service user, private, a single-link regular file. Without it the request is refused before anything is recorded.
- The root is one name directly under ~/.local/share/zerobandwidth/qualification/: a private (0700) directory the service
  user owns. The bundle is a relative directory inside it. Every directory on the way is opened without following a
  symlink; every file is a single-link regular file read once, bounded, and accepted only with the SHA-256 and size its
  manifest lists. The manifest is accepted only with the SHA-256 the request names.
- A plain `execute` naming a synthetic configuration is still refused (`synthetic-staging-unavailable`), and with this
  module removed every standard reconstruction behaves exactly as before: reconstruction_job reads only the optional
  runner attribute this module sets.
- Nothing here writes outside the attempt's scratch. The research receipt is written by the caller under the same root.
"""
import hashlib
import json
import os
import pathlib
import re
import stat

from protocol import Refusal, request as protocol_request
import reconstruction_policy as policy

ACTION = 'research-synthetic-splat'
ANALYZER = policy.ACTION
SWITCH_NAME = 'research-synthetic-views.switch'
SWITCH_TEXT = b'zb-research-synthetic-views/v1 on\n'
BASE_PARTS = ('.local', 'share', 'zerobandwidth', 'qualification')
BUNDLE_MANIFEST = 'bundle.json'
ROOT_NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$')
COMPONENT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$')
MAX_BUNDLE_DEPTH = 6
FILE_LIMIT = 32 * 1024 ** 2
STAGING_LIMIT = 512 * 1024 ** 2
STAGING_DIR = 'synthetic-staging'
ROLE_ORDER = (policy.ROLE_SYNTHETIC_MANIFEST, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_MASK)


def refuse(message, code='research-synthetic-refused'):
    raise Refusal(code, message)


def require(ok, message, code='research-synthetic-refused'):
    if not ok:
        refuse(message, code)


def base():
    """The qualification base: research roots live directly under it (tests replace this function)."""
    return pathlib.Path.home().joinpath(*BASE_PARTS)


# --- the switch -------------------------------------------------------------------------------------------------

def enabled(service_root):
    """True only when the service root holds the exact switch file: owned, private, single-link, regular."""
    path = pathlib.Path(service_root) / SWITCH_NAME
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return False
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_uid != os.getuid() or st.st_mode & 0o077 or st.st_size != len(SWITCH_TEXT):
            return False
        return os.read(fd, len(SWITCH_TEXT) + 1) == SWITCH_TEXT
    finally:
        os.close(fd)


# --- the request ------------------------------------------------------------------------------------------------

def research_block(value):
    require(isinstance(value, dict) and set(value) == {'root', 'bundle'} and all(isinstance(value[k], str) for k in value),
            'The research block names exactly a root and a bundle', 'invalid-request')
    require(ROOT_NAME.fullmatch(value['root']) is not None and value['root'] not in ('.', '..'),
            'The research root is one plain directory name under the qualification base', 'invalid-request')
    parts = value['bundle'].split('/')
    require(1 <= len(parts) <= MAX_BUNDLE_DEPTH and all(COMPONENT.fullmatch(p) is not None and p not in ('.', '..') for p in parts),
            'The bundle is a relative directory of plain names inside the research root', 'invalid-request')
    return {'root': value['root'], 'bundle': value['bundle']}


def request(value, service_root):
    """(execute request, research block) for one research-synthetic-splat request, or a refusal. The switch is checked
    first: switched off, nothing is parsed further and nothing is recorded."""
    if not enabled(service_root):
        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')
    require(isinstance(value, dict) and set(value) == {'version', 'action', 'execute', 'research'} and value.get('version') == 1
            and type(value.get('version')) is int and value.get('action') == ACTION, 'Research synthetic-view request has missing or unknown keys', 'invalid-request')
    execute = value['execute']
    require(isinstance(execute, dict) and execute.get('action') == 'execute', 'A research synthetic-view request wraps one execute request', 'invalid-request')
    protocol_request(execute)
    analyzer = execute['analyzer']
    require(analyzer['id'] == ANALYZER, 'Only the governed reconstruction analyzer trains a research synthetic-view splat', 'invalid-request')
    params = execute['parameters']
    config, _ = policy.frozen(params)
    require(policy.synthetic_block(config) is not None and params.get(policy.SYNTHETIC_PARAMETER) is not None,
            'A research synthetic-view splat names a synthetic configuration and its bundle', 'invalid-request')
    require(policy.learned_variant(execute['inputs']), 'Synthetic views train only from a frozen DA3-BASE run', 'invalid-request')
    return execute, research_block(value['research'])


# --- reading under the research root without following a link -------------------------------------------------------

def _open_dir(name, parent_fd, *, private=False, writable_by_others_ok=False):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent_fd)
    except OSError:
        refuse('A research directory is missing or is a link: %s' % name, 'research-root-refused')
    st = os.fstat(fd)
    ok = st.st_uid == os.getuid() and (not private or not st.st_mode & 0o077) and (writable_by_others_ok or not st.st_mode & 0o022)
    if not ok:
        os.close(fd)
        refuse('A research directory is not owned by the service user and closed to others: %s' % name, 'research-root-refused')
    return fd


def open_root(name):
    """A file descriptor on <base>/<name>, every component opened without following a link. The root must be private."""
    research_block({'root': name, 'bundle': 'x'})
    top = base()
    require(top.is_absolute(), 'The qualification base is not absolute', 'research-root-refused')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for part in top.parts[1:]:
            # Ancestors may be shared (the qualification base is 0775 on the Spark), never a link.
            nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            os.close(fd); fd = nxt
        require(os.fstat(fd).st_uid == os.getuid(), 'The qualification base is not owned by the service user', 'research-root-refused')
        root = _open_dir(name, fd, private=True)
        return root
    except OSError:
        refuse('The qualification base is missing or is a link', 'research-root-refused')
    finally:
        os.close(fd)


def _open_subdir(root_fd, relative):
    fd = os.dup(root_fd)
    try:
        for part in relative.split('/'):
            nxt = _open_dir(part, fd)
            os.close(fd); fd = nxt
        return fd
    except BaseException:
        os.close(fd)
        raise


def _read_file(dir_fd, relative, maximum, check=None):
    """(bytes, sha256) of one single-link regular file under dir_fd, no link followed anywhere on the way."""
    parts = relative.split('/')
    require(all(COMPONENT.fullmatch(p) is not None and p not in ('.', '..') for p in parts), 'A bundle file path is not a plain relative path', 'synthetic-bundle-invalid')
    fd = _open_subdir(dir_fd, '/'.join(parts[:-1])) if len(parts) > 1 else os.dup(dir_fd)
    try:
        try:
            leaf = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)
        except OSError:
            refuse('A bundle file is missing or is a link: %s' % relative, 'synthetic-bundle-invalid')
    finally:
        os.close(fd)
    try:
        before = os.fstat(leaf)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == os.getuid() and before.st_size <= maximum,
                'A bundle file is not a bounded single-link regular file of the service user: %s' % relative, 'synthetic-bundle-invalid')
        chunks, size = [], 0
        while True:
            if check:
                check()
            block = os.read(leaf, 1 << 20)
            if not block:
                break
            size += len(block)
            require(size <= maximum, 'A bundle file grew beyond its bound', 'synthetic-bundle-invalid')
            chunks.append(block)
        after = os.fstat(leaf)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(identity(before) == identity(after) and size == before.st_size, 'A bundle file changed while it was read', 'synthetic-bundle-invalid')
        raw = b''.join(chunks)
        return raw, hashlib.sha256(raw).hexdigest()
    finally:
        os.close(leaf)


# --- staging ------------------------------------------------------------------------------------------------------

def _staged_rows(manifest):
    """(path, sha256, bytes, role) of every frame and mask the manifest lists, from its shape alone. The full policy runs at
    bind time, against the run's own closure; this only decides which files to copy."""
    def bad():
        refuse('The synthetic bundle manifest does not list its frames and masks', 'synthetic-bundle-invalid')
    if not isinstance(manifest, dict) or not isinstance(manifest.get('frames'), list) or not isinstance(manifest.get('files'), dict):
        bad()
    rows, seen = [], set()
    for f in manifest['frames'][:policy.SYNTHETIC_MAX_FRAMES + 1]:
        if not isinstance(f, dict):
            bad()
        entries = [(f.get('path'), f.get('sha256'), f.get('bytes'), policy.ROLE_SYNTHETIC_FRAME)]
        mask = f.get('mask')
        if mask is not None:
            if not isinstance(mask, dict):
                bad()
            entries.append((mask.get('path'), mask.get('sha256'), mask.get('bytes'), policy.ROLE_SYNTHETIC_MASK))
        for path, sha, size, role in entries:
            if not (isinstance(path, str) and policy.SYNTHETIC_FILE_PATH.fullmatch(path) and isinstance(sha, str) and policy.SHA.fullmatch(sha)
                    and type(size) is int and 0 < size <= FILE_LIMIT):
                bad()
            if (path, sha) not in seen:
                seen.add((path, sha)); rows.append((path, sha, size, role))
    return rows


class Staging:
    """One attempt's staged bundle: its manifest and every frame and mask, copied once into the attempt's private scratch,
    each named by its SHA-256. Read by reconstruction_job.plan() through bind()."""

    def __init__(self, research, manifest_sha, directory, files):
        self.research = dict(research)
        self.manifest_sha = manifest_sha
        self.directory = pathlib.Path(directory)
        self.files = dict(files)  # sha256 -> (path, role, byteLength)

    def path(self, sha):
        return self.directory / sha

    def verify(self):
        """Every staged file still holds its bytes (called after the child ran, as the service re-checks its inputs)."""
        for sha, (_, _, size) in self.files.items():
            fd = os.open(self.path(sha), os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
            try:
                st = os.fstat(fd)
                require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size == size, 'A staged synthetic file changed', 'synthetic-bundle-unbound')
                digest = hashlib.sha256()
                while True:
                    block = os.read(fd, 1 << 20)
                    if not block:
                        break
                    digest.update(block)
                require(digest.hexdigest() == sha, 'A staged synthetic file changed', 'synthetic-bundle-unbound')
            finally:
                os.close(fd)

    def bind(self, *, params, config, inputs, localization, train):
        """The staged bundle as extra (row, path) inputs of this very run, or a refusal. Staged bytes are re-hashed, then
        the bundle is validated by the existing native policy against this request's own DA3 run, localization and
        held-back photographs. That policy is the leakage guard: every staged file is listed, by SHA-256, in the manifest
        it validates, so a held-back photograph's identity or bytes, a training photograph or any DA3/localization input
        is refused there (heldout-in-training, synthetic-leakage). Only exactly the files it accepted are granted."""
        require(policy.synthetic_block(config) is not None, 'This configuration trains on photographs only; a staged bundle is refused', 'synthetic-refused')
        require(policy.learned_variant(inputs), 'Synthetic views train only from a frozen DA3-BASE run', 'synthetic-refused')
        require(params.get(policy.SYNTHETIC_PARAMETER) == self.manifest_sha, 'The staged bundle is not the one the request names', 'synthetic-bundle-unbound')
        self.verify()
        heldout = [r['sha256'] for r in inputs if r['role'] == policy.ROLE_HELDOUT]
        facts = policy.synthetic_closure_facts(inputs[0]['sha256'], inputs[1]['sha256'], inputs[2]['sha256'], inputs[3]['sha256'], train, localization, heldout)
        manifest_bytes = self.path(self.manifest_sha).read_bytes()
        bundle = policy.validate_synthetic_bundle(manifest_bytes, self.manifest_sha, config, facts)
        wanted = [(self.manifest_sha, policy.ROLE_SYNTHETIC_MANIFEST)]
        wanted += [(f['displaySha256'], policy.ROLE_SYNTHETIC_FRAME) for f, _ in bundle['frames']]
        masks = sorted({f['mask']['sha256'] for f, _ in bundle['frames'] if f['mask'] is not None})
        wanted += [(sha, policy.ROLE_SYNTHETIC_MASK) for sha in masks]
        shas = [sha for sha, _ in wanted]
        require(len(set(shas)) == len(shas), 'One staged file would carry two roles', 'synthetic-bundle-invalid')
        require(set(shas) == set(self.files), 'The staged files differ from the bundle the policy accepted', 'synthetic-bundle-unbound')
        require(all(self.files[sha][1] == role for sha, role in wanted), 'A staged file differs in role from the bundle', 'synthetic-bundle-unbound')
        require(len(inputs) + len(wanted) <= policy.MAX_INPUTS, 'The photographs and the bundle exceed the reconstruction input bound', 'synthetic-bundle-invalid')
        return [({'sha256': sha, 'role': role, 'storage': 'research-staged'}, self.path(sha)) for sha, role in wanted]


def _write_private(path, raw):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        view = memoryview(raw)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    finally:
        os.close(fd)


def stage(research, params, directory, service_root, check=None):
    """Copy the bundle the request names into `directory` (created here, private), each file checked against the manifest's
    SHA-256 and size and the manifest against the request's SHA-256. Returns the Staging the Runner carries."""
    if not enabled(service_root):
        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')
    research = research_block(research)
    manifest_sha = params.get(policy.SYNTHETIC_PARAMETER)
    require(isinstance(manifest_sha, str) and policy.SHA.fullmatch(manifest_sha) is not None, 'The request names no synthetic bundle', 'synthetic-bundle-required')
    directory = pathlib.Path(directory)
    require(directory.parent.is_dir() and not directory.parent.is_symlink() and not directory.parent.stat().st_mode & 0o077,
            'The attempt scratch is not private', 'scratch-refused')
    os.mkdir(directory, 0o700)
    root = open_root(research['root'])
    try:
        bundle_fd = _open_subdir(root, research['bundle'])
    finally:
        os.close(root)
    try:
        raw, sha = _read_file(bundle_fd, BUNDLE_MANIFEST, policy.SYNTHETIC_MANIFEST_LIMIT, check)
        require(sha == manifest_sha, 'The bundle manifest is not the one the request names', 'synthetic-bundle-unbound')
        try:
            manifest = json.loads(raw, parse_constant=lambda _: refuse('Non-finite bundle manifest', 'synthetic-bundle-invalid'))
        except ValueError:
            refuse('The synthetic bundle manifest is not JSON', 'synthetic-bundle-invalid')
        _write_private(directory / sha, raw)
        files, total = {sha: (BUNDLE_MANIFEST, policy.ROLE_SYNTHETIC_MANIFEST, len(raw))}, len(raw)
        for path, want, size, role in _staged_rows(manifest):
            if want in files:
                require(files[want][1] == role and files[want][2] == size, 'One staged file would carry two roles', 'synthetic-bundle-invalid')
                continue
            data, got = _read_file(bundle_fd, path, FILE_LIMIT, check)
            require(got == want and len(data) == size, 'A bundle file differs from the SHA-256 or size its manifest lists: %s' % path, 'synthetic-bundle-unbound')
            total += len(data)
            require(total <= STAGING_LIMIT, 'The bundle exceeds the staging bound', 'synthetic-bundle-invalid')
            _write_private(directory / got, data)
            files[got] = (path, role, len(data))
    finally:
        os.close(bundle_fd)
    return Staging(research, manifest_sha, directory, files)
