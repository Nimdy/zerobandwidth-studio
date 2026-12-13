"""CPU-only assembly of a new oracle-orient tree atop exact frozen capacity sources.

No installation, service action or numerical execution occurs here. Every old
source is verified before an explicit overlay allowlist is applied in memory.
"""
import argparse
import hashlib
import json
import pathlib

TRANSPORT = ('protocol.py','runtime.py','server.py','spatial_gpu_runtime.py',
             'spatial_adapter.py','spatial_candidate_driver.py','candidate/cuda_workload.py')
D3_OVERLAYS = (*TRANSPORT,'spatial_d3_contract.py','spatial_d3_scene.py','spatial_d3_cpu.py')
CAPACITY_OVERLAYS = (*TRANSPORT,'spatial_capacity_contract.py','spatial_capacity_scene.py','spatial_capacity_cpu.py')
TOPOLOGY_OVERLAYS = (*TRANSPORT,'spatial_topology_contract.py','spatial_topology_scene.py','spatial_topology_cpu.py')
OVERLAYS = (*TRANSPORT,'spatial_oracle_orient_contract.py','spatial_oracle_orient_scene.py','spatial_oracle_orient_cpu.py')


def sha(raw): return hashlib.sha256(raw).hexdigest()


def prepare(baseline, manifest, output, science=None):
    baseline=pathlib.Path(baseline).resolve(); manifest=pathlib.Path(manifest).resolve()
    output=pathlib.Path(output).absolute(); here=pathlib.Path(__file__).resolve().parent
    if output.exists() or output.is_symlink() or here.parent in output.resolve().parents or baseline in output.resolve().parents:
        raise ValueError('Output must be a new private directory outside source trees')
    pins=json.loads(manifest.read_bytes())
    selected={r['path'].removeprefix('forensics-server/'):r for r in pins if r['path'].startswith('forensics-server/')}
    actual={str(p.relative_to(baseline/'forensics-server')) for p in (baseline/'forensics-server').rglob('*') if p.is_file()}
    if set(selected)!=actual: raise ValueError('Frozen baseline source membership differs')
    files={};provenance={};checked={}
    for name,rec in sorted(selected.items()):
        path=baseline/rec['path']
        if path.is_symlink(): raise ValueError('Frozen source is a symlink')
        raw=path.read_bytes()
        if (sha(raw),len(raw))!=(rec['sha256'],rec['byteLength']): raise ValueError('Frozen source bytes differ: '+name)
        checked[name]=raw
        if name.split('/')[0] in ('d3','capacity','topology','oracle_init','oracle_scale','oracle_orient'): continue
        files[name]=raw;provenance[name]={'origin':'baseline','source':rec['path'],'sha256':sha(raw),'byteLength':len(raw)}
    # Reconstruct the already-frozen D3 serving tree, retaining its readers and
    # scientific wrapper. These bytes come only from the verified baseline.
    for name in D3_OVERLAYS:
        source='d3/service/'+name;raw=checked[source];files[name]=raw
        provenance[name]={'origin':'frozen-d3-overlay','source':source,'sha256':sha(raw),'byteLength':len(raw)}
    raw=checked['d3/science/duration.py'];files['spatial_d3.py']=raw
    provenance['spatial_d3.py']={'origin':'frozen-d3-science','source':'d3/science/duration.py','sha256':sha(raw),'byteLength':len(raw)}
    for name in CAPACITY_OVERLAYS:
        source='capacity/service/'+name;raw=checked[source];files[name]=raw
        provenance[name]={'origin':'frozen-capacity-overlay','source':source,'sha256':sha(raw),'byteLength':len(raw)}
    raw=checked['capacity/science/capacity.py'];files['spatial_capacity.py']=raw
    provenance['spatial_capacity.py']={'origin':'frozen-capacity-science','source':'capacity/science/capacity.py','sha256':sha(raw),'byteLength':len(raw)}
    for name in TOPOLOGY_OVERLAYS:
        source='topology/service/'+name;raw=checked[source];files[name]=raw
        provenance[name]={'origin':'frozen-topology-overlay','source':source,'sha256':sha(raw),'byteLength':len(raw)}
    raw=checked['topology/science/topology.py'];files['spatial_topology.py']=raw
    provenance['spatial_topology.py']={'origin':'frozen-topology-science','source':'topology/science/topology.py','sha256':sha(raw),'byteLength':len(raw)}
    actual_overlays={str(p.relative_to(here/'service')) for p in (here/'service').rglob('*.py') if 'tests' not in p.relative_to(here/'service').parts}
    if actual_overlays!=set(OVERLAYS): raise ValueError('Oracle orient overlay allowlist differs')
    for name in OVERLAYS:
        path=here/'service'/name
        if path.is_symlink(): raise ValueError('Overlay source is a symlink')
        raw=path.read_bytes();parent=files.get(name);files[name]=raw
        provenance[name]={'origin':'oracle-orient-overlay','source':str(path),'sha256':sha(raw),'byteLength':len(raw),'parentSha256':sha(parent) if parent is not None else None}
    path=pathlib.Path(science) if science else here/'science/oracle_orient.py'
    if path.is_symlink(): raise ValueError('Oracle orient science source is a symlink')
    raw=path.read_bytes();files['spatial_oracle_orient.py']=raw
    provenance['spatial_oracle_orient.py']={'origin':'oracle-orient-science','source':str(path),'sha256':sha(raw),'byteLength':len(raw)}
    geometry=here/'science/oracle_geometry.py';raw=geometry.read_bytes();files['spatial_oracle_geometry.py']=raw
    provenance['spatial_oracle_geometry.py']={'origin':'oracle-orient-science','source':str(geometry),'sha256':sha(raw),'byteLength':len(raw)}
    output.mkdir(parents=True,mode=0o700)
    for name,raw in sorted(files.items()):
        path=output/name;path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        with path.open('xb') as stream:stream.write(raw)
    implementation={name:sha(raw) for name,raw in files.items() if '/' not in name and name.endswith('.py') or name.startswith('candidate/') and name.endswith('.py')}
    result={'schema':'forensic-oracle-orient-service-source-assembly/v1','baselineManifestSha256':sha(manifest.read_bytes()),
            'output':str(output),'overlays':list(OVERLAYS),'files':provenance,
            'implementationSources':dict(sorted(implementation.items())),
            'implementationSha256':sha(json.dumps(implementation,sort_keys=True,separators=(',',':')).encode()),
            'capsuleRetargeting':{'spatialGpuScript':'spatial_gpu_child.py','spatialCpuScript':'spatial_oracle_orient_cpu.py',
              'oracle':'spatial_oracle_orient.py','transport':'spatial_oracle_orient_contract.py','candidateOverlay':'candidate/cuda_workload.py',
              'diagnosticModule':'spatial_capacity_native',
              'preserve':'Installed runtime, numerical child, production gsplat, old D3/capacity trees/capsules/native and authority files remain unchanged.'}}
    (output/'ORACLE_ORIENT_SOURCE_INVENTORY.json').write_text(json.dumps(result,indent=2,sort_keys=True)+'\n')
    return result


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--baseline',required=True);p.add_argument('--manifest',required=True);p.add_argument('--output',required=True)
    a=p.parse_args();r=prepare(a.baseline,a.manifest,a.output)
    print(json.dumps({'output':r['output'],'implementationSha256':r['implementationSha256'],'files':len(r['files'])}))
