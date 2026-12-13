"""CPU-only exact source assembly; never installs or starts a service."""
import argparse
import hashlib
import json
import pathlib

OVERLAYS = ('protocol.py','runtime.py','server.py','spatial_gpu_runtime.py','spatial_adapter.py',
            'spatial_candidate_driver.py','candidate/cuda_workload.py','spatial_d3_contract.py',
            'spatial_d3_scene.py','spatial_d3_cpu.py')


def sha(raw): return hashlib.sha256(raw).hexdigest()


def prepare(baseline, manifest, output, science=None):
    baseline = pathlib.Path(baseline).resolve(); manifest = pathlib.Path(manifest).resolve()
    output = pathlib.Path(output).absolute(); here = pathlib.Path(__file__).resolve().parent
    source_root = here.parent
    if output.exists() or output.is_symlink() or source_root in output.resolve().parents or baseline in output.resolve().parents:
        raise ValueError('Output must be a new private directory outside source trees')
    pins = json.loads(manifest.read_bytes())
    selected = {r['path'].removeprefix('forensics-server/'):r for r in pins
                if r['path'].startswith('forensics-server/') and (baseline/r['path']).is_file()}
    actual = {str(p.relative_to(baseline/'forensics-server')) for p in (baseline/'forensics-server').rglob('*') if p.is_file()}
    if set(selected) != actual: raise ValueError('Frozen baseline source membership differs')
    files = {}; provenance = {}
    for name, rec in sorted(selected.items()):
        path = baseline/rec['path']
        if path.is_symlink(): raise ValueError('Frozen source is a symlink')
        raw = path.read_bytes()
        if sha(raw) != rec['sha256'] or len(raw) != rec['byteLength']: raise ValueError('Frozen source bytes differ: '+name)
        files[name] = raw; provenance[name] = {'origin':'baseline','source':rec['path'],'sha256':sha(raw),'byteLength':len(raw)}
    actual_overlays = {str(p.relative_to(here/'service')) for p in (here/'service').rglob('*.py') if 'tests' not in p.relative_to(here/'service').parts}
    if actual_overlays != set(OVERLAYS): raise ValueError('D3 overlay allowlist differs')
    for name in OVERLAYS:
        path = here/'service'/name
        if path.is_symlink(): raise ValueError('Overlay source is a symlink')
        raw = path.read_bytes(); files[name] = raw
        provenance[name] = {'origin':'d3-overlay','source':str(path),'sha256':sha(raw),'byteLength':len(raw),'baselineSha256':selected.get(name,{}).get('sha256')}
    path = pathlib.Path(science) if science else here/'science/duration.py'
    if path.is_symlink(): raise ValueError('D3 science source is a symlink')
    raw = path.read_bytes(); files['spatial_d3.py'] = raw
    provenance['spatial_d3.py'] = {'origin':'d3-science','source':str(path),'sha256':sha(raw),'byteLength':len(raw)}
    output.mkdir(parents=True,mode=0o700)
    for name, raw in sorted(files.items()):
        path = output/name; path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        with path.open('xb') as stream: stream.write(raw)
    implementation = {name:sha(raw) for name,raw in files.items() if '/' not in name and name.endswith('.py')}
    implementation.update({name:sha(raw) for name,raw in files.items() if name.startswith('candidate/') and name.endswith('.py')})
    result = {'schema':'forensic-d3-service-source-assembly/v1','baselineManifestSha256':sha(manifest.read_bytes()),
              'output':str(output),'overlays':list(OVERLAYS),'files':provenance,
              'implementationSources':dict(sorted(implementation.items())),
              'implementationSha256':sha(json.dumps(implementation,sort_keys=True,separators=(',',':')).encode()),
              'capsuleRetargeting':{'spatialGpuScript':'spatial_gpu_child.py','spatialCpuScript':'spatial_d3_cpu.py',
                'oracle':'spatial_d3.py','transport':'spatial_d3_contract.py','candidateOverlay':'candidate/cuda_workload.py',
                'preserve':'Original installed Python/runtime/libraries/production and diagnostic extensions; retarget only exact source records, rehash candidate bundle and both capsule identities.'}}
    (output/'D3_SOURCE_INVENTORY.json').write_text(json.dumps(result,indent=2,sort_keys=True)+'\n')
    return result


if __name__ == '__main__':
    p=argparse.ArgumentParser();p.add_argument('--baseline',required=True);p.add_argument('--manifest',required=True);p.add_argument('--output',required=True)
    args=p.parse_args();r=prepare(args.baseline,args.manifest,args.output)
    print(json.dumps({'output':r['output'],'implementationSha256':r['implementationSha256'],'files':len(r['files'])}))
