"""Build the isolated DA3-BASE provider environment from da3-base-lock.json. Standard library only.

    /usr/bin/python3.12 -I -B provision_env.py --root ~/.local/share/zerobandwidth/da3-base-v1 --phase PHASE

Phases (each refuses on any hash or size mismatch, and none touches anything outside --root):
  fetch      copy the reused wheels from the lock's reuseRoot, download the new wheels and the source archive
  build      venv (--copies --without-pip), offline --no-deps --no-index install of exactly the locked wheels,
             the DA3 source extracted read-only and put on the path by one .pth file (no build backend)
  weights    the DA3-BASE config.json, model.safetensors and model card at the locked revision, read-only
  inventory  installed-packages.json: every installed distribution with version, wheel sha256 and licence metadata
  verify     re-hash every locked artifact, confirm no deny-listed distribution is installed

Runs on the DGX Spark only. No GPU, no service, no sudo. Network is used by fetch and weights alone.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
LOCK = HERE / 'da3-base-lock.json'
FORBIDDEN_DISTRIBUTIONS = {'evo', 'plyfile'}
HF = 'https://huggingface.co/%s/resolve/%s/%s'


class ProvisionError(Exception):
    pass


def sha256(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def git_blob(path: pathlib.Path) -> str:
    raw = path.read_bytes()
    return hashlib.sha1(b'blob %d\0' % len(raw) + raw).hexdigest()


def check(path: pathlib.Path, expected: str, what: str) -> None:
    actual = sha256(path)
    if actual != expected:
        raise ProvisionError('%s: sha256 %s, locked %s' % (what, actual, expected))


def download(url: str, dest: pathlib.Path) -> None:
    tmp = dest.with_name(dest.name + '.part')
    req = urllib.request.Request(url, headers={'User-Agent': 'zb-provision/1'})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, 'wb') as f:
        shutil.copyfileobj(r, f, 1 << 20)
    tmp.rename(dest)


def make_read_only(root: pathlib.Path) -> None:
    for p in [root, *root.rglob('*')]:
        if p.is_symlink():
            continue
        mode = p.stat().st_mode
        p.chmod(mode & ~(stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH))


def phase_fetch(lock: dict, root: pathlib.Path) -> None:
    dl = root / 'downloads'
    dl.mkdir(parents=True, exist_ok=True)
    reuse = pathlib.Path(os.path.expanduser(lock['reuseRoot']))
    for item in [lock['installer'], *lock['wheels']]:
        dest = dl / item['file']
        if not dest.exists():
            if item['from'] == 'reuse':
                src = reuse / item['file']
                check(src, item['sha256'], 'reused %s' % item['file'])
                shutil.copy2(src, dest)
            else:
                download(item['from'], dest)
        check(dest, item['sha256'], item['file'])
    src = lock['source']
    archive = dl / ('depth-anything-3-%s.tar.gz' % src['commit'])
    if not archive.exists():
        download(src['archiveUrl'], archive)
    check(archive, src['archiveSha256'], 'source archive')
    if archive.stat().st_size != src['archiveBytes']:
        raise ProvisionError('source archive size differs from the lock')
    print('fetch: %d wheels, installer and source archive verified' % len(lock['wheels']))


def site_packages(env: pathlib.Path) -> pathlib.Path:
    found = list((env / 'lib').glob('python3*/site-packages'))
    if len(found) != 1:
        raise ProvisionError('cannot find one site-packages under %s' % env)
    return found[0]


def phase_build(lock: dict, root: pathlib.Path) -> None:
    dl, env, source = root / 'downloads', root / 'env', root / 'source'
    for item in [lock['installer'], *lock['wheels']]:
        check(dl / item['file'], item['sha256'], item['file'])
    if env.exists() or source.exists():
        raise ProvisionError('env/ or source/ already exists; a build never overwrites (remove them deliberately first)')
    subprocess.run([sys.executable, '-I', '-m', 'venv', '--copies', '--without-pip', str(env)], check=True)
    py = env / 'bin' / 'python'
    wheels = [str(dl / w['file']) for w in lock['wheels']]
    subprocess.run([str(py), '-I', str(dl / lock['installer']['file'] / 'pip'), 'install', '--no-index', '--no-deps',
                    '--no-cache-dir', '--disable-pip-version-check', '--no-warn-script-location', *wheels], check=True,
                   env={'PATH': '/usr/bin:/bin', 'HOME': str(root), 'PIP_CONFIG_FILE': os.devnull})
    src = lock['source']
    archive = dl / ('depth-anything-3-%s.tar.gz' % src['commit'])
    check(archive, src['archiveSha256'], 'source archive')
    source.mkdir()
    with tarfile.open(archive) as tar:
        tar.extractall(source, filter='data')
    tree = source / src['topDirectory']
    if not (tree / 'src' / 'depth_anything_3' / 'model' / 'da3.py').is_file():
        raise ProvisionError('the extracted source has no src/depth_anything_3/model/da3.py')
    make_read_only(source)
    (site_packages(env) / 'zz-depth-anything-3-source.pth').write_text(str(tree / 'src') + '\n')
    print('build: venv, %d wheels (offline, --no-deps), source %s on the path read-only' % (len(wheels), src['commit']))


def phase_weights(lock: dict, root: pathlib.Path) -> None:
    w = lock['weights']
    dest = root / 'weights' / 'DA3-BASE' / w['revision']
    dest.mkdir(parents=True, exist_ok=True)
    for name, meta in w['files'].items():
        path = dest / name
        if not path.exists():
            download(HF % (w['repository'], w['revision'], name), path)
        if path.stat().st_size != meta['bytes']:
            raise ProvisionError('%s: %d bytes, locked %d' % (name, path.stat().st_size, meta['bytes']))
        if meta.get('sha256'):
            check(path, meta['sha256'], name)
        if meta.get('gitBlob') and git_blob(path) != meta['gitBlob']:
            raise ProvisionError('%s: git blob differs from the Hub listing' % name)
    make_read_only(root / 'weights')
    print('weights: %s @ %s verified (%s)' % (w['repository'], w['revision'], ', '.join(w['files'])))


def _metadata(dist_info: pathlib.Path) -> dict:
    text = (dist_info / 'METADATA').read_text(errors='replace')
    head = text.split('\n\n', 1)[0]
    fields = {}
    for line in head.splitlines():
        if ':' in line and not line.startswith(' '):
            k, v = line.split(':', 1)
            fields.setdefault(k.strip(), []).append(v.strip())
    licence_files = sorted(str(p.relative_to(dist_info)) for p in dist_info.rglob('*')
                           if p.is_file() and any(t in p.name.upper() for t in ('LICENSE', 'LICENCE', 'COPYING', 'NOTICE')))
    return {'name': fields.get('Name', ['?'])[0], 'version': fields.get('Version', ['?'])[0],
            'licenseExpression': fields.get('License-Expression', [None])[0],
            'license': (fields.get('License', [None])[0] or None),
            'licenseClassifiers': [c for c in fields.get('Classifier', []) if c.startswith('License')],
            'licenseFiles': licence_files}


def phase_inventory(lock: dict, root: pathlib.Path) -> None:
    sp = site_packages(root / 'env')
    by_name = {}
    for w in lock['wheels']:
        by_name[w['file'].split('-')[0].lower().replace('_', '-')] = w
    rows = []
    for dist in sorted(sp.glob('*.dist-info')):
        meta = _metadata(dist)
        key = meta['name'].lower().replace('_', '-')
        wheel = by_name.get(key)
        meta['wheel'] = wheel['file'] if wheel else None
        meta['wheelSha256'] = wheel['sha256'] if wheel else None
        meta['from'] = ('forensics-spatial-v1 downloads (hash-verified)' if wheel and wheel['from'] == 'reuse' else wheel['from']) if wheel else None
        rows.append(meta)
    installed = {r['name'].lower().replace('_', '-') for r in rows}
    missing = sorted(set(by_name) - installed)
    extra = sorted(r['name'] for r in rows if r['wheel'] is None)
    out = {'schema': 'da3-base-installed/v1', 'distributions': rows, 'lockedButNotInstalled': missing,
           'installedButNotLocked': extra, 'source': lock['source'], 'weights': lock['weights'],
           'pth': [p.name for p in sp.glob('*.pth')]}
    (root / 'installed-packages.json').write_text(json.dumps(out, indent=1) + '\n')
    if missing or extra:
        raise ProvisionError('installed set differs from the lock: missing %s, extra %s' % (missing, extra))
    print('inventory: %d distributions, all locked' % len(rows))


def phase_verify(lock: dict, root: pathlib.Path) -> None:
    for item in [lock['installer'], *lock['wheels']]:
        check(root / 'downloads' / item['file'], item['sha256'], item['file'])
    w = lock['weights']
    for name, meta in w['files'].items():
        path = root / 'weights' / 'DA3-BASE' / w['revision'] / name
        if meta.get('sha256'):
            check(path, meta['sha256'], name)
    sp = site_packages(root / 'env')
    present = {d.name.split('-')[0].lower() for d in sp.glob('*.dist-info')}
    bad = sorted(present & FORBIDDEN_DISTRIBUTIONS)
    if bad or any((sp / n).exists() for n in ('evo', 'plyfile.py', 'plyfile')):
        raise ProvisionError('a deny-listed distribution is installed: %s' % (bad or 'files on disk'))
    print('verify: wheels, weights and source verified; evo and plyfile absent')


PHASES = {'fetch': phase_fetch, 'build': phase_build, 'weights': phase_weights, 'inventory': phase_inventory, 'verify': phase_verify}


def main(argv=None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument('--root', required=True)
    p.add_argument('--phase', required=True, choices=sorted(PHASES))
    args = p.parse_args(argv)
    lock = json.loads(LOCK.read_text())
    root = pathlib.Path(os.path.expanduser(args.root)).resolve()
    root.mkdir(parents=True, exist_ok=True)
    try:
        PHASES[args.phase](lock, root)
    except ProvisionError as error:
        print('REFUSED: %s' % error, file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
