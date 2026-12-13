"""Explicit, read-only inventory of the DA3-BASE environment for the governed learned-geometry job (#18).

Never imported by an analyzer; run by hand on the DGX Spark with the system interpreter (standard library only):

    python3 -B forensics-server/provision_learned_geometry.py \
        --da3-root ~/.local/share/zerobandwidth/da3-base-v1 --output-root <a NEW private directory>

It installs nothing, downloads nothing, resolves nothing and never writes inside the DA3 root. It re-verifies the
environment provision_env.py built against the provider lock (providers/da3_base/da3-base-lock.json):

- every installed site-packages file against the RECORD inside its lock-pinned wheel (the wheel's own SHA-256 is the
  lock's), so an installed byte that differs from the pinned wheel refuses; an installed file no pinned wheel records
  refuses; evo and plyfile must be absent;
- the one source .pth file's exact content, and every file of the extracted DA3 source tree against the members of the
  lock-pinned source archive (and nothing extra);
- the DA3-BASE weights (model.safetensors, config.json) against the lock;

then writes, into --output-root (created private, never overwritten), `da3-environment.json`
(schema forensics-da3-environment/v1): the interpreter, exact read grants (runtime site-packages files, the source
tree, the weights, the system stdlib, every ELF dependency ldd resolves, the CUDA driver), directory grants, the
runtime library path, an empty private disabled-cache directory, the entropy dependency, the DA3 identity and the
weights records. The service selects it with FORENSICS_DA3_CAPSULE; learned_geometry_job.LearnedGeometryEnvironment
re-hashes every file at startup.
"""
import argparse
import base64
import csv
import hashlib
import io
import json
import os
import pathlib
import platform
import re
import stat
import subprocess
import sys
import tarfile
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from provision_spatial import directory, driver_library, is_runtime_file, record, runtime_cache_directory, save  # noqa: E402

LOCK_PATH = HERE / 'providers' / 'da3_base' / 'da3-base-lock.json'
PTH = 'zz-depth-anything-3-source.pth'
SITE = 'env/lib/python3.12/site-packages'
NEVER = ('evo', 'plyfile')
MAX_CAPSULE_BYTES = 8 * 1024 ** 2


def refuse(message):
    raise RuntimeError(message)


def wheel_records(downloads, lock):
    """{installed relative path: (sha256 hex, bytes)} from the RECORD of every lock-pinned wheel."""
    expected = {}
    for pin in lock['wheels']:
        path = downloads / pin['file']
        measured = record(path)
        if measured['sha256'] != pin['sha256']:
            refuse('Wheel differs from the provider lock: ' + pin['file'])
        with zipfile.ZipFile(path) as wheel:
            names = [n for n in wheel.namelist() if n.endswith('.dist-info/RECORD') and n.count('/') == 1]
            if len(names) != 1:
                refuse('Wheel has no single RECORD: ' + pin['file'])
            text = wheel.read(names[0]).decode('utf-8')
        for row in csv.reader(io.StringIO(text)):
            if not row:
                continue
            name, digest, size = row[0], row[1], row[2]
            if not digest:
                continue  # RECORD itself
            data = re.match(r'^[^/]+\.data/(purelib|platlib)/(.+)$', name)
            if data:
                name = data.group(2)
            elif re.match(r'^[^/]+\.data/', name):
                continue  # scripts, headers, data: never inside site-packages
            algorithm, _, b64 = digest.partition('=')
            if algorithm != 'sha256':
                refuse('Wheel RECORD uses %s, not sha256: %s' % (algorithm, pin['file']))
            raw = base64.urlsafe_b64decode(b64 + '=' * (-len(b64) % 4))
            if name in expected and expected[name] != (raw.hex(), int(size)):
                refuse('Two pinned wheels disagree about ' + name)
            expected[name] = (raw.hex(), int(size))
    return expected


def site_files(site, expected):
    """Every installed file, verified against the pinned wheels. Returns runtime rows, licence rows and directories."""
    rows, licences, dirs, seen = [], [], {str(site)}, set()
    for current, subdirs, files in os.walk(site, followlinks=False):
        subdirs[:] = sorted(d for d in subdirs if d != '__pycache__')
        for name in sorted(files):
            path = pathlib.Path(current) / name
            relative = path.relative_to(site).as_posix()
            if path.is_symlink() or not path.is_file():
                refuse('Installed environment holds a non-regular file: ' + relative)
            top = relative.split('/')[0]
            if top.split('-')[0].lower() in NEVER or top.lower() in NEVER:
                refuse('A never-installed package is present: ' + relative)
            if relative == PTH:
                continue  # checked separately, exact content
            dist_info = top.endswith('.dist-info')
            if relative not in expected:
                # pip's own installation records (INSTALLER, REQUESTED, direct_url.json, the rewritten RECORD) are not
                # runtime files and are not granted; anything else unrecorded refuses.
                if dist_info and name in ('INSTALLER', 'REQUESTED', 'direct_url.json', 'RECORD'):
                    continue
                refuse('Installed file is not recorded by any pinned wheel: ' + relative)
            measured = record(path)
            if (measured['sha256'], measured['byteLength']) != expected[relative]:
                refuse('Installed file differs from its pinned wheel: ' + relative)
            seen.add(relative)
            if dist_info and any(x in relative.lower() for x in ('license', 'copying', 'notice')):
                licences.append(measured)
            if not is_runtime_file(relative):
                continue
            rows.append(measured)
            parent = path.parent
            while parent.is_relative_to(site):
                dirs.add(str(parent))
                parent = parent.parent
    missing = sorted(n for n in set(expected) - seen if '__pycache__' not in n.split('/'))
    # Wheel files that land outside site-packages (bin scripts) were filtered above; everything else must be present.
    if missing:
        refuse('Pinned wheel files are missing from the environment: %s' % missing[:8])
    return rows, licences, dirs


def source_tree(root, lock):
    """The extracted DA3 source, every file identical to the lock-pinned archive's member, nothing extra."""
    source = lock['source']
    archive = root / 'downloads' / ('depth-anything-3-%s.tar.gz' % source['commit'])
    measured = record(archive)
    if (measured['sha256'], measured['byteLength']) != (source['archiveSha256'], source['archiveBytes']):
        refuse('DA3 source archive differs from the provider lock')
    top = root / 'source' / source['topDirectory']
    members = {}
    with tarfile.open(archive, 'r:gz') as tar:
        for member in tar:
            if not member.name.startswith(source['topDirectory'] + '/'):
                continue
            if member.isfile():
                members[member.name[len(source['topDirectory']) + 1:]] = hashlib.sha256(tar.extractfile(member).read()).hexdigest()
    rows, dirs, seen = [], set(), set()
    for current, subdirs, files in os.walk(top, followlinks=False):
        subdirs[:] = sorted(subdirs)
        dirs.add(str(pathlib.Path(current)))
        for name in sorted(files):
            path = pathlib.Path(current) / name
            relative = path.relative_to(top).as_posix()
            if path.is_symlink() or not path.is_file():
                refuse('DA3 source tree holds a non-regular file: ' + relative)
            row = record(path)
            if members.get(relative) != row['sha256']:
                refuse('DA3 source file differs from the pinned archive: ' + relative)
            seen.add(relative)
            if relative.startswith('src/'):
                rows.append(row)
    if seen != set(members):
        refuse('DA3 source tree differs from the pinned archive membership')
    src = top / 'src'
    return rows, sorted(d for d in dirs if pathlib.Path(d) == src or pathlib.Path(d).is_relative_to(src)), str(src)


def build(root, output_root):
    from learned_geometry_job import ENVIRONMENT_KEYS, ENVIRONMENT_SCHEMA
    from learned_geometry_policy import provider_identity
    from spatial_gpu_runtime import entropy_dependency
    lock = json.loads(LOCK_PATH.read_text())
    if lock.get('schema') != 'da3-base-env-lock/v1':
        refuse('Unknown provider lock')
    identity = provider_identity(lock)
    env = root / 'env'
    site = root / SITE
    for part in [*reversed(site.parents), site]:
        if part.is_symlink():
            refuse('DA3 environment path contains a symlink: ' + str(part))
    rows, licences, dirs = site_files(site, wheel_records(root / 'downloads', lock))
    source_rows, source_dirs, src = source_tree(root, lock)
    pth = site / PTH
    if pth.read_bytes() != (src + '\n').encode():
        refuse('The DA3 source .pth names another path')
    rows += [record(pth), record(env / 'pyvenv.cfg'), *source_rows]
    dirs |= set(source_dirs)
    weights_dir = root / 'weights' / 'DA3-BASE' / identity['weightsRevision']
    weights = {'model': record(weights_dir / 'model.safetensors'), 'config': record(weights_dir / 'config.json')}
    if (weights['model']['sha256'], weights['model']['byteLength']) != (identity['modelSha256'], identity['modelBytes']) \
            or (weights['config']['sha256'], weights['config']['byteLength']) != (identity['configSha256'], identity['configBytes']):
        refuse('DA3-BASE weights differ from the provider lock')
    rows += list(weights.values())
    dirs.add(str(weights_dir))
    # Interpreter configuration and the system stdlib, exactly as the spatial capsule grants them.
    stdlib = pathlib.Path('/usr/lib/python3.12')
    for path in stdlib.rglob('*'):
        if '__pycache__' in path.parts or 'dist-packages' in path.parts:
            continue
        if path.is_file() and is_runtime_file('stdlib/' + path.relative_to(stdlib).as_posix()):
            rows.append(record(path))
            dirs.add(str(path.parent))
    dirs.add(str(stdlib))
    library_dirs = [str(site / 'torch/lib')] + sorted(str(p) for p in (site / 'nvidia').glob('*/lib'))
    executable = record(env / 'bin/python')
    driver = driver_library()
    driver_files = {driver['path']: driver}
    dependencies = {}
    for item in [executable, driver, *rows]:
        path = pathlib.Path(item['path'])
        if '.so' not in path.name and path != pathlib.Path(executable['path']):
            continue
        with open(path, 'rb') as stream:
            if stream.read(4) != b'\x7fELF':
                continue
        result = subprocess.run(['/usr/bin/ldd', str(path)], capture_output=True, text=True, timeout=30,
                                env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'LD_LIBRARY_PATH': ':'.join(library_dirs)})
        if result.returncode or 'not found' in result.stdout:
            refuse('Unresolved runtime ELF dependency: ' + str(path) + ': ' + result.stdout[:1000])
        for dependency in re.findall(r'(/[^\s()]+)', result.stdout):
            measured = record(dependency)
            dependencies[measured['path']] = measured
            if item == driver:
                driver_files[measured['path']] = measured
    dependencies['/etc/ld.so.cache'] = record('/etc/ld.so.cache')
    rows = sorted({row['path']: row for row in [*rows, driver, *dependencies.values()]}.values(), key=lambda row: row['path'])
    cache = runtime_cache_directory(output_root)
    dirs.add(cache['path'])
    material = {
        'schema': ENVIRONMENT_SCHEMA, 'executable': executable, 'readFiles': rows, 'readDirs': sorted(dirs),
        'runtimeLibraryPath': library_dirs, 'runtimeCacheDirectory': cache, 'runtimeEntropy': entropy_dependency(),
        'torchVersion': '2.11.0+cu130', 'cudaVersion': '13.0', 'da3Identity': identity, 'weights': weights,
        'environmentWitness': {'schema': 'forensics-da3-environment-witness/v1', 'lock': record(LOCK_PATH),
                               'installedPackages': record(root / 'installed-packages.json'),
                               'verification': ['every site-packages file equals the RECORD of its lock-pinned wheel',
                                                'the DA3 source tree equals the lock-pinned archive, nothing extra',
                                                'the weights equal the lock', 'evo and plyfile are absent'],
                               'licences': sorted(licences, key=lambda r: r['path'])},
        'driverFiles': sorted(driver_files.values(), key=lambda row: row['path']),
        'limitations': ['A read-only inventory of an environment built elsewhere (provision_env.py); it installs nothing.',
                        'Device and driver access come only from the governed candidate sandbox of each attempt.',
                        'No runtime JIT, compiler, writable extension cache, or download is authorized.',
                        'Read grants are not import permission: the DA3 import guard audits every loaded module.'],
    }
    if set(material) != ENVIRONMENT_KEYS:
        refuse('Capsule keys differ from the environment contract')
    if len(json.dumps(material, sort_keys=True, separators=(',', ':')).encode()) > MAX_CAPSULE_BYTES:
        refuse('DA3 capsule exceeds the inventory JSON bound')
    return material


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--da3-root', required=True)
    parser.add_argument('--output-root', required=True, help='a NEW private directory; nothing in it is overwritten')
    args = parser.parse_args()
    if platform.machine() != 'aarch64' or sys.version_info[:2] != (3, 12):
        refuse('The DA3-BASE environment targets Linux ARM64 / Python 3.12 only')
    root = pathlib.Path(args.da3_root).expanduser().absolute()
    output_root = pathlib.Path(args.output_root).expanduser().absolute()
    if output_root == root or output_root.is_relative_to(root):
        refuse('The capsule is never written inside the DA3 root')
    output_root = directory(output_root)
    output = output_root / 'da3-environment.json'
    if output.exists() or output.is_symlink():
        refuse('Refusing to overwrite an existing capsule descriptor')
    material = build(root, output_root)
    save(output, material)
    print(json.dumps({'manifest': record(output), 'readFiles': len(material['readFiles']), 'readDirs': len(material['readDirs']),
                      'da3Identity': material['da3Identity'], 'weights': material['weights']}, indent=1))


if __name__ == '__main__':
    main()
