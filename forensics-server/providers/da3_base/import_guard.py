"""Import guard for the DA3-BASE provider (issue #18).

What it is for: keeping restricted code out of execution, and making the licence position of a run visible. The
upstream package's documented entry point (`depth_anything_3.api`) imports GPL-3.0 code (`evo` through
`utils/pose_align.py`, `plyfile` through `utils/export` and `utils/gsply_helpers.py`). This provider never uses that
entry point. The guard makes the boundary enforceable and recorded:

- a meta-path finder, installed before any DA3 import, refuses the deny-list outright and refuses any
  `depth_anything_3.*` module outside the reviewed closure. The refusal is NOT an ImportError, so an upstream
  `try: import x / except ImportError` fallback cannot swallow it;
- at the end of a run, `audit()` lists every loaded module (and every loaded native library). A module outside the
  reviewed allow-list, a module whose file lies on a denied path (whatever name it was loaded under), or any refused
  attempt makes the run refuse.

It is not a way around a licence. Nothing here hides, renames or rewrites restricted code; restricted packages are not
installed in the provider environment at all, and the receipt carries the loaded-module list with the source commit
and the weight hash so anyone can check the position for themselves.

Standard library only.
"""
from __future__ import annotations

import importlib.abc
import json
import pathlib
import sys

DENY = (
    'evo',
    'plyfile',
    'depth_anything_3.api',
    'depth_anything_3.utils.export',
    'depth_anything_3.utils.pose_align',
    'depth_anything_3.utils.gsply_helpers',
)
DA3_ROOT = 'depth_anything_3'
ALLOWLIST_SCHEMA = 'da3-import-allowlist/v1'
AUDIT_SCHEMA = 'da3-import-audit/v1'
PURPOSE = ('Keeps restricted (GPL) code out of execution and records what ran. It is not a way around a licence: '
           'restricted packages are not installed, and the loaded-module list is published with every receipt.')


class RestrictedImport(Exception):
    """A deny-listed or unreviewed import. Deliberately not an ImportError: an ImportError fallback cannot hide it."""


class GuardRefusal(Exception):
    """The guard cannot vouch for this process (installed too late, or a bad allow-list)."""


def denied(name: str) -> bool:
    return any(name == d or name.startswith(d + '.') for d in DENY)


def load_allowlist(path) -> dict:
    value = json.loads(pathlib.Path(path).read_text())
    if value.get('schema') != ALLOWLIST_SCHEMA:
        raise GuardRefusal('not a %s document: %s' % (ALLOWLIST_SCHEMA, path))
    for key in ('da3Modules', 'thirdParty', 'provider'):
        if not isinstance(value.get(key), dict):
            raise GuardRefusal('the allow-list has no %s object' % key)
    names = [n for key in ('da3Modules', 'thirdParty', 'provider', 'system', 'synthetic') for n in value.get(key, {})]
    bad = sorted(n for n in names if denied(n))
    if bad:
        raise GuardRefusal('the allow-list names deny-listed modules: %s' % bad)
    return value


class ImportGuard(importlib.abc.MetaPathFinder):
    def __init__(self, allowlist: dict):
        self.allowlist = allowlist
        self.da3_allowed = frozenset(allowlist['da3Modules'])
        self.refused = []      # (name, reason), every refusal, whether or not the caller caught it
        self.requested = set()  # every name the import system asked about after installation

    def find_spec(self, fullname, path=None, target=None):
        self.requested.add(fullname)
        if denied(fullname):
            self.refused.append((fullname, 'deny-listed'))
            raise RestrictedImport('%s is deny-listed for the DA3-BASE provider (restricted licence); it is never loaded' % fullname)
        if (fullname == DA3_ROOT or fullname.startswith(DA3_ROOT + '.')) and fullname not in self.da3_allowed:
            self.refused.append((fullname, 'outside the reviewed DA3 closure'))
            raise RestrictedImport('%s is outside the reviewed DA3 closure; it is never loaded' % fullname)
        return None  # not ours to load: the normal finders continue


def install(allowlist: dict) -> ImportGuard:
    """Put the guard first on sys.meta_path. Refuses if DA3 or a deny-listed module is already loaded."""
    early = sorted(n for n in sys.modules if denied(n) or n == DA3_ROOT or n.startswith(DA3_ROOT + '.'))
    if early:
        raise GuardRefusal('the guard was installed after these modules were loaded: %s' % early[:8])
    if any(isinstance(f, ImportGuard) for f in sys.meta_path):
        raise GuardRefusal('an import guard is already installed')
    guard = ImportGuard(allowlist)
    sys.meta_path.insert(0, guard)
    return guard


def uninstall(guard: ImportGuard) -> None:
    if guard in sys.meta_path:
        sys.meta_path.remove(guard)


def _search_roots():
    roots = []
    for entry in sys.path:
        try:
            p = pathlib.Path(entry or '.').resolve()
        except OSError:
            continue
        if p.is_dir() and p not in roots:
            roots.append(p)
    return roots


def module_names_for_file(file: str, roots=None):
    """Every dotted name a source file could be imported as, one per sys.path root that contains it. A file is
    judged by all of them, so loading a denied file under another name or from a deeper root does not hide it."""
    try:
        f = pathlib.Path(file).resolve()
    except OSError:
        return []
    names = []
    for root in roots if roots is not None else _search_roots():
        try:
            rel = f.relative_to(root)
        except ValueError:
            continue
        parts = list(rel.parts)
        if not parts:
            continue
        last = parts[-1].split('.')[0]
        parts = parts[:-1] + ([] if last == '__init__' else [last])
        if parts:
            names.append('.'.join(parts))
    return names


def _file_violation(file: str, roots, da3_allowed) -> str | None:
    for as_named in module_names_for_file(file, roots):
        if denied(as_named):
            return 'loaded from the deny-listed source %s' % as_named
        if (as_named == DA3_ROOT or as_named.startswith(DA3_ROOT + '.')) and as_named not in da3_allowed:
            return 'loaded from DA3 source outside the reviewed closure (%s)' % as_named
    return None


def native_libraries():
    """Shared objects mapped into this process (Linux /proc/self/maps); recorded, not gated."""
    try:
        text = pathlib.Path('/proc/self/maps').read_text()
    except OSError:
        return None
    libs = set()
    for line in text.splitlines():
        parts = line.split(None, 5)
        if len(parts) == 6 and '.so' in parts[5]:
            libs.add(parts[5].strip())
    return sorted(libs)


def classify(name: str, allowlist: dict) -> str | None:
    """'stdlib', 'da3', 'provider', 'system', 'synthetic', 'third-party:<dist>', or None (outside the allow-list)."""
    top = name.split('.')[0]
    if name == DA3_ROOT or name.startswith(DA3_ROOT + '.'):
        return 'da3' if name in allowlist['da3Modules'] else None
    if name in allowlist['provider'] or top in allowlist['provider']:
        return 'provider'
    if name in allowlist.get('system', {}):
        return 'system'
    if name in allowlist.get('synthetic', {}):
        return 'synthetic'
    if top in sys.stdlib_module_names or name in sys.builtin_module_names:
        return 'stdlib'
    entry = allowlist['thirdParty'].get(top)
    if entry is not None:
        return 'third-party:%s' % entry.get('distribution', top)
    return None


def _host_classifier(host):
    """`host` names the governed job's own code (forensics-server/learned_geometry_gpu_child.py): a list of exact
    verified source files and of directories whose direct children are the per-attempt candidate copy. A module is
    'host' only by the FILE it was loaded from, and only when nothing else classifies it: a DA3 module, a deny-listed
    name or a denied file stays a violation wherever it lives."""
    if host is None:
        return lambda name, file: False
    if not isinstance(host, dict) or set(host) != {'roots', 'files'}:
        raise GuardRefusal('the host scope must name exactly its roots and files')
    roots = {pathlib.Path(r).resolve() for r in host['roots']}
    files = {pathlib.Path(f).resolve() for f in host['files']}

    def is_host(name, file):
        if not file or denied(name) or name == DA3_ROOT or name.startswith(DA3_ROOT + '.'):
            return False
        try:
            path = pathlib.Path(file).resolve()
        except OSError:
            return False
        return path.suffix == '.py' and (path in files or path.parent in roots)
    return is_host


def audit(guard: ImportGuard, host=None) -> dict:
    """Record every loaded module; refuse on anything outside the allow-list, on a denied file, or on any refusal.
    `host` (optional) lets the governed job's own verified code be recorded as 'host' instead of refused."""
    allowlist = guard.allowlist
    is_host = _host_classifier(host)
    roots = _search_roots()
    violations = []
    loaded = []
    for name, module in sorted(list(sys.modules.items()), key=lambda kv: kv[0]):
        if module is None:
            continue
        file = getattr(module, '__file__', None)
        category = 'main' if name == '__main__' else classify(name, allowlist)
        if category is None and is_host(name, file):
            category = 'host'
        if denied(name):
            violations.append({'module': name, 'reason': 'deny-listed module is loaded'})
        elif category is None:
            violations.append({'module': name, 'reason': 'outside the reviewed allow-list'})
        if file:
            reason = _file_violation(file, roots, guard.da3_allowed)
            if reason:
                violations.append({'module': name, 'file': file, 'reason': reason})
        loaded.append({'module': name, 'category': category or 'NOT ALLOWED', 'file': file})
    for name, reason in guard.refused:
        violations.append({'module': name, 'reason': 'an import was attempted and refused (%s)' % reason})
    loaded_names = {e['module'] for e in loaded}
    return {
        'schema': AUDIT_SCHEMA,
        'purpose': PURPOSE,
        'verdict': 'refused' if violations else 'allowed',
        'violations': violations,
        'denyList': list(DENY),
        'allowListReviewed': allowlist.get('reviewed'),
        'loadedModules': loaded,
        'loadedThirdPartyDistributions': sorted({e['category'].split(':', 1)[1] for e in loaded if e['category'].startswith('third-party:')}),
        'loadedDa3Modules': sorted(e['module'] for e in loaded if e['category'] == 'da3'),
        'requestedNotLoaded': sorted(n for n in guard.requested if n not in loaded_names and not denied(n)),
        'nativeLibraries': native_libraries(),
        'python': sys.version.split()[0],
        **({'hostScope': {'roots': sorted(host['roots']), 'files': sorted(host['files'])},
            'loadedHostModules': sorted(e['module'] for e in loaded if e['category'] == 'host')} if host is not None else {}),
    }
