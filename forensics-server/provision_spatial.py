"""Explicit offline AOT gsplat provisioning. Never imported by an analyzer.

Fetch, qualify and build are separate operations. No package resolver runs here;
every downloaded byte is pinned. The isolated compiler is CPU-only. This emits
an environment inventory, not a qualified GPU analyzer or device permission.
"""
import argparse
import hashlib
import importlib.metadata
import json
import os
import pathlib
import platform
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import time
import urllib.parse
import urllib.request
import uuid

HERE = pathlib.Path(__file__).resolve().parent
LOCK = HERE / 'spatial-tool-lock.json'
LIMITS = {'memoryBytes': 16 * 1024**3, 'maxTasks': 32, 'cpus': 2, 'wallSeconds': 1800,
          'fileBytes': 4 * 1024**3, 'treeBytes': 16 * 1024**3, 'treeFiles': 50000}


def record(path):
    path = pathlib.Path(path).resolve(strict=True)
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise RuntimeError('Non-regular provisioning input')
        digest = hashlib.sha256()
        while block := os.read(fd, 1024**2):
            digest.update(block)
        after = os.fstat(fd)
        if (info.st_size, info.st_mtime_ns, info.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
            raise RuntimeError('Provisioning input changed while hashing')
        return {'path': str(path), 'sha256': digest.hexdigest(), 'byteLength': info.st_size}
    finally:
        os.close(fd)


def save(path, value):
    path = pathlib.Path(path)
    temporary = path.with_name(path.name + '.receiving')
    with open(temporary, 'x') as stream:
        json.dump(value, stream, sort_keys=True, separators=(',', ':'), allow_nan=False)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.chmod(0o600)
    os.replace(temporary, path)


def directory(path):
    path = pathlib.Path(path).absolute()
    for part in [*reversed(path.parents), path]:
        if part.is_symlink():
            raise RuntimeError('Provisioning path contains a symlink')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_uid != os.getuid() or stat.S_IMODE(path.stat().st_mode) & 0o077:
        raise RuntimeError('Private owner-only provisioning directory required')
    return path


def fetch(pin, destination):
    if destination.exists() or destination.is_symlink():
        measured = None if destination.is_symlink() else record(destination)
        if measured is None or measured['sha256'] != pin['sha256'] or measured['byteLength'] != pin['byteLength']:
            raise RuntimeError('Existing archive differs from frozen pin')
        return
    if urllib.parse.urlsplit(pin['url']).scheme != 'https':
        raise RuntimeError('Only pinned HTTPS archives are permitted')
    received = destination.with_name(destination.name + '.receiving')
    total = 0
    digest = hashlib.sha256()
    request = urllib.request.Request(pin['url'], headers={'User-Agent': 'ZeroBandwidth-Spatial-Provision/1'})
    with urllib.request.urlopen(request, timeout=60) as response, open(received, 'xb') as output:
        while block := response.read(1024**2):
            total += len(block)
            if total > pin['byteLength']:
                raise RuntimeError('Pinned download exceeds exact length')
            digest.update(block)
            output.write(block)
        output.flush()
        os.fsync(output.fileno())
    if total != pin['byteLength'] or digest.hexdigest() != pin['sha256']:
        raise RuntimeError('Downloaded artifact differs from frozen bytes')
    os.replace(received, destination)


def unpack(archive, target):
    directory(target)
    total = 0
    with tarfile.open(archive) as source:
        for member in source:
            parts = pathlib.PurePosixPath(member.name).parts
            if not parts or member.name.startswith('/') or '..' in parts:
                raise RuntimeError('Unsafe source archive path')
            parts = parts[1:]
            if not parts or member.isdir():
                continue
            total += member.size
            if not member.isfile() or member.size > 64 * 1024**2 or total > 512 * 1024**2:
                raise RuntimeError('Unsafe or oversized source archive entry')
            destination = target.joinpath(*parts)
            destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with open(destination, 'xb') as output, source.extractfile(member) as input_file:
                shutil.copyfileobj(input_file, output)
            destination.chmod(0o600 | (member.mode & 0o111))


def installed_files(root):
    root = pathlib.Path(root).resolve(strict=True)
    rows = []
    for current, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d != '__pycache__')
        for name in [*dirs, *sorted(files)]:
            path = pathlib.Path(current) / name
            if path.is_symlink():
                resolved = path.resolve(strict=True)
                if not resolved.is_relative_to(root):
                    raise RuntimeError('Installed environment symlink leaves prefix')
                row = {'name': path.relative_to(root).as_posix(), 'symlink': os.readlink(path),
                       'resolved': resolved.relative_to(root).as_posix()}
                if resolved.is_file():
                    row.update(record(resolved))
                rows.append(row)
            elif path.is_file():
                rows.append({'name': path.relative_to(root).as_posix(), 'mode': stat.S_IMODE(path.stat().st_mode), **record(path)})
            elif not path.is_dir():
                raise RuntimeError('Unexpected installed filesystem object')
    return sorted(rows, key=lambda x: x['name'])


def verify_installed(root, witness, lock_sha):
    if witness.is_symlink() or not witness.is_file():
        raise RuntimeError('Existing environment lacks its installation witness')
    expected = json.loads(witness.read_text())
    actual = {'schema': 'forensics-spatial-installed/v1', 'lockSha256': lock_sha, 'files': installed_files(root)}
    if actual != expected:
        raise RuntimeError('Installed environment changed; refusing to repin')
    return actual


def build_spec(root, argv):
    work = directory(root / 'work')
    temp = directory(work / 'tmp')
    trees = ['/usr/lib/python3.12', '/usr/lib/aarch64-linux-gnu', '/usr/lib/gcc/aarch64-linux-gnu/13', '/usr/libexec/gcc/aarch64-linux-gnu/13',
             '/usr/include', '/usr/local/cuda-13.0', '/usr/share/zoneinfo']
    executable_names = ['/usr/bin/python3.12', '/usr/bin/gcc', '/usr/bin/g++', '/usr/bin/cc', '/usr/bin/c++',
                        '/usr/bin/as', '/usr/bin/ld', '/usr/bin/ld.bfd', '/usr/bin/ar', '/usr/bin/ranlib',
                        '/usr/bin/strip', '/usr/bin/sh', '/usr/bin/uname', '/usr/bin/which', '/usr/bin/true',
                        '/usr/bin/readlink', '/usr/bin/rm', '/usr/bin/cat', '/usr/bin/sed', '/usr/bin/dirname']
    for toolroot in ['/usr/local/cuda-13.0/bin', '/usr/local/cuda-13.0/nvvm/bin', '/usr/lib/gcc/aarch64-linux-gnu/13', '/usr/libexec/gcc/aarch64-linux-gnu/13']:
        if pathlib.Path(toolroot).is_dir():
            executable_names += [str(p) for p in pathlib.Path(toolroot).iterdir() if p.is_file() and os.access(p, os.X_OK)]
    executables = sorted({str(pathlib.Path(p).resolve()) for p in executable_names if pathlib.Path(p).is_file()})
    files = ['/etc/ld.so.cache', '/etc/os-release', '/etc/debian_version', '/etc/lsb-release',
             '/dev/null', '/dev/urandom', '/usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1']
    spec = {'readTrees': [str(pathlib.Path(p).resolve()) for p in trees if pathlib.Path(p).is_dir()] + [str(root / 'downloads')],
            'readFiles': [str(pathlib.Path(p).resolve()) for p in files if pathlib.Path(p).exists()],
            'executables': executables + [str(pathlib.Path('/usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1').resolve())],
            'writable': str(work), 'cwd': str(work), 'argv': argv,
            'environment': {'PATH': str(work / 'env/bin') + ':/usr/local/cuda/bin:/usr/bin:/bin',
                            'HOME': str(work / 'home'), 'TMPDIR': str(temp), 'LC_ALL': 'C.UTF-8', 'LANG': 'C.UTF-8',
                            'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONNOUSERSITE': '1', 'CUDA_VISIBLE_DEVICES': '',
                            'CUDA_HOME': '/usr/local/cuda-13.0', 'TORCH_CUDA_ARCH_LIST': '12.1', 'MAX_JOBS': '2',
                            'BUILD_EXPERIMENTAL': '0', 'BUILD_NO_CUDA': '0', 'FAST_MATH': '0',
                            'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1',
                            'PIP_NO_INDEX': '1', 'PIP_DISABLE_PIP_VERSION_CHECK': '1', 'PIP_NO_CACHE_DIR': '1',
                            'CUDA_CACHE_DISABLE': '1'}}
    recipe = json.loads(LOCK.read_text())['buildRecipe']
    expected = {'BUILD_3DGS': '1', 'BUILD_3DGUT': '0', 'BUILD_2DGS': '0', 'BUILD_ADAM': '0',
                'BUILD_RELOC': '0', 'BUILD_LOSSES': '0', 'BUILD_CAMERA_WRAPPERS': '0'}
    if recipe['version'] != 'classic-3dgs-aot/v1' or recipe['environment'] != expected:
        raise RuntimeError('Unknown frozen reference build recipe')
    spec['environment'].update(recipe['environment'])
    return spec


def tree_usage(root):
    size = count = 0
    for current, dirs, files in os.walk(root, followlinks=False):
        for name in files:
            try:
                info = (pathlib.Path(current) / name).lstat()
            except FileNotFoundError:
                continue
            size += info.st_size
            count += 1
    return size, count


def build_toolchain_files(root):
    """Separate public host compiler/header inventory, never runtime grants."""
    spec = build_spec(root, [])
    files, links = {}, {}
    def add(path):
        if path.is_symlink():
            links[str(path)] = {'path': str(path), 'target': os.readlink(path)}
        if path.is_file():
            item = record(path)
            files[item['path']] = item
    for directory_name in spec['readTrees']:
        if pathlib.Path(directory_name) == root / 'downloads':
            continue  # These are independently pinned archives, not host tools.
        for current, dirs, names in os.walk(directory_name, followlinks=False):
            dirs[:] = sorted(d for d in dirs if d != '__pycache__')
            for name in [*dirs, *sorted(names)]:
                add(pathlib.Path(current) / name)
    for name in [*spec['readFiles'], *spec['executables']]:
        add(pathlib.Path(name))
    return {'schema': 'forensics-spatial-build-toolchain/v1',
            'files': sorted(files.values(), key=lambda row: row['path']),
            'symlinks': sorted(links.values(), key=lambda row: row['path']),
            'scope': 'Exact regular files and symlink spellings in declared public build trees, excluding pycache; no runtime permission implied.'}


def run_bounded(root, label, argv):
    unit = 'zb-spatial-build-' + str(uuid.uuid4())
    spec_path = root / (label + '-spec.json')
    spec = build_spec(root, argv)
    save(spec_path, spec)
    log = root / (label + '.log')
    command = ['systemd-run', '--user', '--quiet', '--wait', '--pipe', '--collect', '--unit=' + unit,
               '-p', 'MemoryMax=' + str(LIMITS['memoryBytes']), '-p', 'MemorySwapMax=0',
               '-p', 'TasksMax=32', '-p', 'CPUQuota=200%', '-p', 'RuntimeMaxSec=1800',
               '-p', 'KillMode=control-group', '/usr/bin/python3', '-B', str(HERE / 'spatial-build-sandbox.py'), str(spec_path)]
    began = time.monotonic()
    peak_bytes = peak_files = 0
    exceeded = None
    with open(log, 'xb') as output:
        process = subprocess.Popen(command, stdout=output, stderr=subprocess.STDOUT)
        while process.poll() is None:
            size, count = tree_usage(root / 'work')
            peak_bytes, peak_files = max(size, peak_bytes), max(count, peak_files)
            if size > LIMITS['treeBytes'] or count > LIMITS['treeFiles'] or time.monotonic() - began > LIMITS['wallSeconds'] + 15 or log.stat().st_size > 32 * 1024**2:
                exceeded = {'bytes': size, 'files': count, 'elapsedSeconds': time.monotonic() - began}
                subprocess.run(['systemctl', '--user', 'kill', '--signal=KILL', unit], check=False, timeout=10)
                break
            time.sleep(.5)
        result = process.wait(timeout=20)
    proof = {'schema': 'forensics-spatial-build-step/v1', 'unit': unit, 'exitCode': result,
             'elapsedSeconds': time.monotonic() - began, 'peakObservedTreeBytes': peak_bytes,
             'peakObservedTreeFiles': peak_files, 'aggregateDiskEnforcement': 'monitored',
             'exceeded': exceeded, 'limits': LIMITS, 'spec': record(spec_path), 'log': record(log),
             'builder': record(HERE / 'spatial-build-sandbox.py'), 'sharedSandbox': record(HERE / 'sandbox.py')}
    save(root / (label + '-proof.json'), proof)
    if exceeded is not None or result:
        raise RuntimeError('Bounded build step failed without retry: ' + label + '; ' + str(log))
    return proof


def qualify(root):
    directory(root / 'downloads')
    work = directory(root / 'work')
    forbidden = root / 'not-granted.txt'
    forbidden.write_text('Qualification-only sentinel; not evidence or credentials.\n')
    devices = [str(p) for p in pathlib.Path('/dev').glob('nvidia*') if stat.S_ISCHR(p.stat().st_mode)]
    if not devices:
        raise RuntimeError('Actual NVIDIA device nodes required for device-denial qualification')
    code = '''import json,os,socket,subprocess,pathlib
checks={}
for path in PATHS:
 try:
  fd=os.open(path,os.O_RDONLY);os.close(fd);checks['read:'+path]=False
 except PermissionError:checks['read:'+path]=True
for family in (socket.AF_INET,socket.AF_UNIX):
 try: socket.socket(family,socket.SOCK_STREAM);checks['socket:'+str(family)]=False
 except PermissionError:checks['socket:'+str(family)]=True
checks['compilerSubprocess']=subprocess.run(['/usr/bin/gcc','--version'],stdout=subprocess.DEVNULL).returncode==0
pathlib.Path('probe.cpp').write_text('#include <cstdio>\\nint main(){ return 0; }\\n')
checks['compilerPipeline']=subprocess.run(['/usr/bin/g++','probe.cpp','-o','probe-cpu'],stdout=subprocess.DEVNULL).returncode==0
checks['cpuExecutable']=checks['compilerPipeline'] and subprocess.run(['./probe-cpu']).returncode==0
checks['cpuAffinity']=len(os.sched_getaffinity(0))==2
checks['cudaHidden']=os.environ.get('CUDA_VISIBLE_DEVICES')==''
pathlib.Path('writable-proof').write_text('bounded compiler tree')
checks['ownTreeWritable']=pathlib.Path('writable-proof').read_text()=='bounded compiler tree'
print(json.dumps({'denialChecks':checks}),flush=True)
assert all(checks.values()),checks
'''.replace('PATHS', repr([str(forbidden), '/etc/hostname', '/proc/self/environ', *devices]))
    proof = run_bounded(root, 'qualification-' + str(uuid.uuid4()), ['/usr/bin/python3.12', '-I', '-B', '-c', code])
    save(root / 'qualified-builder.json', {'builderSha256': record(HERE / 'spatial-build-sandbox.py')['sha256'], 'sharedSandboxSha256': record(HERE / 'sandbox.py')['sha256'], 'provisionerSha256': record(__file__)['sha256'], 'proof': proof})


def build(root, lock):
    qualification = json.loads((root / 'qualified-builder.json').read_text())
    if qualification['builderSha256'] != record(HERE / 'spatial-build-sandbox.py')['sha256'] or qualification['sharedSandboxSha256'] != record(HERE / 'sandbox.py')['sha256'] or qualification['provisionerSha256'] != record(__file__)['sha256']:
        raise RuntimeError('Builder changed after denial qualification')
    work = directory(root / 'work')
    env = work / 'env'
    witness = root / 'installed-environment.json'
    lock_sha = record(LOCK)['sha256']
    if env.exists():
        verify_installed(env, witness, lock_sha)
        return
    downloads = root / 'downloads'
    for pin in [*lock['sources'], *lock['wheels']]:
        if record(downloads / pin['filename'])['sha256'] != pin['sha256']:
            raise RuntimeError('Build archive drift')
    toolchain = build_toolchain_files(root)
    save(root / 'build-toolchain-before.json', toolchain)
    unpack(downloads / lock['sources'][0]['filename'], work / 'source')
    unpack(downloads / lock['sources'][1]['filename'], work / 'source/gsplat/cuda/csrc/third_party/glm')
    run_bounded(root, 'venv', ['/usr/bin/python3.12', '-I', '-B', '-m', 'venv', '--copies', '--without-pip', str(env)])
    pip_pin = next(x for x in lock['wheels'] if x['name'] == 'pip')
    pip_wheel = str(downloads / pip_pin['filename'])
    bootstrap = 'import runpy,sys;sys.path.insert(0,' + repr(pip_wheel) + ');sys.argv=["pip",*sys.argv[1:]];runpy.run_module("pip",run_name="__main__")'
    wheels = [str(downloads / p['filename']) for p in lock['wheels']]
    run_bounded(root, 'install', [str(env / 'bin/python'), '-I', '-B', '-c', bootstrap, 'install', '--no-index', '--no-deps', '--no-compile', *wheels])
    run_bounded(root, 'aot', [str(env / 'bin/python'), '-I', '-B', '-m', 'pip', 'wheel', '--no-index', '--no-deps', '--no-build-isolation', '--wheel-dir', str(work / 'dist'), str(work / 'source')])
    after_toolchain = build_toolchain_files(root)
    save(root / 'build-toolchain-after.json', after_toolchain)
    if after_toolchain != toolchain:
        raise RuntimeError('Compiler/header/library inputs changed during the build')
    built = list((work / 'dist').glob('gsplat-*.whl'))
    if len(built) != 1:
        raise RuntimeError('Exactly one prebuilt gsplat wheel required')
    run_bounded(root, 'install-gsplat', [str(env / 'bin/python'), '-I', '-B', '-m', 'pip', 'install', '--no-index', '--no-deps', '--no-compile', str(built[0])])
    extensions = list((env / 'lib/python3.12/site-packages/gsplat').glob('csrc*.so'))
    if len(extensions) != 1:
        raise RuntimeError('AOT gsplat.csrc is absent; runtime JIT is forbidden')
    save(witness, {'schema': 'forensics-spatial-installed/v1', 'lockSha256': lock_sha, 'files': installed_files(env)})
    save(root / 'built-wheel.json', record(built[0]))


def is_runtime_file(relative):
    """Permission selection, independent from the complete installed witness."""
    # torch.utils.cpp_extension imports setuptools/build_ext even when gsplat
    # ultimately loads its prebuilt csrc. Python import permission does not
    # authorize compiler execution, JIT, or extension-cache writes.
    excluded = {'pip', 'wheel', 'ninja'}
    package = relative.split('/')[0]
    if package in excluded or any(package.startswith(x + '-') for x in excluded):
        return False
    if relative.startswith(('nvidia/nvshmem/lib/nvshmem_transport_',
                            'nvidia/nvshmem/lib/nvshmem_bootstrap_')):
        # Optional distributed transports are outside this single-device,
        # network-denied lane. Their bytes remain in the installed manifest.
        return False
    if '/include/' in relative or '/bin/' in relative or '/csrc/' in relative:
        return False
    return not relative.endswith(('.h', '.hpp', '.cuh', '.cu', '.cpp', '.c', '.o', '.a', '.cmake'))


def driver_library():
    # CUDA loads this driver with dlopen; it is not necessarily in Torch's
    # ordinary ELF dependency list. This reads linker metadata only.
    result = subprocess.run(['/usr/sbin/ldconfig', '-p'], capture_output=True,
                            text=True, timeout=10, check=True,
                            env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
    paths = {pathlib.Path(line.split(' => ', 1)[1]).resolve(strict=True)
             for line in result.stdout.splitlines()
             if line.strip().startswith('libcuda.so.1 ') and ' => ' in line}
    if len(paths) != 1:
        raise RuntimeError('Exactly one installed libcuda.so.1 is required')
    path = paths.pop()
    with open(path, 'rb') as stream:
        header = stream.read(20)
    if header[:6] != b'\x7fELF\x02\x01' or int.from_bytes(header[18:20], 'little') != 183:
        raise RuntimeError('Installed CUDA driver is not Linux AArch64 ELF64')
    return record(path)


def runtime_cache_directory(root):
    # Torch Dynamo calls makedirs(exist_ok=True) during import even for eager
    # Adam. Existing empty directory only; runtime receives READ_DIR, not WRITE.
    path = directory(root / 'runtime-cache-disabled')
    if any(path.iterdir()):
        raise RuntimeError('Disabled runtime cache directory must remain empty')
    info = path.stat()
    return {'path': str(path), 'device': info.st_dev, 'inode': info.st_ino,
            'uid': info.st_uid, 'mode': stat.S_IMODE(info.st_mode), 'empty': True}


def capsule(root, lock):
    material = capsule_material(root, lock)
    save(root / 'spatial-environment.json', material)
    print(json.dumps({'manifest': record(root / 'spatial-environment.json'), 'prebuiltExtension': material['prebuiltExtension']}))


def gsplat_capsule(root, lock, output):
    """A NEW gsplat-bootstrap/v1 descriptor from the already-built, verified environment; never rebuilds.

    The same material as the cuda-bootstrap capsule (every pin and the installed-environment witness are
    re-verified by capsule_material), plus the gsplat identity of the built wheel and the pinned gsplat
    probe source. It never overwrites a file: activation selects it with FORENSICS_SPATIAL_CAPSULE.
    """
    output = pathlib.Path(output)
    if output.exists() or output.is_symlink():
        raise RuntimeError('Refusing to overwrite an existing capsule descriptor')
    if not output.parent.is_dir() or output.parent.stat().st_uid != os.getuid() or output.parent.stat().st_mode & 0o022:
        raise RuntimeError('Capsule output directory must exist, be owned and not group/world writable')
    wheel = json.loads((root / 'built-wheel.json').read_text())
    measured = record(wheel['path'])
    if (measured['sha256'], measured['byteLength']) != (wheel['sha256'], wheel['byteLength']):
        raise RuntimeError('Built gsplat wheel differs from its recorded identity')
    material = capsule_material(root, lock, extra_sources=('spatial_gsplat_probe.py',))
    material['probePurpose'] = 'gsplat-bootstrap/v1'
    material['gsplatIdentity'] = {'schema': 'forensic-gsplat-identity/v1', 'version': '1.6.0', 'sourceCommit': lock['gsplatCommit'],
                                  'wheelSha256': measured['sha256'], 'installedManifestSha256': material['installedManifestSha256'],
                                  'prebuiltExtensionSha256': material['prebuiltExtension']['sha256']}
    from spatial_gsplat_probe import identity
    identity(material)
    save(output, material)
    print(json.dumps({'manifest': record(output), 'probePurpose': material['probePurpose'], 'gsplatIdentity': material['gsplatIdentity']}))


def capsule_material(root, lock, extra_sources=()):
    from spatial_gpu_runtime import entropy_dependency
    env = root / 'work/env'
    installed = verify_installed(env, root / 'installed-environment.json', record(LOCK)['sha256'])
    site = env / 'lib/python3.12/site-packages'
    extension = list((site / 'gsplat').glob('csrc*.so'))
    if len(extension) != 1:
        raise RuntimeError('Prebuilt extension missing')
    # Build tools are provisioned separately from runtime permission. No source
    # tree, cache, nvcc, ninja, compiler executable or environment/bin tree grant.
    rows = []
    dirs = {str(site)}
    licenses = []
    for row in installed['files']:
        name = row['name']
        prefix = 'lib/python3.12/site-packages/'
        if not name.startswith(prefix) or 'sha256' not in row:
            continue
        relative = name[len(prefix):]
        package = relative.split('/')[0]
        if not is_runtime_file(relative):
            continue
        if package.endswith('.dist-info'):
            if any(x in relative.lower() for x in ('license', 'copying', 'notice')):
                licenses.append({k: row[k] for k in ('path', 'sha256', 'byteLength')})
        rows.append({k: row[k] for k in ('path', 'sha256', 'byteLength')})
        parent = pathlib.Path(row['path']).parent
        while parent.is_relative_to(site):
            # Namespace packages can have no __init__.py. Directory listing
            # permission is distinct from permission to read their files.
            dirs.add(str(parent))
            parent = parent.parent
    # Interpreter configuration and stdlib are independent system-owned bytes;
    # they are not silently included in the wheel installation witness.
    rows.append(record(env / 'pyvenv.cfg'))
    stdlib = pathlib.Path('/usr/lib/python3.12')
    for path in stdlib.rglob('*'):
        if '__pycache__' in path.parts or 'dist-packages' in path.parts:
            continue
        if path.is_file() and is_runtime_file('stdlib/' + path.relative_to(stdlib).as_posix()):
            rows.append(record(path))
            dirs.add(str(path.parent))
    dirs.add(str(stdlib))
    dependencies = {}
    library_dirs = [str(site / 'torch/lib')] + [str(p) for p in (site / 'nvidia').glob('*/lib')]
    driver = driver_library()
    driver_files = {driver['path']: driver}
    for item in [record(env / 'bin/python'), driver, *rows]:
        path = pathlib.Path(item['path'])
        if '.so' not in path.name and path != (env / 'bin/python').resolve():
            continue
        with open(path, 'rb') as stream:
            if stream.read(4) != b'\x7fELF':
                continue
        result = subprocess.run(['/usr/bin/ldd', str(path)], capture_output=True, text=True, timeout=30,
                                env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'LD_LIBRARY_PATH': ':'.join(library_dirs)})
        if result.returncode or 'not found' in result.stdout:
            raise RuntimeError('Unresolved runtime ELF dependency: ' + str(path) + ': ' + result.stdout[:1000])
        for dependency in re.findall(r'(/[^\s()]+)', result.stdout):
            measured = record(dependency)
            dependencies[measured['path']] = measured
            if item == driver:
                driver_files[measured['path']] = measured
    dependencies['/etc/ld.so.cache'] = record('/etc/ld.so.cache')
    rows = list({row['path']: row for row in [*rows, driver, *dependencies.values()]}.values())
    # Runtime licenses include all locked packages, including builder-only
    # packages in a separate list; license presence is not a compatibility claim.
    for source in lock['sources']:
        relative = 'LICENSE' if source['name'] == 'gsplat' else 'gsplat/cuda/csrc/third_party/glm/copying.txt'
        measured = record(root / 'work/source' / relative)
        if measured['sha256'] != source['licenseSha256']:
            raise RuntimeError('Source license differs from frozen pin')
        licenses.append(measured)
    script = HERE / 'spatial_gpu_child.py'
    probe = HERE / 'spatial_cuda_probe.py'
    reference_probe = HERE / 'spatial_gpu_reference_probe.py'
    for name in ('spatial_cuda_probe.py', 'spatial_gpu_child.py', 'spatial_gpu_probe.py', 'spatial_gpu_reference_probe.py',
                 'spatial_dataset.py', 'spatial_io.py', 'spatial_math.py', 'spatial_policy.py', 'spatial_train_v2.py',
                 'spatial_train_v3.py', 'spatial_capacity.py', 'spatial_evaluate_capacity.py', 'spatial_gpu_capacity_child.py',
                 'spatial_gpu_capacity_probe.py', 'spatial_gpu_runtime.py',
                 'protocol.py', *extra_sources):
        path = HERE / name
        if path.is_file():
            rows.append(record(path))
            dirs.add(str(HERE))
    cache = runtime_cache_directory(root)
    dirs.add(cache['path'])
    rows = sorted({row['path']: row for row in rows}.values(), key=lambda row: row['path'])
    candidate_root=HERE/'candidate'
    candidate_sources=[{'name':p.name,**{k:v for k,v in record(p).items() if k!='path'}} for p in sorted(candidate_root.glob('*.py'))]
    if not candidate_sources:raise RuntimeError('Pinned candidate runtime is missing')
    material = {'schema': 'forensics-spatial-environment/v1', 'qualifiedGpuAnalyzer': False,
                'probePurpose':'cuda-bootstrap/v1',
                'candidateRuntime':{'schema':'forensic-candidate-runtime/v1','root':str(candidate_root),'sources':candidate_sources},
                'denialProbeHelpers':record(HERE/'spatial_gpu_probe.py'),
                'executable': record(env / 'bin/python'), 'script': record(script) if script.is_file() else None,
                'probeScript': record(probe) if probe.is_file() else None,
                'referenceProbe': record(reference_probe) if reference_probe.is_file() else None,
                'prebuiltExtension': record(extension[0]),
                'readFiles': rows, 'directoryFiles': [], 'readDirs': sorted(dirs),
                'installedManifest': record(root / 'installed-environment.json'), 'lock': record(LOCK),
                'installedManifestSha256': record(root / 'installed-environment.json')['sha256'],
                'buildToolchainBefore': record(root / 'build-toolchain-before.json'),
                'buildToolchainAfter': record(root / 'build-toolchain-after.json'),
                'sourcePins': lock['sources'], 'torchVersion': '2.11.0+cu130', 'cudaVersion': '13.0',
                'buildRecipe': lock['buildRecipe'],
                'gsplatCommit': lock['gsplatCommit'], 'computeCapability': '12.1', 'licenses': licenses,
                'runtimeLibraryPath': library_dirs,
                'runtimeCacheDirectory': cache,
                'runtimeEntropy': entropy_dependency(),
                'driverFiles': sorted(driver_files.values(), key=lambda row: row['path']),
                'limitations': ['Device and driver access require separate governed qualification.',
                                'No runtime JIT, compiler, writable extension cache, or download is authorized.',
                                'Pinned setuptools Python helpers are importable because the reference prebuilt import path requires them.',
                                'Optional NVSHMEM distributed transport/bootstrap plugins are not runtime-granted.']}
    if len(json.dumps(material, sort_keys=True, separators=(',', ':')).encode()) > 8 * 1024**2:
        raise RuntimeError('Runtime capsule exceeds the inventory JSON bound')
    return material


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime-root', required=True)
    parser.add_argument('--phase', choices=['qualify', 'fetch', 'build', 'capsule', 'gsplat-capsule'], required=True)
    parser.add_argument('--output', help='gsplat-capsule only: a NEW descriptor path (never overwritten)')
    args = parser.parse_args()
    if (args.phase == 'gsplat-capsule') != bool(args.output):
        raise RuntimeError('--output is required for, and only for, --phase gsplat-capsule')
    if platform.machine() != 'aarch64' or sys.version_info[:2] != (3, 12):
        raise RuntimeError('Pinned spatial build targets Linux ARM64 / Python 3.12 only')
    root = directory(pathlib.Path(args.runtime_root))
    lock = json.loads(LOCK.read_text())
    if args.phase == 'qualify':
        qualify(root)
    elif args.phase == 'fetch':
        downloads = directory(root / 'downloads')
        for pin in [*lock['sources'], *lock['wheels']]:
            fetch(pin, downloads / pin['filename'])
        print(json.dumps({'downloaded': len(lock['sources']) + len(lock['wheels'])}))
    elif args.phase == 'build':
        build(root, lock)
    elif args.phase == 'gsplat-capsule':
        gsplat_capsule(root, lock, args.output)
    else:
        capsule(root, lock)


if __name__ == '__main__':
    main()
