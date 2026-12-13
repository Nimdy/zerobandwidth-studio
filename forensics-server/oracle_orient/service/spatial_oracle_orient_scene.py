"""Exact reduced candidate grants; full study authority remains in controller."""
import copy
import pathlib
import types
from protocol import digest
from spatial_candidate_scene import build_workload as original_workload, file_record, require, scientific_outputs
from spatial_oracle_orient_contract import descriptor, candidate_descriptor, stage_projection, TRAIN_OUTPUTS, RENDER_OUTPUTS, PREFLIGHT_OUTPUTS, AUTHORITY, LABEL, privileged


def build_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry):
    # Runtime has applied only the frozen per-stage geometry grant. Reconstruct
    # the original base tool for strict controller descriptor validation.
    base_tool=copy.deepcopy(tool);d=tool['oracleOrient'];binding=runner.request['parameters']['oracleOrient']
    base_tool['readFiles']=[r for r in base_tool['readFiles'] if r['path']!=d['geometryProjection']['path']]
    descriptor(base_tool,verify=True)
    standard=scientific_outputs(runner.request['analyzer']['id'],runner.request['parameters'])
    extras=TRAIN_OUTPUTS if binding['stage']=='train' else RENDER_OUTPUTS
    require([p.name for p in write]==[*standard,*extras],'Oracle output closure differs')
    standard_spec=copy.deepcopy(spec);standard_spec['writeFiles']=[str(p) for p in write[:len(standard)]]
    request=copy.deepcopy(runner.request)
    if binding['stage']=='train':
        r=d['trainingProjection'];require(r['sha256'] not in {i['sha256'] for i in request['inputs']},'Projection aliases image')
        request['inputs'].append({'sha256':r['sha256'],'byteLength':r['byteLength']})
    workload=original_workload(types.SimpleNamespace(request=request,directory=runner.directory),standard_spec,tool,argv,input_path,additional_inputs,write[:len(standard)],telemetry)
    for p in write[len(standard):]:require(p.parent==runner.directory,'Oracle output escaped');file_record(p,0,empty=True)
    context=runner.oracle_orient_context
    require(context['oracleOrientDescriptor']==d and context['oracleOrientBinding']==binding,'Oracle workload changed authority')
    workload['schema']='forensic-spatial-oracle-orient-workload/v1'
    workload['outputs'] += [{'path':str(p),'basename':p.name} for p in write[len(standard):]]
    workload['oracleOrient']={'descriptor':candidate_descriptor(d,binding),'admission':copy.deepcopy(context['oracleOrientAdmission']),
                            'binding':copy.deepcopy(binding),'controllerDescriptorSha256':digest(d),'preflight':copy.deepcopy(getattr(runner,'oracle_orient_preflight',None))}
    spec['readFiles']=sorted(set(standard_spec['readFiles'])|{str(p) for p in write[len(standard):]})
    spec['writeFiles']=[str(p) for p in write]+[str(telemetry)]
    require(d['freeze']['path'] not in spec['readFiles'],'Full study freeze entered candidate')
    require((d['geometryProjection']['path'] in spec['readFiles'])==privileged(binding),'Geometry grant does not match exact arm/stage')
    return workload


def analyze_preflight(runner,paths):
    from runtime import read_json
    d=descriptor(runner.inventory.gpu.tool,verify=True);p=stage_projection(d);b=runner.request['parameters']['oracleOrient']
    require(b['stage']=='preflight' and privileged(b),'CPU action is outside exact oracle preflight')
    expected={r['sha256'] for r in p['training']['inputs']}
    require(set(paths)==expected,'Oracle preflight wire inputs changed')
    paths={**paths,d['trainingProjection']['sha256']:d['trainingProjection']['path'],d['geometryProjection']['sha256']:d['geometryProjection']['path']}
    # Stage projection is passed separately, never the full freeze or descriptor.
    request=runner.json_report('oracle-orient-request.json',{'action':'oracle-orient-validate','parameters':runner.request['parameters'],
        'stageProjection':d['stageProjection'],'oracle':d['oracle'],'bootstrap':d['bootstrap']})
    args=[str(request),str(runner.directory)]
    for sha in sorted(paths):args.extend([sha,str(paths[sha])])
    runner.run('oracle_orient',args,str(request),PREFLIGHT_OUTPUTS,max_file_bytes=32*1024**2,
        additional_inputs=[str(paths[sha]) for sha in sorted(paths)])
    for name in PREFLIGHT_OUTPUTS:runner.output_roles[name]='analysis-report'
    report=read_json(runner.directory/'oracle-orient-preflight.json',1024**2)
    require(report.get('success') is True and report.get('trainingPerformed') is False and report.get('oracleAuthority')==AUTHORITY,'Oracle preflight report is incomplete')
    return [{'id':'oracle-orient-validate','kind':'observation','name':'Oracle initializer validation','value':'complete','unit':None,
       'method':report['schema'],'scope':{'report':'oracle-orient-preflight.json','claim':LABEL,'assumptions':['Privileged synthetic geometry; no production initialization qualification.']},
       'supportingEvidence':[],'contradictingEvidence':[],'limitations':report.get('limitations',[LABEL])}],report.get('limitations',[LABEL])
