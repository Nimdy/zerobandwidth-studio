"""Topology exact generated-file grants over the unchanged scene boundary."""
import copy
import types
from spatial_candidate_scene import build_workload as original_workload, file_record, require, scientific_outputs
from spatial_topology_contract import descriptor, TRAIN_OUTPUTS, RENDER_OUTPUTS


def build_workload(runner, spec, tool, argv, input_path, additional_inputs, write, telemetry):
    d = descriptor(tool, verify=True); action = runner.request['analyzer']['id']
    standard = scientific_outputs(action, runner.request['parameters'])
    extras = TRAIN_OUTPUTS if action == 'gaussian-train' else RENDER_OUTPUTS
    require([p.name for p in write] == [*standard,*extras], 'Topology scientific output closure differs')
    standard_spec = copy.deepcopy(spec)
    standard_spec['writeFiles'] = [str(p) for p in write[:len(standard)]]
    # The only extra computational input is a capsule-bound train-only metadata
    # projection. It is explicitly distinguished from adopted wire artifacts.
    request = copy.deepcopy(runner.request)
    if action == 'gaussian-train':
        projection = d['trainingProjection']
        require(projection['sha256'] not in {r['sha256'] for r in request['inputs']}, 'Topology projection aliases an observation')
        request['inputs'].append({'sha256':projection['sha256'],'byteLength':projection['byteLength']})
    proxy = types.SimpleNamespace(request=request,directory=runner.directory)
    workload = original_workload(proxy,standard_spec,tool,argv,input_path,additional_inputs,write[:len(standard)],telemetry)
    for p in write[len(standard):]:
        require(p.parent == runner.directory, 'Topology output escaped attempt directory'); file_record(p,0,empty=True)
    workload['schema'] = 'forensic-spatial-topology-workload/v1'
    workload['outputs'] += [{'path':str(p),'basename':p.name} for p in write[len(standard):]]
    context = runner.topology_context
    require(context['topologyDescriptor'] == d and context['topologyBinding'] == runner.request['parameters']['topology'], 'Topology workload lost launch authority')
    workload['topology'] = {key:copy.deepcopy(context['topology'+key[0].upper()+key[1:]]) for key in ('descriptor','freeze','admission','binding')}
    spec['readFiles'] = sorted(set(standard_spec['readFiles']) | {str(p) for p in write[len(standard):]})
    spec['writeFiles'] = [str(p) for p in write] + [str(telemetry)]
    return workload
