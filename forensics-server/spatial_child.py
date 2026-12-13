"""CPU dataset/evaluation/consistency, isolated with the existing F4 CPU profile."""
import importlib.util
import pathlib
import sys

HERE=pathlib.Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'));loaded=importlib.util.module_from_spec(spec);sys.modules[name]=loaded;spec.loader.exec_module(loaded);return loaded

io=module('spatial_io');dataset_tools=module('spatial_dataset');science=module('spatial_math')
import numpy as np
from PIL import Image


def evaluate(request,paths,destination):
    params=request['parameters'];render=io.read_json(paths[params['renderSha256']]);policy=params['policy']
    if render['schema']!='forensic-spatial-render/v1' or render['datasetSha256']!=params['datasetSha256'] or render['label']!='reconstructed-synthesized-view':raise ValueError('Prediction identity differs from frozen evaluation')
    if policy!={'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4}:raise ValueError('Unknown spatial metric policy')
    targets={target['frameId']:target for target in params['targets']};views=[]
    if len(targets)!=len(params['targets']) or set(targets)!={v['frameId'] for v in render['views']} or any(v['split']=='counterfactual' for v in render['views']):raise ValueError('Evaluation requires exact observed target identities; counterfactuals have no observed truth')
    for i,view in enumerate(render['views']):
        target=targets[view['frameId']];w,h=view['width'],view['height']
        source=io.image_rgb(paths[target['targetSha256']],w,h);prediction=io.image_rgb(paths[view['rgb']['sha256']],w,h)
        layers=io.load_arrays(paths[view['layers']['sha256']])
        if set(layers)!={'alpha','depth'} or any(a.dtype!=np.float32 or a.shape!=(h,w) for a in layers.values()):raise ValueError('Render layers disagree with exact view dimensions/types')
        result,residual,included=science.measure_images(source,prediction,target['masks'],policy['regionGrid'])
        localization=science.localize_residual(view['camera'],residual,included,layers['depth'],layers['alpha'],render['localizationCellSize'])
        prefix=f'view-{i:03d}';residual_path=destination/(prefix+'-residual.png');mask_path=destination/(prefix+'-mask.png');values_path=destination/(prefix+'-residual.npz');local_path=destination/(prefix+'-localization.json')
        # Heatmap uses fixed full unit range. Numeric residual is retained without
        # visualization quantization, so dark means small rather than autoscaled.
        heat=np.zeros((h,w,3),np.uint8);heat[:,:,0]=np.rint(np.clip(residual,0,1)*255).astype(np.uint8)
        Image.fromarray(heat).save(residual_path);Image.fromarray((included*255).astype(np.uint8)).save(mask_path)
        np.savez_compressed(values_path,residual=residual.astype(np.float32));io.write_json(local_path,localization)
        views.append({'frameId':view['frameId'],'split':view['split'],'targetSha256':target['targetSha256'],'predictionSha256':view['rgb']['sha256'],'width':w,'height':h,'metrics':{key:result[key] for key in ('unmasked','included','excluded')},'regions':result['regions'],'residual':io.blob(residual_path,'image/png'),'mask':io.blob(mask_path,'image/png'),'residualValues':io.blob(values_path,'application/x-npz'),'localization':io.blob(local_path,'application/json')})
    output={'schema':'forensic-spatial-evaluation/v1','datasetSha256':params['datasetSha256'],'renderSha256':params['renderSha256'],'stateSha256':render['stateSha256'],'scope':dataset_tools.SCOPE,'policy':policy,'metricDefinitions':science.METRIC_SPEC,'datasetCounts':params['datasetCounts'],'gaussianCount':render['gaussianCount'],'localizationCellSize':render['localizationCellSize'],'views':views,'limitations':list(dataset_tools.LIMITATIONS)+['Measurements compare encoded display RGB proxies, not native radiometric measurements.','Residual heatmaps use fixed red intensity0..255 for residual0..1; raw float32 residuals are separately retained.','Unsupported coverage remains in the included image error; only declared masks remove pixels.','Expected render depth supplies conditional spatial associations and is not independent geometry.']}
    io.write_json(destination/'evaluation.json',output)


def consistency(request,paths,destination):
    params=request['parameters'];reports=[io.read_json(paths[sha]) for sha in params['evaluationSha256s']]
    if not reports or any(r['schema']!='forensic-spatial-evaluation/v1' or r['datasetSha256']!=params['datasetSha256'] or r['scope']!=dataset_tools.SCOPE for r in reports):raise ValueError('Scene comparison requires exact same frozen dataset/scope')
    counts=reports[0]['datasetCounts'];cell_size=reports[0]['localizationCellSize']
    if any(r['datasetCounts']!=counts or r['localizationCellSize']!=cell_size or r['metricDefinitions']!=reports[0]['metricDefinitions'] for r in reports):raise ValueError('Scene comparison changes frozen measurement/cell contracts')
    views=[];states={};regions={};failed=[];low_coverage=0;included_count=0
    for report in reports:
        state=report['stateSha256'];states.setdefault(state,{'gaussianCount':report['gaussianCount'],'heldOut':{}})
        for view in report['views']:
            key=(state,view['frameId'])
            if any(x['stateSha256']==state and x['frameId']==view['frameId'] for x in views):raise ValueError('Repeated same-state/view evaluation is not independent evidence')
            summary={'stateSha256':state,'frameId':view['frameId'],'split':view['split'],'metrics':view['metrics']['included']};views.append(summary)
            if view['metrics']['included']['status']!='measured':failed.append({'stateSha256':state,'frameId':view['frameId'],'reason':view['metrics']['included']['reason']})
            if view['split']!='held-out':continue
            states[state]['heldOut'][view['frameId']]=view['metrics']['included']
            localized=io.read_json(paths[view['localization']['sha256']]);low_coverage+=localized['lowCoveragePixels'];included_count+=localized['includedPixels']
            if localized['cellSizeRelativeUnits']!=cell_size:raise ValueError('Localization scale changes within one scene')
            for cell in localized['cells']:
                region=regions.setdefault((state,tuple(cell['key'])),{'stateSha256':state,'key':cell['key'],'center':cell['center'],'views':[]})
                region['views'].append({'frameId':view['frameId'],'pixelCount':cell['count'],'residualMean':cell['residualMean'],'residualMax':cell['residualMax']})
    persistent=[region for region in regions.values() if len(region['views'])>=2]
    if len(persistent)>20000:raise ValueError('Persistent region report exceeds20000 cells; no hidden truncation')
    persistent.sort(key=lambda r:(r['stateSha256'],r['key']))
    localization={'schema':'forensic-persistent-residuals/v1','datasetSha256':params['datasetSha256'],'method':'model-depth-voxel-association/v1','threshold':science.METRIC_SPEC['highResidualThreshold'],'minimumDistinctHeldOutViews':2,'cellSizeRelativeUnits':cell_size,'regions':persistent,'limitations':['These are hypotheses associated through reconstructed expected depth, not independent 3D material classifications.','Association support reports exact distinct view counts. Repeated runs of the same view never increase a spatial observation count.']}
    io.write_json(destination/'persistent-residuals.json',localization)
    held=[v for v in views if v['split']=='held-out' and v['metrics']['status']=='measured'];measured=bool(held)
    model_ids=sorted(states);paired=set.intersection(*(set(states[s]['heldOut']) for s in model_ids)) if model_ids else set();comparison=[]
    for fid in sorted(paired):
        rows=[states[s]['heldOut'][fid] for s in model_ids]
        if any(row['status']!='measured' for row in rows):continue
        psnr=[r['psnrDb'] for r in rows if r['psnrDb'] is not None];ssim=[r['ssim'] for r in rows if r['ssim'] is not None];mae=[r['mae'] for r in rows]
        comparison.append({'frameId':fid,'psnrRangeDb':max(psnr)-min(psnr) if len(psnr)==len(rows) else None,'ssimRange':max(ssim)-min(ssim) if len(ssim)==len(rows) else None,'maeRange':max(mae)-min(mae)})
    # This is descriptive sensitivity, not automatic repeatability certification:
    # source state IDs do not by themselves establish identical seeds or recipes.
    sensitivity={'status':'descriptive' if len(states)>1 and comparison else 'unknown','stateCount':len(states),'pairedHeldOutComparisons':comparison,'splitSensitivity':'unknown: this report holds one exact dataset/split fixed; compare separately frozen datasets in the qualification study','initializationSensitivity':'unattributed: inspect sealed training policies and initialization hashes before treating state differences as an initialization experiment','numericalRepeatability':'not certified here; qualification must predeclare tolerances and matched training policies'}
    report={'schema':'forensic-scene-consistency/v1','datasetSha256':params['datasetSha256'],'evaluationSha256s':params['evaluationSha256s'],'scope':dataset_tools.SCOPE,
        'appearance':{'status':'measured' if measured else 'unknown','reasons':['Camera-aligned held-out display residuals retained per view and region.'] if measured else ['No usable held-out image measurements.']},
        'geometry':{'status':'conditional','reasons':['F4 remains geometric authority; successful Gaussian appearance fit does not validate depth.']},
        'cameras':{'status':'conditional','reasons':['Exact fixed F4 cameras; recovery can involve every source view.']},
        'staticScene':{'status':'not-established' if measured else 'unknown','reasons':['Residual causes are not uniquely identified. Dynamic content, view-dependent materials, occlusion boundaries, illumination changes and model limits remain competing explanations.']},
        'observations':{'datasetCounts':counts,'evaluatedViewCount':len(views),'heldOutViewCount':len(held),'failedViews':failed,'views':views,'gaussianCounts':[{'stateSha256':s,'count':states[s]['gaussianCount']} for s in model_ids],'unsupportedIncludedPixels':low_coverage,'includedPixels':included_count,'persistentRegionCount':len(persistent),'persistentResiduals':io.blob(destination/'persistent-residuals.json','application/json'),'sensitivity':sensitivity,'dynamicRegionContamination':{'status':'unknown','reason':'No qualified automatic motion segmentation; analyst exclusion masks and residual evidence are retained.'},'viewDependentAppearance':{'status':'unknown','reason':'SH0 is view independent; material and illumination effects are not separated.'},'occlusionBoundaryErrors':{'status':'unknown','reason':'Alpha/depth and localized errors are available; independent boundary truth is unavailable.'}},
        'limitations':list(dataset_tools.LIMITATIONS)+['No global authenticity score or production asset promotion.','A poor static fit does not establish dynamic content; a coherent synthetic scene can reconstruct well.','Repeatability or split instability requires matched qualification experiments; a single reconstruction cannot establish stability.']}
    io.write_json(destination/'consistency.json',report)


AUTHENTICITY_REASON='F5 is a spatial instrument. It does not classify media as real, fake, or percent-manipulated.'
CLAIM='Fixed-F4-camera conditional appearance only; not geometric or authenticity proof.'
INTERPOLABLE={'in-hull','near-hull'}


def photometric_status_v2(coverage_class,included,supported_fraction):
    if coverage_class in ('extra-arc','insufficient'):return 'abstain'
    if coverage_class not in INTERPOLABLE:raise ValueError('Unknown coverage class')
    if included.get('status')!='measured' or included.get('ssim') is None or included.get('mae') is None or included.get('highResidualFraction') is None:return 'abstain'
    if included['ssim']<0.40:return 'invalid'
    if included['ssim']>=0.70 and included['mae']<=0.08 and included['highResidualFraction']<=0.25 and supported_fraction>=0.70:return 'valid'
    return 'conditional'


def _mean(values):
    values=[v for v in values if v is not None]
    return None if not values else float(sum(values)/len(values))


def _open_gaussian_tensors(paths,state,count):
    tensor_sha=state.get('tensors',{}).get('sha256')
    if not isinstance(tensor_sha,str) or tensor_sha not in paths:raise ValueError('v2 evaluation Gaussian tensors are missing')
    arrays=io.load_arrays(paths[tensor_sha])
    expected={'positions':(count,3),'scales':(count,3),'rotations':(count,4),'opacities':(count,),'colors':(count,3)}
    if any(key not in arrays for key in expected):raise ValueError('v2 evaluation Gaussian tensors are missing')
    for key,shape in expected.items():
        array=arrays[key]
        if array.dtype!=np.float32 or tuple(array.shape)!=shape or not np.isfinite(array).all():raise ValueError('v2 evaluation Gaussian tensors are non-finite or misshapen')
    return arrays


def evaluate_v2(request,paths,destination):
    params=request['parameters'];render=io.read_json(paths[params['renderSha256']]);policy=params['policy']
    if render['schema']!='forensic-spatial-render/v2' or render['datasetSha256']!=params['datasetSha256'] or render['label']!='reconstructed-synthesized-view':raise ValueError('v2 evaluation requires forensic-spatial-render/v2; v1 render/policy mixing is refused')
    if policy!={'version':'spatial-evaluation-policy/v2','metrics':'rgb-unit-range-v1+geometry-coverage-v2','regionGrid':4}:raise ValueError('Unknown spatial metric policy')
    count=render['gaussianCount']
    if type(count) is not int or not 16<=count<=131072:raise ValueError('v2 gaussianCount outside 16..131072')
    if 'coverageSha256' not in params or params['coverageSha256'] not in paths:raise ValueError('v2 evaluation requires the frozen coverage.json grant')
    if 'trainingSha256' not in params or params['trainingSha256'] not in paths:raise ValueError('v2 evaluation requires the frozen training.json grant')
    coverage=io.read_json(paths[params['coverageSha256']]);training=io.read_json(paths[params['trainingSha256']])
    if coverage.get('schema')!='forensic-spatial-coverage/v2':raise ValueError('v2 evaluation requires forensic-spatial-coverage/v2')
    if training.get('schema')!='forensic-spatial-training/v1' or training.get('datasetSha256')!=params['datasetSha256']:raise ValueError('v2 evaluation training identity differs')
    scope=training.get('scope')
    if scope not in (dataset_tools.SCOPE,dataset_tools.GENERATOR_SCOPE):raise ValueError('Unknown spatial claim scope')
    if render.get('stateSha256') not in paths:raise ValueError('v2 evaluation requires the parent-train Gaussian state')
    state=io.read_json(paths[render['stateSha256']])
    if state.get('schema')!='forensic-gaussian-state/v2' or state.get('count')!=count:raise ValueError('v2 evaluation requires forensic-gaussian-state/v2 tensors')
    arrays=_open_gaussian_tensors(paths,state,count)
    train_frames=training['frames']
    if not isinstance(train_frames,list) or len(train_frames)<3:raise ValueError('v2 evaluation requires at least three TRAIN cameras')
    train_centers=np.array([frame['camera']['center'] for frame in train_frames],np.float64)
    train_cameras=[frame['camera'] for frame in train_frames]
    train_sizes=[(int(frame['width']),int(frame['height'])) for frame in train_frames]
    train_dirs=np.array([science.viewing_direction(frame['camera']) for frame in train_frames],np.float64)
    floater=science.floater_fraction(arrays['positions'],train_centers,coverage['focus'],coverage['sceneScale'])
    multi=science.multi_view_mean_fraction(arrays['positions'],train_cameras,train_sizes)
    needle=science.needle_ray_fraction(arrays['scales'],arrays['rotations'],train_dirs)
    coverage_by_id={row['frameId']:row for row in coverage['perFrame']}
    if len(coverage_by_id)!=len(coverage['perFrame']):raise ValueError('Frozen coverage.json repeats a frame identity')
    insufficient=any(row['coverageClass']=='insufficient' for row in coverage['perFrame'])
    targets={target['frameId']:target for target in params['targets']};views=[];per_view=[]
    if len(targets)!=len(params['targets']) or set(targets)!={v['frameId'] for v in render['views']} or any(v['split']=='counterfactual' for v in render['views']):raise ValueError('Evaluation requires exact observed target identities; counterfactuals have no observed truth')
    for i,view in enumerate(render['views']):
        target=targets[view['frameId']];w,h=view['width'],view['height']
        row=coverage_by_id.get(view['frameId'])
        if row is None or row['split']!=view['split']:raise ValueError('Frozen coverage.json does not contain this evaluation view')
        klass=row['coverageClass']
        source=io.image_rgb(paths[target['targetSha256']],w,h);prediction=io.image_rgb(paths[view['rgb']['sha256']],w,h)
        layers=io.load_arrays(paths[view['layers']['sha256']])
        if set(layers)!={'alpha','depth'} or any(a.dtype!=np.float32 or a.shape!=(h,w) for a in layers.values()):raise ValueError('Render layers disagree with exact view dimensions/types')
        result,residual,included=science.measure_images(source,prediction,target['masks'],policy['regionGrid'])
        localization=science.localize_residual(view['camera'],residual,included,layers['depth'],layers['alpha'],render['localizationCellSize'])
        prefix=f'view-{i:03d}';residual_path=destination/(prefix+'-residual.png');mask_path=destination/(prefix+'-mask.png');values_path=destination/(prefix+'-residual.npz');local_path=destination/(prefix+'-localization.json')
        heat=np.zeros((h,w,3),np.uint8);heat[:,:,0]=np.rint(np.clip(residual,0,1)*255).astype(np.uint8)
        Image.fromarray(heat).save(residual_path);Image.fromarray((included*255).astype(np.uint8)).save(mask_path)
        np.savez_compressed(values_path,residual=residual.astype(np.float32));io.write_json(local_path,localization)
        supported=included&(layers['alpha']>=science.SUPPORT_ALPHA)&(layers['depth']>0)
        supp=science.supported_fraction(layers['alpha'],layers['depth'],included)
        dmean=science.depth_rel_grad_mean(layers['depth'],supported)
        dp80=science.depth_rel_grad_p80_ok(layers['depth'],supported)
        photo=photometric_status_v2(klass,result['included'],supp) if view['split']!='train' else None
        per_view.append({'frameId':view['frameId'],'split':view['split'],'coverageClass':klass,'supportedFraction':supp,'depthRelGradMean':dmean,'depthRelGradP80Ok':dp80,'photometricStatus':photo})
        views.append({'frameId':view['frameId'],'split':view['split'],'targetSha256':target['targetSha256'],'predictionSha256':view['rgb']['sha256'],'width':w,'height':h,'metrics':{key:result[key] for key in ('unmasked','included','excluded')},'regions':result['regions'],'residual':io.blob(residual_path,'image/png'),'mask':io.blob(mask_path,'image/png'),'residualValues':io.blob(values_path,'application/x-npz'),'localization':io.blob(local_path,'application/json'),'coverageClass':klass})
    geometry={'supportedFraction':_mean([row['supportedFraction'] for row in per_view]) or 0.0,'depthRelGradMean':_mean([row['depthRelGradMean'] for row in per_view]) or 0.0,'depthRelGradP80Ok':_mean([row['depthRelGradP80Ok'] for row in per_view]) or 0.0,'floaterFraction':float(floater),'multiViewMeanFraction':float(multi),'needleRayFraction':float(needle),'perView':per_view,'coverageGlobal':'insufficient-parallax' if insufficient else 'ok','elevationDiversity':float(coverage['elevationDiversity']),'baseline':float(coverage['baseline']),'sceneScale':float(coverage['sceneScale']),'staticSceneSupport':'supported'}
    output={'schema':'forensic-spatial-evaluation/v2','datasetSha256':params['datasetSha256'],'renderSha256':params['renderSha256'],'stateSha256':render['stateSha256'],'scope':scope,'policy':policy,'metricDefinitions':science.METRIC_SPEC,'datasetCounts':params['datasetCounts'],'gaussianCount':count,'localizationCellSize':render['localizationCellSize'],'geometryMetrics':geometry,'views':views,'limitations':list(training.get('limitations') or dataset_tools.LIMITATIONS)+['Measurements compare encoded display RGB proxies, not native radiometric measurements.','Residual heatmaps use fixed red intensity0..255 for residual0..1; raw float32 residuals are separately retained.','coverageClass is copied from frozen coverage.json; this stage does not recompute the TRAIN hull.','Geometry metrics use parent-train Gaussian tensors and TRAIN cameras from training.json.','F5 is a spatial instrument and does not classify authenticity.']}
    io.write_json(destination/'evaluation.json',output)


def _geometry_validity_v2(reports,train_views,geometry_rows,scope):
    train_ids={v['frameId'] for v in train_views}
    coverage_global=geometry_rows[0]['coverageGlobal'] if geometry_rows else 'ok'
    elevation=_mean([row['elevationDiversity'] for row in geometry_rows])
    floater=_mean([row['floaterFraction'] for row in geometry_rows])
    multi=_mean([row['multiViewMeanFraction'] for row in geometry_rows])
    needle=_mean([row['needleRayFraction'] for row in geometry_rows])
    supported=_mean([row['supportedFraction'] for row in geometry_rows if row.get('split')=='train'])
    p80=_mean([row['depthRelGradP80Ok'] for row in geometry_rows if row.get('split')=='train'])
    ssim=_mean([v['metrics']['ssim'] for v in train_views if v['metrics']['status']=='measured'])
    nmae=_mean([v['metrics']['mae'] for v in train_views if v['metrics']['status']=='measured'])
    static=all(row.get('staticSceneSupport')=='supported' for row in geometry_rows) if geometry_rows else False
    reasons=[]
    if coverage_global=='insufficient-parallax' or len(train_ids)<3 or not static:
        if coverage_global=='insufficient-parallax':reasons.append('TRAIN baseline/parallax is insufficient.')
        if len(train_ids)<3:reasons.append('Fewer than three TRAIN views were evaluated.')
        if not static:reasons.append('F4 static-scene support is unknown.')
        return {'status':'abstain','field':'unknown','reasons':reasons or ['Geometry abstains.']}
    hard=[]
    if ssim is None or ssim<0.85:hard.append('TRAIN included SSIM is below 0.85.')
    if nmae is None or nmae>0.06:hard.append('TRAIN included nMAE is above 0.06.')
    if supported is None or supported<0.70:hard.append('TRAIN supportedFraction is below 0.70.')
    if p80 is None or p80<0.80:hard.append('TRAIN depthRelGradP80Ok is below 0.80.')
    if floater is None or floater>=0.30:hard.append('floaterFraction is a hard geometry failure.')
    if multi is None or multi<0.50:hard.append('multiViewMeanFraction is below 0.50.')
    if needle is None or needle>=0.20:hard.append('needleRayFraction is a hard geometry failure.')
    field='needles' if needle is not None and needle>=0.20 else 'surfaces'
    if hard:return {'status':'invalid','field':field if 'needleRayFraction' in ''.join(hard) else ('needles' if needle is not None and needle>=0.20 else 'unknown'),'reasons':hard}
    reasons.append('Hard TRAIN geometry bars passed.')
    if scope==dataset_tools.SCOPE:reasons.append('F4 cameras may have been fitted using held-out poses; independent geometry remains conditional.')
    if floater is not None and 0.15<=floater<0.30:reasons.append('floaterFraction is in the conditional band.')
    if elevation is not None and elevation<15:reasons.append('Elevation diversity is insufficient; floor/ceiling claims remain conditional.')
    if scope==dataset_tools.SCOPE or (floater is not None and 0.15<=floater<0.30) or (elevation is not None and elevation<15):
        return {'status':'conditional','field':'surfaces','reasons':reasons}
    return {'status':'valid','field':'surfaces','reasons':reasons}


def _photometric_aggregate_v2(held):
    interpolable=[v for v in held if v.get('coverageClass') in INTERPOLABLE]
    extra=sum(1 for v in held if v.get('coverageClass')=='extra-arc')
    if any(v.get('coverageClass')=='insufficient' for v in held) and not interpolable:
        return {'status':'abstain','aggregate':'insufficient coverage/parallax; extra-arc ignored','reasons':['Photometry abstains because TRAIN coverage is insufficient.']}
    if not interpolable:
        return {'status':'abstain','aggregate':'all-held-out interpolable (in-hull or near-hull) must not be invalid; extra-arc ignored','reasons':['No interpolable held-out views; extra-arc count is '+str(extra)+'.']}
    statuses=[v['photometricStatus'] for v in interpolable]
    if any(s=='invalid' for s in statuses):
        return {'status':'invalid','aggregate':'all-held-out interpolable (in-hull or near-hull) must not be invalid; extra-arc ignored','reasons':['An interpolable held-out view is photometrically invalid. Extra-arc views do not cause this failure.']}
    if all(s=='valid' for s in statuses):
        return {'status':'valid','aggregate':'all-held-out interpolable (in-hull or near-hull) must not be invalid; extra-arc ignored','reasons':['Every interpolable held-out view meets the photometric valid bars.']}
    return {'status':'conditional','aggregate':'all-held-out interpolable (in-hull or near-hull) must not be invalid; extra-arc ignored','reasons':['Interpolable held-out photometry is conditional. Extra-arc views abstain.']}


def _authority_type(scope):
    if scope==dataset_tools.GENERATOR_SCOPE:return 'GENERATOR_GROUND_TRUTH'
    if scope==dataset_tools.SCOPE:return 'F4_SOLVED'
    raise ValueError('Unknown spatial claim scope')


def _write_instrument_finding_v2(destination,params,reports,views,geometry_validity,photometric_validity,coverage_summary):
    finding={'schema':'forensic-spatial-instrument-finding/v2','datasetSha256':params['datasetSha256'],'evaluationSha256s':list(params['evaluationSha256s']),'recipeId':'f5-bounded-3dgs/v2',
        'authenticity':{'status':'ineligible','reason':AUTHENTICITY_REASON},
        'forensicClaimEligibility':{'status':'ineligible'},
        'geometryValidity':geometry_validity,
        'photometricValidity':photometric_validity,
        'coverage':coverage_summary,
        'staticScene':{'status':'not-established','reasons':['Residual causes are not uniquely identified. Dynamic content, view-dependent materials, occlusion boundaries, illumination changes and model limits remain competing explanations.']},
        'cameras':{'status':'conditional','authorityType':_authority_type(reports[0]['scope'])},
        'limitations':list(reports[0].get('limitations') or [])+['F4 cameras may have used all views; appearance holdout is conditional on those poses.','Synthesized RGB is not an observation.','Expected depth is model camera-Z, not independent survey.','No authenticity score, no production asset promotion.',CLAIM]}
    if finding['authenticity']['status']!='ineligible':raise ValueError('F5 authenticity classification is ineligible')
    io.write_json(destination/'instrument-finding.json',finding)
    return finding


def consistency_v2(request,paths,destination):
    params=request['parameters'];reports=[io.read_json(paths[sha]) for sha in params['evaluationSha256s']]
    if not reports or any(r['schema']!='forensic-spatial-evaluation/v2' or r['datasetSha256']!=params['datasetSha256'] for r in reports):raise ValueError('Scene comparison requires forensic-spatial-evaluation/v2 on one frozen dataset')
    scope=reports[0]['scope']
    if any(r['scope']!=scope for r in reports):raise ValueError('Scene comparison mixes claim scopes')
    if params.get('policy')!={'version':'scene-consistency-policy/v2','thresholds':'hierarchy-v2'}:raise ValueError('Unknown consistency policy')
    counts=reports[0]['datasetCounts'];cell_size=reports[0]['localizationCellSize']
    if any(r['datasetCounts']!=counts or r['localizationCellSize']!=cell_size or r['metricDefinitions']!=reports[0]['metricDefinitions'] for r in reports):raise ValueError('Scene comparison changes frozen measurement/cell contracts')
    views=[];states={};regions={};failed=[];low_coverage=0;included_count=0;held_details=[];geometry_rows=[]
    for report in reports:
        state=report['stateSha256'];states.setdefault(state,{'gaussianCount':report['gaussianCount'],'heldOut':{}})
        gm=report['geometryMetrics'];per=gm.get('perView') if isinstance(gm,dict) else None
        per_by={row['frameId']:row for row in per} if isinstance(per,list) else {}
        for view in report['views']:
            key=(state,view['frameId'])
            if any(x['stateSha256']==state and x['frameId']==view['frameId'] for x in views):raise ValueError('Repeated same-state/view evaluation is not independent evidence')
            summary={'stateSha256':state,'frameId':view['frameId'],'split':view['split'],'metrics':view['metrics']['included']};views.append(summary)
            if view['metrics']['included']['status']!='measured':failed.append({'stateSha256':state,'frameId':view['frameId'],'reason':view['metrics']['included']['reason']})
            row=per_by.get(view['frameId'],{})
            klass=view.get('coverageClass') or row.get('coverageClass')
            supp=row.get('supportedFraction')
            if supp is None:supp=gm.get('supportedFraction') if isinstance(gm,dict) else None
            photo=row.get('photometricStatus') if view['split']!='train' else None
            if photo is None and view['split']!='train':photo=photometric_status_v2(klass,view['metrics']['included'],float(supp or 0.0))
            geometry_rows.append({'split':view['split'],'supportedFraction':float(supp or 0.0),'depthRelGradP80Ok':float(row.get('depthRelGradP80Ok') if row.get('depthRelGradP80Ok') is not None else gm.get('depthRelGradP80Ok') or 0.0),'floaterFraction':float(gm.get('floaterFraction') or 0.0),'multiViewMeanFraction':float(gm.get('multiViewMeanFraction') or 0.0),'needleRayFraction':float(gm.get('needleRayFraction') or 0.0),'coverageGlobal':gm.get('coverageGlobal') or 'ok','elevationDiversity':float(gm.get('elevationDiversity') or 0.0),'staticSceneSupport':gm.get('staticSceneSupport') or 'supported'})
            if view['split']=='held-out':
                held_details.append({'frameId':view['frameId'],'split':view['split'],'coverageClass':klass,'photometricStatus':photo,'supportedFraction':float(supp or 0.0),'metrics':view['metrics']['included']})
            if view['split']!='held-out':continue
            states[state]['heldOut'][view['frameId']]=view['metrics']['included']
            localized=io.read_json(paths[view['localization']['sha256']]);low_coverage+=localized['lowCoveragePixels'];included_count+=localized['includedPixels']
            if localized['cellSizeRelativeUnits']!=cell_size:raise ValueError('Localization scale changes within one scene')
            for cell in localized['cells']:
                region=regions.setdefault((state,tuple(cell['key'])),{'stateSha256':state,'key':cell['key'],'center':cell['center'],'views':[]})
                region['views'].append({'frameId':view['frameId'],'pixelCount':cell['count'],'residualMean':cell['residualMean'],'residualMax':cell['residualMax']})
    persistent=[region for region in regions.values() if len(region['views'])>=2]
    if len(persistent)>20000:raise ValueError('Persistent region report exceeds20000 cells; no hidden truncation')
    persistent.sort(key=lambda r:(r['stateSha256'],r['key']))
    localization={'schema':'forensic-persistent-residuals/v1','datasetSha256':params['datasetSha256'],'method':'model-depth-voxel-association/v1','threshold':science.METRIC_SPEC['highResidualThreshold'],'minimumDistinctHeldOutViews':2,'cellSizeRelativeUnits':cell_size,'regions':persistent,'limitations':['These are hypotheses associated through reconstructed expected depth, not independent 3D material classifications.','Association support reports exact distinct view counts. Repeated runs of the same view never increase a spatial observation count.']}
    io.write_json(destination/'persistent-residuals.json',localization)
    held=[v for v in views if v['split']=='held-out' and v['metrics']['status']=='measured'];measured=bool(held)
    model_ids=sorted(states);paired=set.intersection(*(set(states[s]['heldOut']) for s in model_ids)) if model_ids else set();comparison=[]
    for fid in sorted(paired):
        rows=[states[s]['heldOut'][fid] for s in model_ids]
        if any(row['status']!='measured' for row in rows):continue
        psnr=[r['psnrDb'] for r in rows if r['psnrDb'] is not None];ssim=[r['ssim'] for r in rows if r['ssim'] is not None];mae=[r['mae'] for r in rows]
        comparison.append({'frameId':fid,'psnrRangeDb':max(psnr)-min(psnr) if len(psnr)==len(rows) else None,'ssimRange':max(ssim)-min(ssim) if len(ssim)==len(rows) else None,'maeRange':max(mae)-min(mae)})
    sensitivity={'status':'descriptive' if len(states)>1 and comparison else 'unknown','stateCount':len(states),'pairedHeldOutComparisons':comparison,'splitSensitivity':'unknown: this report holds one exact dataset/split fixed; compare separately frozen datasets in the qualification study','initializationSensitivity':'unattributed: inspect sealed training policies and initialization hashes before treating state differences as an initialization experiment','numericalRepeatability':'not certified here; qualification must predeclare tolerances and matched training policies'}
    report={'schema':'forensic-scene-consistency/v1','datasetSha256':params['datasetSha256'],'evaluationSha256s':params['evaluationSha256s'],'scope':scope,
        'appearance':{'status':'measured' if measured else 'unknown','reasons':['Camera-aligned held-out display residuals retained per view and region.'] if measured else ['No usable held-out image measurements.']},
        'geometry':{'status':'conditional','reasons':['Gaussian appearance fit does not independently validate depth; geometry validity lives on the instrument finding.']},
        'cameras':{'status':'conditional','reasons':['Camera authority remains conditional on the frozen training scope.']},
        'staticScene':{'status':'not-established' if measured else 'unknown','reasons':['Residual causes are not uniquely identified. Dynamic content, view-dependent materials, occlusion boundaries, illumination changes and model limits remain competing explanations.']},
        'observations':{'datasetCounts':counts,'evaluatedViewCount':len(views),'heldOutViewCount':len(held),'failedViews':failed,'views':views,'gaussianCounts':[{'stateSha256':s,'count':states[s]['gaussianCount']} for s in model_ids],'unsupportedIncludedPixels':low_coverage,'includedPixels':included_count,'persistentRegionCount':len(persistent),'persistentResiduals':io.blob(destination/'persistent-residuals.json','application/json'),'sensitivity':sensitivity,'dynamicRegionContamination':{'status':'unknown','reason':'No qualified automatic motion segmentation; analyst exclusion masks and residual evidence are retained.'},'viewDependentAppearance':{'status':'unknown','reason':'SH0 is view independent; material and illumination effects are not separated.'},'occlusionBoundaryErrors':{'status':'unknown','reason':'Alpha/depth and localized errors are available; independent boundary truth is unavailable.'}},
        'limitations':list(reports[0].get('limitations') or dataset_tools.LIMITATIONS)+['No global authenticity score or production asset promotion.','A poor static fit does not establish dynamic content; a coherent synthetic scene can reconstruct well.','Repeatability or split instability requires matched qualification experiments; a single reconstruction cannot establish stability.',CLAIM]}
    io.write_json(destination/'consistency.json',report)
    train_views=[v for v in views if v['split']=='train']
    geometry_validity=_geometry_validity_v2(reports,train_views,geometry_rows,scope)
    photometric_validity=_photometric_aggregate_v2(held_details)
    classes={}
    for report in reports:
        for row in report.get('geometryMetrics',{}).get('perView',[]):
            if isinstance(row,dict) and row.get('frameId'):classes[row['frameId']]=row.get('coverageClass')
    in_hull=sum(1 for c in classes.values() if c=='in-hull');near=sum(1 for c in classes.values() if c=='near-hull');extra=sum(1 for c in classes.values() if c=='extra-arc')
    global_cov=geometry_rows[0]['coverageGlobal'] if geometry_rows else 'ok'
    elevation=geometry_rows[0]['elevationDiversity'] if geometry_rows else 0.0
    coverage_summary={'global':global_cov,'elevationDiversity':'insufficient' if elevation<15 else 'sufficient','trainSupport':'insufficient' if global_cov=='insufficient-parallax' or len({v['frameId'] for v in train_views})<3 else 'sufficient','inHullCount':in_hull,'nearHullCount':near,'extraArcCount':extra,'parallax':global_cov,'views':[{'frameId':d['frameId'],'split':d['split'],'coverageClass':d['coverageClass'],'photometry':d['photometricStatus']} for d in held_details]}
    _write_instrument_finding_v2(destination,params,reports,views,geometry_validity,photometric_validity,coverage_summary)


def main():
    request=io.read_json(sys.argv[1],4*1024**2);destination=pathlib.Path(sys.argv[2]);pairs=sys.argv[3:]
    if len(pairs)%2:raise ValueError('Invalid closed child input map')
    paths=dict(zip(pairs[::2],pairs[1::2]));params=request['parameters'];action=request['action']
    if action=='spatial-dataset':
        keys=set(params);f4={'geometrySha256','geometryReceiptId'};gen={'datasetSha256','admissionId'}
        if f4<=keys and not keys&gen:
            geometry=io.read_json(paths[params['geometrySha256']]);dataset,training=dataset_tools.freeze_dataset(geometry,params['geometrySha256'],params['geometryReceiptId'],params['policy'])
            coverage=science.compute_coverage(dataset['frames'])
        elif gen<=keys and not keys&f4:
            generator=io.read_json(paths[params['datasetSha256']])
            dataset,training,coverage=dataset_tools.freeze_generator_dataset({'id':params['admissionId']},generator,params['policy'],params['datasetSha256'])
        else:
            raise ValueError('Dataset parameters mixed F4 geometry and generator admission keys')
        io.write_json(destination/'dataset.json',dataset);io.write_json(destination/'training.json',training);io.write_json(destination/'coverage.json',coverage)
    elif action=='spatial-evaluate':
        version=params.get('policy',{}).get('version')
        if version=='spatial-evaluation-policy/v1':evaluate(request,paths,destination)
        elif version=='spatial-evaluation-policy/v2':evaluate_v2(request,paths,destination)
        else:raise ValueError('Unsupported metric policy')
    elif action=='scene-consistency':
        version=params.get('policy',{}).get('version')
        if version=='scene-consistency-policy/v1':consistency(request,paths,destination)
        elif version=='scene-consistency-policy/v2':consistency_v2(request,paths,destination)
        else:raise ValueError('Unsupported consistency policy')
    else:raise ValueError('Unsupported fixed CPU spatial action')


if __name__=='__main__':main()
