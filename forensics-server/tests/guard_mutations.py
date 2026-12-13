"""In-memory launcher mutations; no altered runtime file or live service."""
import json,pathlib,sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import sandbox,qualification
source=pathlib.Path(sandbox.__file__).read_text().split("if __name__ == '__main__':")[0]
changes={
 'filesystem-guard':("restrict_filesystem(spec['readFiles'], spec['readDirs'], spec['executable'], spec['writeFiles'], spec.get('loaders', []))","pass # mutant"),
 'network-and-process-guard':('restrict_syscalls(seccomp)','pass # mutant'),
 'cpu-affinity-guard':('os.sched_setaffinity(0, cpus)','pass # mutant'),
 'file-budget-guard':("(resource.RLIMIT_FSIZE, spec['fileBytes'])","(resource.RLIMIT_FSIZE, 1024*1024)"),
 'ram-budget-guard':("(resource.RLIMIT_AS, spec['ramBytes'])","(resource.RLIMIT_AS, 512*1024**2)"),
}
results=[]
for name,(old,new) in changes.items():
    assert source.count(old)==1,name
    try:qualification.qualify(source.replace(old,new))
    except (RuntimeError,OSError):results.append({'guard':name,'caught':True})
    else:raise RuntimeError('Mutant escaped: '+name)
print(json.dumps({'results':results},indent=2))
