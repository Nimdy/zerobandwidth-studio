"""Topology metadata boundary around the byte-frozen CPU measurement functions.

Numerical evaluation/localization/consistency code is unchanged. Only authority
metadata is projected on read/write; no adapted legacy object is serialized.
"""
import copy
import importlib.util
import pathlib
import sys
import types

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('spatial_topology_output_adapter', HERE/'adapters/spatial_cpu_output.py')
output_adapter = importlib.util.module_from_spec(spec); spec.loader.exec_module(output_adapter)
child = output_adapter.load_child()
SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
LIMITATIONS = ['Cameras are the admitted controlled generator ground truth, not an F4 estimate.',
               'Reconstruction depth supplies conditional residual association, not independently validated geometry.',
               'The original seven/one/four observation split and numerical metric definitions remain fixed.',
               'Topology tests one frozen count-neutral allocation policy; this report is not a quality qualification.']
SCHEMAS = {'forensic-spatial-evaluation/v1':'forensic-spatial-topology-evaluation/v1',
           'forensic-scene-consistency/v1':'forensic-spatial-topology-consistency/v1',
           'forensic-persistent-residuals/v1':'forensic-spatial-topology-persistent-residuals/v1'}


def run(request, paths, destination):
    params = request['parameters']; binding = params['topology']; freeze = request['topologyFreeze']
    if binding['experimentId'] != freeze['experimentId'] or params['datasetSha256'] != freeze['cameraAuthority']['datasetSha256']:
        raise ValueError('Topology CPU request changed frozen camera authority')
    old_io, old_dataset, old_np, old_image = child.io, child.dataset_tools, child.np, child.Image
    writer = output_adapter.OutputWriter(destination, output_adapter.output_types(request, paths, old_io))
    bounded_io = output_adapter.IoFacade(old_io, writer)
    def parent_binding(value, stage):
        expected = {**binding, 'stage':stage}
        if value.get('cameraAuthority') != freeze['cameraAuthority'] or value.get('topology') != expected:
            raise ValueError('Topology parent authority differs')
    def read(path, *args, **kwargs):
        value = old_io.read_json(path,*args,**kwargs)
        if value.get('schema') == 'forensic-spatial-topology-render/v1':
            parent_binding(value, 'render')
            value = copy.deepcopy(value); value['schema'] = 'forensic-spatial-render/v1'
        if value.get('schema') == 'forensic-spatial-topology-evaluation/v1':
            parent_binding(value, 'evaluate')
            value = copy.deepcopy(value); value['schema'] = 'forensic-spatial-evaluation/v1'
        return value
    def write(path, value, *args, **kwargs):
        value = copy.deepcopy(value)
        if value.get('schema') in SCHEMAS:
            value.update(schema=SCHEMAS[value['schema']],cameraAuthority=freeze['cameraAuthority'],topology=binding)
            value['scope'] = SCOPE
            value['limitations'] = list(LIMITATIONS)
            if 'geometry' in value:
                value['geometry'] = {'status':'conditional','reasons':['Reconstruction depth is not independent geometry evidence.']}
                value['cameras'] = {'status':'conditional','reasons':['Exact admitted GENERATOR_GROUND_TRUTH camera matrices.']}
                value['staticScene'] = {**value['staticScene'],'reasons':['The controlled fixture is static by construction; residuals alone do not establish scene dynamics.']}
        return bounded_io.write_json(path,value,*args,**kwargs)
    class MetadataIo(output_adapter.Delegate):
        read_json = staticmethod(read)
        write_json = staticmethod(write)
    try:
        child.io = MetadataIo(bounded_io)
        child.np = output_adapter.ArrayFacade(old_np, writer)
        child.Image = output_adapter.ImageFacade(old_image, writer)
        child.dataset_tools = types.SimpleNamespace(**{**vars(old_dataset),'SCOPE':SCOPE,'LIMITATIONS':list(LIMITATIONS)})
        clean = {**request,'parameters':{k:v for k,v in params.items() if k != 'topology'}}
        if request['action'] == 'spatial-evaluate': child.evaluate(clean,paths,destination)
        elif request['action'] == 'scene-consistency': child.consistency(clean,paths,destination)
        else: raise ValueError('Topology CPU action differs')
        writer.finish()
    finally: child.io,child.dataset_tools,child.np,child.Image = old_io,old_dataset,old_np,old_image
    return writer.committed


def main():
    request = child.io.read_json(sys.argv[1],4*1024**2)
    pairs = sys.argv[3:]
    if len(pairs)%2: raise ValueError('Topology CPU input map differs')
    run(request,dict(zip(pairs[::2],pairs[1::2])),pathlib.Path(sys.argv[2]))


if __name__ == '__main__': main()
