"""Explicit ARM64 CPU solver provisioning; never imported by an analyzer.

Archives and the full environment are frozen. No resolution at setup or job time.
The sandbox capsule exposes only Python stdlib, numpy/Pillow/pycolmap and their
ELF closure, never the environment directory as a readable file subtree.
"""
import argparse
import ast
import hashlib
import json
import os
import pathlib
import platform
import stat
import subprocess
import tarfile
import urllib.request
from provision import record,closure

HERE=pathlib.Path(__file__).resolve().parent
BOOTSTRAP={'url':'https://api.anaconda.org/download/conda-forge/micromamba/2.3.3/linux-aarch64/micromamba-2.3.3-0.tar.bz2','sha256':'02ed4fe982c8ecbf9c5b1759c07ee29063994842b65fdaab439db77b9b00510a'}


def fetch(url,path,expected,maximum=200*1024**2,*,offline=False):
    if path.exists():
        if record(path)['sha256']!=expected:raise ValueError('Cached solver archive hash differs')
        return
    if offline:raise RuntimeError('Offline provisioning requires the exact cached solver archive')
    received=path.with_name(path.name+'.receiving');total=0;h=hashlib.sha256()
    with urllib.request.urlopen(url,timeout=60) as response,open(received,'xb') as stream:
        while True:
            block=response.read(1024**2)
            if not block:break
            total+=len(block)
            if total>maximum:raise ValueError('Solver archive exceeds bound')
            stream.write(block);h.update(block)
        stream.flush();os.fsync(stream.fileno())
    if h.hexdigest()!=expected:raise ValueError('Solver archive hash differs from frozen pin')
    os.replace(received,path)


def capsule(env):
    std=env/'lib/python3.12';site=std/'site-packages';paths=set();dirs=[]
    for root in [std,site/'numpy',site/'PIL',site/'pycolmap']:
        dirs.append(str(root.resolve()))
        for p in root.rglob('*'):
            if root==std and 'site-packages' in p.relative_to(root).parts:continue
            if '__pycache__' in p.parts:continue
            if p.is_file():paths.add(str(p.resolve()))
    dependencies={}
    for path in sorted(paths):
        p=pathlib.Path(path)
        if '.so' not in p.name:continue
        with open(p,'rb') as stream:magic=stream.read(4)
        if magic==b'\x7fELF':
            for item in closure(p):dependencies[item['path']]=item
    executable=record(env/'bin/python')
    for item in closure(executable['path']):dependencies[item['path']]=item
    dependencies['/etc/ld.so.cache']=record('/etc/ld.so.cache')
    # The child explicitly imports the independent math owner by its pinned path.
    for name in ('geometry_math.py',):
        item=record(HERE/name);dependencies[item['path']]=item
    return {'executable':executable,'script':record(HERE/'geometry_child.py'),'directoryFiles':[record(p) for p in sorted(paths)],'readFiles':list(dependencies.values()),'readDirs':dirs,'versionOutput':'pycolmap3.13.0 CPU; COLMAP3.13.0; Ceres2.2.0; explicit conda-forge linux-aarch64 archive lock '+record(HERE/'geometry-tool-lock.json')['sha256']}


def environment_files(env):
    """Full installed prefix witness; bytecode caches alone are excluded.

    Symlink spelling and resolved file bytes are both bound. Directory symlinks
    bind their exact internal target; its physical subtree is walked once.
    """
    env=env.resolve();rows=[]
    for directory,dirs,files in os.walk(env,followlinks=False):
        dirs[:]=sorted(name for name in dirs if name!='__pycache__')
        for name in dirs:
            path=pathlib.Path(directory)/name
            if path.is_symlink():
                resolved=path.resolve(strict=True)
                if not resolved.is_relative_to(env):raise RuntimeError('Solver directory symlink leaves installed prefix')
                rows.append({'path':path.relative_to(env).as_posix(),'mode':stat.S_IMODE(path.lstat().st_mode),'symlink':os.readlink(path),'resolved':resolved.relative_to(env).as_posix(),'kind':'directory-link'})
        for name in sorted(files):
            path=pathlib.Path(directory)/name;relative=path.relative_to(env).as_posix()
            info=path.lstat();resolved=path.resolve(strict=True)
            if not resolved.is_relative_to(env):raise RuntimeError('Solver file symlink leaves installed prefix')
            if not stat.S_ISREG(resolved.stat().st_mode):raise RuntimeError('Solver contains a non-regular file')
            measured=record(resolved)
            rows.append({'path':relative,'mode':stat.S_IMODE(info.st_mode),'symlink':os.readlink(path) if path.is_symlink() else None,'resolved':resolved.relative_to(env).as_posix(),'sha256':measured['sha256'],'byteLength':resolved.stat().st_size})
    return sorted(rows,key=lambda row:row['path'])


def spatial_cpu_capsule(env):
    """Separate CPU entry point; the accepted F4 tool capsule stays unchanged."""
    adapter=HERE/'adapters/spatial_cpu_output.py'
    # Read the unchanged adapter's literal authority without executing science.
    bindings=[node.value for node in ast.parse(adapter.read_text()).body
              if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id=='FROZEN_SOURCES' for target in node.targets)]
    if len(bindings)!=1:raise RuntimeError('Frozen spatial CPU source bindings are missing or ambiguous')
    frozen=ast.literal_eval(bindings[0])
    names=('spatial_child.py','spatial_io.py','spatial_dataset.py','spatial_math.py')
    if not isinstance(frozen,dict) or set(frozen)!=set(names):raise RuntimeError('Frozen spatial CPU source cohort differs')
    sources=[record(HERE/name) for name in names]
    if any(item['sha256']!=frozen[name] for name,item in zip(names,sources)):raise RuntimeError('Frozen spatial CPU source changed')
    result=capsule(env)
    result['script']=record(adapter)
    result['readFiles']=[item for item in result['readFiles'] if pathlib.Path(item['path']).name!='geometry_math.py']
    result['readFiles'].extend(sources)
    result['versionOutput']='F5 CPU display metrics/dataset; frozen F4 numpy/Pillow environment; '+record(HERE/'geometry-tool-lock.json')['sha256']
    return result


def environment_manifest(env,lock_sha):
    return {'schema':'forensics-installed-geometry/v1','archiveLockSha256':lock_sha,'prefix':str(env.resolve()),'files':environment_files(env)}


def verify_environment(env,manifest_path,lock_sha):
    if manifest_path.is_symlink() or not manifest_path.is_file():raise RuntimeError('Existing solver prefix has no trusted installation manifest; use a fresh prefix')
    expected=json.loads(manifest_path.read_text())
    actual=environment_manifest(env,lock_sha)
    if actual!=expected:raise RuntimeError('Installed solver files differ from the frozen installation witness')
    return actual


def save_environment_manifest(env,manifest_path,lock_sha):
    if manifest_path.exists():raise RuntimeError('Installation witness already exists')
    manifest=environment_manifest(env,lock_sha);temporary=manifest_path.with_name(manifest_path.name+'.receiving')
    with open(temporary,'x') as stream:
        json.dump(manifest,stream,sort_keys=True,separators=(',',':'));stream.flush();os.fsync(stream.fileno())
    temporary.chmod(0o600);os.replace(temporary,manifest_path)
    return manifest


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--runtime-root',required=True);parser.add_argument('--existing-capsule',required=True)
    parser.add_argument('--reuse-geometry-root',help='Read-only reuse of an existing exactly witnessed solver prefix')
    parser.add_argument('--offline',action='store_true');args=parser.parse_args()
    if platform.machine()!='aarch64':raise RuntimeError('Frozen solver targets Spark ARM64 only')
    root=pathlib.Path(args.runtime_root).resolve()
    existing=pathlib.Path(args.reuse_geometry_root).resolve() if args.reuse_geometry_root else None
    if existing is not None and (root==existing or root.is_relative_to(existing) or existing.is_relative_to(root)):
        raise RuntimeError('Reused solver prefix requires a separate non-overlapping capsule output directory')
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    lock=json.loads((HERE/'geometry-tool-lock.json').read_text())
    if lock['platform']!='linux-aarch64' or any(any(x in p['name'] for x in ('cuda','cudnn','nvidia')) for p in lock['packages']):raise RuntimeError('CPU-only frozen solver lock refused')
    owner_env={**os.environ,'MAMBA_ROOT_PREFIX':str(root/'mamba-root'),'CONDA_OVERRIDE_CUDA':'','MAMBA_NO_BANNER':'1'}
    lock_sha=record(HERE/'geometry-tool-lock.json')['sha256']
    if args.reuse_geometry_root:
        env=existing/'env';manifest_path=existing/'installed-environment.json'
        installed=verify_environment(env,manifest_path,lock_sha)
    else:
        downloads=root/'downloads';downloads.mkdir(mode=0o700,exist_ok=True)
        bootstrap=downloads/'micromamba.tar.bz2';fetch(BOOTSTRAP['url'],bootstrap,BOOTSTRAP['sha256'],offline=args.offline)
        micromamba=root/'micromamba'
        with tarfile.open(bootstrap) as archive:
            member=archive.getmember('bin/micromamba')
            if not member.isfile() or member.size>32*1024**2:raise RuntimeError('Pinned micromamba entry refused')
            data=archive.extractfile(member).read()
        if micromamba.exists():
            if micromamba.is_symlink() or micromamba.read_bytes()!=data:raise RuntimeError('Existing bootstrap differs')
        else:micromamba.write_bytes(data);micromamba.chmod(0o700)
        urls=[]
        for package in lock['packages']:
            target=downloads/package['url'].rsplit('/',1)[-1];fetch(package['url'],target,package['sha256'],offline=args.offline);urls.append(target.as_uri()+'#'+package['md5'])
        explicit=root/'explicit.txt';explicit.write_text('@EXPLICIT\n'+'\n'.join(urls)+'\n')
        env=root/'env';manifest_path=root/'installed-environment.json'
        if not env.exists():
            subprocess.run([str(micromamba),'--no-rc','create','--offline','-p',str(env),'-f',str(explicit),'-y'],check=True,env=owner_env,timeout=600)
            installed=save_environment_manifest(env,manifest_path,lock_sha)
        else:installed=verify_environment(env,manifest_path,lock_sha)
    check=subprocess.check_output([str(env/'bin/python'),'-I','-B','-c','import pycolmap; assert pycolmap.__version__=="3.13.0" and not pycolmap.has_cuda; print(pycolmap.__version__)'],env={**owner_env,'OPENBLAS_NUM_THREADS':'1','OMP_NUM_THREADS':'1'},timeout=30).decode().strip()
    if check!='3.13.0':raise RuntimeError('Unexpected solver version')
    original=pathlib.Path(args.existing_capsule);material=json.loads(original.read_text());material['tools']['geometry']=capsule(env);material['tools']['spatial_cpu']=spatial_cpu_capsule(env);material['geometryArchiveLock']=lock;material['geometryBootstrap']=BOOTSTRAP
    if verify_environment(env,manifest_path,lock_sha)!=installed:raise RuntimeError('Installed solver changed during capsule creation')
    material['geometryInstalledManifestSha256']=record(manifest_path)['sha256']
    destination=root/'tool-capsule.json';temporary=root/'tool-capsule.receiving';temporary.write_text(json.dumps(material,sort_keys=True,separators=(',',':')));temporary.chmod(0o600);os.replace(temporary,destination)
    print(json.dumps({'capsulePath':str(destination),'capsuleSha256':record(destination)['sha256'],'solverVersion':check,'archiveCount':len(lock['packages'])}))

if __name__=='__main__':main()
