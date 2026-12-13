"""Assemble source-only isolated CPU test tree; no private media or runtime data."""
import hashlib
import importlib.util
import json
import pathlib
import sys

here=pathlib.Path(__file__).resolve()
spec=importlib.util.spec_from_file_location('oracle_init_prepare_tree',here.parents[2]/'prepare_tree.py')
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)
HISTORICAL_CHILD = here.parents[4]/'tests/fixtures/forensics/oracle-init-spatial-gpu-child.py'
HISTORICAL_CHILD_SHA256 = 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5'


def assemble(directory):
    root=pathlib.Path(directory).resolve();root.mkdir(parents=True,exist_ok=True)
    baseline=root/'baseline';source=here.parents[3];pins=[]
    for p in sorted(source.rglob('*')):
        relative=p.relative_to(source)
        if 'oracle_init' in relative.parts or '__pycache__' in relative.parts or p.suffix not in ('.py','.json','.sh','.cu','.md') or not p.is_file():continue
        if p.is_symlink():raise ValueError('Source symlink refused')
        raw=p.read_bytes()
        if str(relative)=='spatial_gpu_child.py':
            # This historical Oracle contract retains its exact numerical child;
            # later production child revisions cannot replace its fixture bytes.
            raw=HISTORICAL_CHILD.read_bytes()
            if hashlib.sha256(raw).hexdigest()!=HISTORICAL_CHILD_SHA256:raise ValueError('Historical Oracle fixture child hash differs')
        name='forensics-server/'+str(relative);out=baseline/name
        out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(raw)
        pins.append({'path':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)})
    manifest=root/'baseline-files.json';manifest.write_text(json.dumps(pins))
    return builder.prepare(baseline,manifest,root/'tree')


if __name__=='__main__':
    result=assemble(sys.argv[1]);print(json.dumps({'output':result['output']}))
