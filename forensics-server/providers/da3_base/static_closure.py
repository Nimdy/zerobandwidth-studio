"""Static import closure of the DA3-BASE network, read from source with `ast` (nothing is imported or executed).

    python3 -I -B static_closure.py <DA3 src dir> [--out closure.json]

Starts from the modules the provider imports (`model/da3.py` and the classes `config.json` names) and follows every
`depth_anything_3.*` import transitively: module level, class bodies, function bodies and try blocks alike (a
function-level import is part of the closure if the function runs; it is listed with its context). Parent packages are
included because Python executes them first. For each module it records the file's SHA-256 and the licence header
found in its first lines; for each import outside the package, the top-level distribution name.

Dynamic imports by string (`cfg.create_object` -> `importlib.import_module`) are invisible to a static trace; the
provider never calls `create_object` and the dynamic trace (`cli.py construct`) records what actually loads.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import pathlib
import re
import sys

PACKAGE = 'depth_anything_3'
# The provider's entry points: the network class and the four classes config.json's `__object__` entries name.
START = (
    'depth_anything_3.model.da3',
    'depth_anything_3.model.dinov2.dinov2',
    'depth_anything_3.model.dualdpt',
    'depth_anything_3.model.cam_enc',
    'depth_anything_3.model.cam_dec',
)
LICENCE_PATTERNS = (
    ('Apache-2.0', re.compile(r'Apache License,?\s+Version 2\.0', re.I)),
    ('GPL', re.compile(r'GNU (Lesser |Affero )?General Public License', re.I)),
    ('MIT', re.compile(r'\bMIT License\b', re.I)),
    ('BSD', re.compile(r'\bBSD\b', re.I)),
    ('CC-BY-NC', re.compile(r'NonCommercial|CC[- ]BY[- ]NC', re.I)),
)


def module_file(src: pathlib.Path, name: str):
    """(path, kind) for a module under src: 'module', 'package' (__init__.py) or 'namespace' (directory only)."""
    base = src.joinpath(*name.split('.'))
    if base.with_suffix('.py').is_file():
        return base.with_suffix('.py'), 'module'
    if (base / '__init__.py').is_file():
        return base / '__init__.py', 'package'
    if base.is_dir():
        return base, 'namespace'
    return None, None


def licence_header(path: pathlib.Path, lines: int = 20) -> dict:
    head = '\n'.join(path.read_text(errors='replace').splitlines()[:lines])
    found = [label for label, pattern in LICENCE_PATTERNS if pattern.search(head)]
    holders = sorted(set(m.strip() for m in re.findall(r'Copyright \(c\)\s*([^\n]+)', head, re.I)))
    return {'licences': found, 'copyright': holders}


def _resolve_relative(current: str, is_package: bool, level: int, module: str | None) -> str:
    parts = current.split('.')
    if not is_package:
        parts = parts[:-1]
    if level > 1:
        parts = parts[: len(parts) - (level - 1)]
    return '.'.join(parts + ([module] if module else []))


def imports_of(path: pathlib.Path, name: str, is_package: bool):
    """[(imported module, names, context)] for every import statement anywhere in the file."""
    tree = ast.parse(path.read_text(), filename=str(path))
    out = []

    def visit(node, context):
        for child in ast.iter_child_nodes(node):
            ctx = context
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                ctx = 'function'
            elif isinstance(child, ast.Try) and context == 'module':
                ctx = 'module-try'
            if isinstance(child, ast.Import):
                for alias in child.names:
                    out.append((alias.name, [], ctx, child.lineno))
            elif isinstance(child, ast.ImportFrom):
                target = _resolve_relative(name, is_package, child.level, child.module) if child.level else child.module
                out.append((target, [a.name for a in child.names], ctx, child.lineno))
            visit(child, ctx)

    visit(tree, 'module')
    return out


def trace(src: pathlib.Path, start=START) -> dict:
    src = pathlib.Path(src)
    queue = []
    for name in start:
        parts = name.split('.')
        queue.extend('.'.join(parts[:i]) for i in range(1, len(parts) + 1))
    seen, modules, external = set(), {}, {}
    while queue:
        name = queue.pop(0)
        if name in seen:
            continue
        seen.add(name)
        path, kind = module_file(src, name)
        if path is None:
            modules[name] = {'kind': 'missing'}
            continue
        entry = {'kind': kind, 'file': str(path.relative_to(src)), 'imports': []}
        if kind != 'namespace':
            raw = path.read_bytes()
            entry['sha256'] = hashlib.sha256(raw).hexdigest()
            entry['header'] = licence_header(path)
            for target, names, ctx, line in imports_of(path, name, kind == 'package'):
                entry['imports'].append({'module': target, 'names': names, 'context': ctx, 'line': line})
                if target == PACKAGE or target.startswith(PACKAGE + '.'):
                    parts = target.split('.')
                    queue.extend('.'.join(parts[:i]) for i in range(1, len(parts) + 1))
                    for n in names:  # `from pkg import submodule`
                        sub = target + '.' + n
                        if module_file(src, sub)[0] is not None:
                            queue.append(sub)
                else:
                    top = target.split('.')[0]
                    if top in sys.stdlib_module_names or top == '__future__':
                        continue
                    external.setdefault(top, []).append({'from': name, 'line': line, 'context': ctx, 'import': target})
        modules[name] = entry
    return {'schema': 'da3-static-closure/v1', 'start': list(start), 'modules': dict(sorted(modules.items())),
            'externalTopLevel': dict(sorted(external.items())),
            'stdlibExcluded': 'imports of the Python standard library are not listed (PSF licence)',
            'note': 'every import statement is followed, including function-level and try-block imports; context says which'}


def main(argv=None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument('src', help='the DA3 source directory that contains depth_anything_3/')
    p.add_argument('--out')
    args = p.parse_args(argv)
    result = trace(pathlib.Path(args.src))
    text = json.dumps(result, indent=1) + '\n'
    if args.out:
        pathlib.Path(args.out).write_text(text)
    else:
        sys.stdout.write(text)
    return 0


if __name__ == '__main__':
    sys.exit(main())
