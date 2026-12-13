"""Additive D1c scene grants; the standard adapter and scientific child stay frozen."""
import copy
import pathlib

from spatial_candidate_scene import build_workload as original_workload, file_record, require, scientific_outputs
from spatial_d1c_probe import descriptor, read_scope

SCHEMA = 'forensic-spatial-d1c-workload/v1'
OUTPUTS = ('d1c-trajectory.jsonl',*(f'd1c-diagnostics-{i}.npz' for i in range(4)),'d1c-training.json')


def build_workload(runner, spec, tool, argv, input_path, additional_inputs, write, telemetry):
    d = descriptor(tool,verify=True); scope = read_scope(d)
    require(d['phase'] in ('atomic','deterministic'), 'D1c scene has no controlled mode')
    action = runner.request['analyzer']['id']
    standard = scientific_outputs(action,runner.request['parameters'])
    extras = list(OUTPUTS) if action == 'gaussian-train' else []
    require([p.name for p in write] == [*standard,*extras], 'D1c declared outputs differ')
    standard_spec = copy.deepcopy(spec); standard_spec['writeFiles'] = [str(p) for p in write[:len(standard)]]
    workload = original_workload(runner,standard_spec,tool,argv,input_path,additional_inputs,write[:len(standard)],telemetry)
    for p in write[len(standard):]:
        require(pathlib.Path(p).parent == runner.directory, 'D1c output escaped attempt directory')
        file_record(p,0,empty=True)
    workload['schema'] = SCHEMA
    workload['outputs'] += [{'path':str(p),'basename':p.name} for p in write[len(standard):]]
    workload['d1c'] = {'descriptor':copy.deepcopy(d),'scope':scope,'admission':copy.deepcopy(runner.inventory.gpu.d1c_admission)}
    spec['readFiles'] = sorted(set(standard_spec['readFiles']) | {str(p) for p in write[len(standard):]})
    spec['writeFiles'] = [str(p) for p in write] + [str(telemetry)]
    return workload
