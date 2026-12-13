"""Explicit setup only. Never called by registry, read routes, or analyzer jobs."""
import argparse,hashlib,json,os,pathlib,platform,re,shutil,subprocess,sys,tarfile,urllib.request,zipfile
ROOT=pathlib.Path(__file__).resolve().parent

def sha(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()
def record(path):
    p=pathlib.Path(path).resolve(strict=True)
    if not p.is_file():raise RuntimeError('Not a regular runtime file')
    return {'path':str(p),'sha256':sha(p),'byteLength':p.stat().st_size}
def install_bytes(target,data):
    if target.exists():
        if target.is_symlink() or not target.is_file() or target.read_bytes()!=data:raise RuntimeError('Existing pinned tool differs; explicit new runtime directory required')
        return
    with open(target,'xb') as f:f.write(data);f.flush();os.fsync(f.fileno())
    target.chmod(0o444)
def closure(executable):
    r=subprocess.run(['/usr/bin/ldd',str(executable)],capture_output=True,text=True,check=True,timeout=20)
    paths=set(re.findall(r'(/[^\s()]+)',r.stdout))
    if 'not found' in r.stdout:raise RuntimeError('Missing executable dependency')
    return [record(p) for p in sorted(paths)]
def download(pin,destination,*,offline=False):
    if destination.exists():
        if sha(destination)!=pin['sha256']:raise RuntimeError('Cached download differs from pinned SHA')
        return
    if offline:raise RuntimeError('Offline provisioning requires the exact cached tool archive')
    temporary=destination.with_suffix('.receiving')
    h=hashlib.sha256();total=0
    with urllib.request.urlopen(pin['url'],timeout=60) as response,open(temporary,'xb') as f:
        while True:
            chunk=response.read(1024*1024)
            if not chunk:break
            total+=len(chunk)
            if total>100*1024**2:raise RuntimeError('Tool download exceeds100MiB')
            f.write(chunk);h.update(chunk)
        f.flush();os.fsync(f.fileno())
    if h.hexdigest()!=pin['sha256']:raise RuntimeError('Tool download SHA mismatch')
    os.replace(temporary,destination)
def main():
    p=argparse.ArgumentParser();p.add_argument('--runtime-root',required=True);p.add_argument('--offline',action='store_true');args=p.parse_args()
    if platform.machine()!='aarch64':raise RuntimeError('This pinned tool capsule targets DGX aarch64 only')
    root=pathlib.Path(args.runtime_root).resolve();root.mkdir(mode=0o700,parents=True,exist_ok=True)
    locks=json.loads((ROOT/'tool-lock.json').read_text());downloads=root/'downloads';downloads.mkdir(mode=0o700,exist_ok=True)
    exif=downloads/'exiftool.tar.gz';c2pa=downloads/'c2pa.zip';download(locks['exiftool'],exif,offline=args.offline);download(locks['c2pa'],c2pa,offline=args.offline)
    toolroot=root/'tools';toolroot.mkdir(mode=0o700,exist_ok=True)
    exifroot=toolroot/'exiftool-13.59';exifroot.mkdir(mode=0o700,exist_ok=True)
    with tarfile.open(exif) as t:
        for member in t:
            parts=pathlib.PurePosixPath(member.name).parts[1:]
            if not parts or member.isdir():continue
            if not member.isfile() or '..' in parts or member.size>20*1024**2:raise RuntimeError('Unsafe pinned ExifTool archive entry')
            target=exifroot.joinpath(*parts);target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            data=t.extractfile(member).read();install_bytes(target,data)
    c2paroot=toolroot/'c2pa-0.91.1';c2paroot.mkdir(mode=0o700,exist_ok=True)
    with zipfile.ZipFile(c2pa) as z:
        for name in ('lib/libc2pa_c.so','include/c2pa.h'):
            data=z.read(name);target=c2paroot/pathlib.PurePosixPath(name).name;install_bytes(target,data)
    tools={}
    for name in ('ffprobe','ffmpeg'):
        executable=pathlib.Path('/usr/bin')/name
        tools[name]={'executable':record(executable),'readFiles':closure(executable),'readDirs':[],'versionOutput':subprocess.check_output([str(executable),'-version'],timeout=20).decode()[:32768]}
    perl=pathlib.Path('/usr/bin/perl').resolve()
    perl_dirs=subprocess.check_output([str(perl),'-e','print join("\\n", @INC)'],timeout=20).decode().splitlines()
    # Only distribution standard library trees; never home, user modules or /etc/perl.
    perl_dirs=[str(pathlib.Path(x).resolve()) for x in perl_dirs if x.startswith(('/usr/share/perl/','/usr/lib/aarch64-linux-gnu/perl/','/usr/lib/aarch64-linux-gnu/perl-base')) and pathlib.Path(x).is_dir()]
    tools['exiftool']={'executable':record(perl),'script':record(exifroot/'exiftool'),'readFiles':closure(perl),'readDirs':[str(exifroot/'lib')]+perl_dirs,'versionOutput':subprocess.check_output([str(perl),str(exifroot/'exiftool'),'-config','','-ver'],timeout=20).decode()}
    python=pathlib.Path(sys.executable).resolve();stdlib=pathlib.Path(os.__file__).resolve().parent
    import _ctypes
    tools['c2pa']={'executable':record(python),'script':record(ROOT/'c2pa_reader.py'),'library':record(c2paroot/'libc2pa_c.so'),'readFiles':closure(python)+closure(c2paroot/'libc2pa_c.so')+closure(_ctypes.__file__),'readDirs':[str(stdlib)],'versionOutput':'c2pa-cffi0.91.1; official ARM64 archive '+locks['c2pa']['sha256']}
    # Pin every allowed directory byte, not just its name. Registry detects drift.
    for tool in tools.values():
        entries={}
        for directory in tool['readDirs']:
            for file in pathlib.Path(directory).rglob('*'):
                if file.is_file() and not file.is_symlink() and '__pycache__' not in file.parts:
                    rec=record(file);entries[rec['path']]=rec
        tool['directoryFiles']=list(entries.values())
        cache=pathlib.Path('/etc/ld.so.cache')
        if cache.is_file():tool['readFiles'].append(record(cache))
    material={'schema':'forensics-tool-capsule/v1','machine':platform.machine(),'pythonVersion':platform.python_version(),'tools':tools,'downloadPins':locks}
    text=json.dumps(material,sort_keys=True,separators=(',',':'));temporary=root/'tool-capsule.receiving';temporary.write_text(text);temporary.chmod(0o600);os.replace(temporary,root/'tool-capsule.json')
    print(json.dumps({'capsuleSha256':hashlib.sha256(text.encode()).hexdigest(),'tools':list(tools)}))
if __name__=='__main__':main()
