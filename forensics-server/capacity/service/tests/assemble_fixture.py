"""Assemble source-only isolated CPU test tree; no private media or runtime data."""
import hashlib
import importlib.util
import json
import pathlib
import sys

here=pathlib.Path(__file__).resolve()
spec=importlib.util.spec_from_file_location('capacity_prepare_tree',here.parents[2]/'prepare_tree.py')
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)


def assemble(directory):
    root=pathlib.Path(directory).resolve();root.mkdir(parents=True,exist_ok=True)
    baseline=root/'baseline';source=here.parents[3];pins=[]
    for p in sorted(source.rglob('*')):
        relative=p.relative_to(source)
        if 'capacity' in relative.parts or '__pycache__' in relative.parts or p.suffix not in ('.py','.json','.sh','.cu','.md') or not p.is_file():continue
        if p.is_symlink():raise ValueError('Source symlink refused')
        raw=p.read_bytes();name='forensics-server/'+str(relative);out=baseline/name
        out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(raw)
        pins.append({'path':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)})
    manifest=root/'baseline-files.json';manifest.write_text(json.dumps(pins))
    return builder.prepare(baseline,manifest,root/'tree')


if __name__=='__main__':
    result=assemble(sys.argv[1]);print(json.dumps({'output':result['output']}))
