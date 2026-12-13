import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  F5_BOUNDED_3DGS_V2_RECIPE_ID, F5_BOUNDED_RESOURCE_ENVELOPE, GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT,
  parseSpatialParameters, spatialDefaultParameters,
} from '@/lib/forensics/spatial-parameters';
import {
  parseSpatialInstrumentFindingV2, parseSpatialEvaluationV2, parseSpatialEvaluation,
  SPATIAL_SCOPE, GENERATOR_SPATIAL_SCOPE,
} from '@/lib/forensics/spatial-types';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHA = 'a'.repeat(64);
const FRAME = '00000000-0000-4000-8000-00000000000a:0';
const CHILD_PIN = 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80';
const PR2_CHILD = 'be9f7df40333ae286d232509fbfd7192ec541236ea578fa165eb5b97d190aca3';
function sha256(rel) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex');
}
function source(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}
function finding(over = {}) {
  return {
    schema: 'forensic-spatial-instrument-finding/v2', datasetSha256: SHA, evaluationSha256s: [SHA],
    recipeId: F5_BOUNDED_3DGS_V2_RECIPE_ID,
    authenticity: { status: 'ineligible', reason: 'F5 is a spatial instrument. It does not classify media as real, fake, or percent-manipulated.' },
    forensicClaimEligibility: { status: 'ineligible' },
    geometryValidity: { status: 'conditional', field: 'surfaces', reasons: ['fixture'] },
    photometricValidity: { status: 'abstain', aggregate: 'all-held-out interpolable (in-hull or near-hull) must not be invalid; extra-arc ignored', reasons: ['fixture'] },
    coverage: { global: 'ok', trainSupport: 'sufficient', inHullCount: 3, nearHullCount: 1, extraArcCount: 1 },
    staticScene: { status: 'not-established', reasons: ['competing explanations remain'] },
    cameras: { status: 'conditional', authorityType: 'F4_SOLVED' }, limitations: ['No authenticity score.'], ...over,
  };
}

test('PR4 Lane A sealed hashes remain byte-identical', () => {
  assert.equal(sha256('lib/forensics/execution-server.ts'), '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd');
  assert.equal(sha256('lib/forensics/analyzer-registry.ts'), '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b');
  assert.equal(sha256('forensics-server/protocol.py'), '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31');
});

test('PR4 FROZEN_SOURCES refreshes spatial_child only', () => {
  assert.equal(sha256('forensics-server/spatial_child.py'), CHILD_PIN);
  assert.notEqual(CHILD_PIN, PR2_CHILD);
  assert.equal(sha256('forensics-server/spatial_io.py'), '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2');
  assert.equal(sha256('forensics-server/spatial_dataset.py'), '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a');
  assert.equal(sha256('forensics-server/spatial_math.py'), '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c');
  assert.match(source('forensics-server/adapters/spatial_cpu_output.py'), new RegExp(`'spatial_child.py': '${CHILD_PIN}'`));
  assert.match(source('forensics-server/adapters/spatial_cpu_output.py'), /'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2'/);
  assert.match(source('forensics-server/adapters/spatial_cpu_output.py'), /'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a'/);
  assert.match(source('forensics-server/adapters/spatial_cpu_output.py'), /'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c'/);
});

test('PR4 GPU train output count stays 27 and CPU evaluate names stay historical', () => {
  assert.equal(GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, 27);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.cpuEvaluateTimeoutSeconds, 120);
  const gpu = source('forensics-server/spatial_gpu_child.py');
  assert.doesNotMatch(gpu, /instrument-finding\.json/);
  assert.doesNotMatch(gpu, /coverage\.json/);
  const child = source('forensics-server/spatial_child.py');
  const evaluateV2 = child.slice(child.indexOf('def evaluate_v2('), child.indexOf('def _geometry_validity_v2('));
  assert.match(evaluateV2, /forensic-spatial-evaluation\/v2/);
  assert.match(evaluateV2, /coverageClass/);
  assert.doesNotMatch(evaluateV2, /compute_coverage/);
  assert.doesNotMatch(evaluateV2, /monotone_chain/);
  assert.doesNotMatch(evaluateV2, /science\.coverage_class/);
  assert.match(evaluateV2, /frozen coverage\.json/);
  assert.match(child, /def evaluate\(/);
  assert.match(child, /schema':'forensic-spatial-evaluation\/v1'/);
  assert.match(child, /spatial-evaluation-policy\/v1':evaluate\(/);
  assert.match(child, /spatial-evaluation-policy\/v2':evaluate_v2\(/);
  assert.match(child, /scene-consistency-policy\/v1':consistency\(/);
  assert.match(child, /scene-consistency-policy\/v2':consistency_v2\(/);
  const consistencyV1 = child.slice(child.indexOf('def consistency('), child.indexOf('AUTHENTICITY_REASON'));
  assert.doesNotMatch(consistencyV1, /instrument-finding\.json/);
  assert.match(source('forensics-server/spatial_adapter.py'), /outputs\.append\('instrument-finding\.json'\)/);
  assert.match(source('forensics-server/adapters/spatial_cpu_output.py'), /instrument-finding\.json/);
});

test('PR4 coverage grant is frozen dataset identity, not a partial-batch hull', () => {
  const inputs = source('lib/forensics/spatial-inputs.ts');
  assert.match(inputs, /addSource\(context\.receipt, "coverage\.json", "spatial-coverage"\)/);
  assert.match(inputs, /addSource\(context\.receipt, "training\.json", "spatial-training"\)/);
  assert.match(inputs, /coverageSha256: coverageSource\.output\.sha256/);
  assert.match(inputs, /trainingSha256: trainingSource\.output\.sha256/);
  const read = source('lib/forensics/spatial-read-server.ts');
  assert.match(read, /"spatial-evaluate": "spatial-render"/);
  assert.match(read, /"spatial-coverage", "spatial-training"/);
  assert.match(read, /Evaluator coverage or training grant differs from the frozen dataset artifacts/);
  assert.match(read, /Evaluation coverageClass differs from frozen coverage\.json/);
  assert.match(read, /F5 authenticity classification is ineligible/);
  assert.match(source('forensics-server/spatial_policy.py'), /EVALUATE_V2_PARAM_KEYS=\('policy','renderSha256','datasetSha256','targets','datasetCounts','coverageSha256','trainingSha256'\)/);
  assert.match(source('forensics-server/spatial_policy.py'), /EVALUATE_V1_PARAM_KEYS=\('policy','renderSha256','datasetSha256','targets','datasetCounts'\)/);
});

test('PR4 parsers reject authenticity classification and accept ineligible findings', () => {
  assert.equal(parseSpatialInstrumentFindingV2(finding()).authenticity.status, 'ineligible');
  assert.equal(parseSpatialInstrumentFindingV2(finding()).recipeId, 'f5-bounded-3dgs/v2');
  assert.equal(parseSpatialInstrumentFindingV2(finding()).cameras.authorityType, 'F4_SOLVED');
  assert.equal(parseSpatialInstrumentFindingV2(finding({ cameras: { status: 'conditional', authorityType: 'GENERATOR_GROUND_TRUTH' } })).cameras.authorityType, 'GENERATOR_GROUND_TRUTH');
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'REAL', reason: 'classified' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'FAKE', reason: 'classified' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'AUTHENTIC', reason: 'classified' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'ineligible', reason: 'fixture', probability: 0.9 } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ forensicClaimEligibility: { status: 'eligible' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ recipeId: 'f5-bounded-3dgs/v1' })));
  const v1 = spatialDefaultParameters('spatial-evaluate');
  assert.equal(v1.version, 'spatial-evaluation-policy/v1');
  assert.deepEqual(parseSpatialParameters('spatial-evaluate', {
    version: 'spatial-evaluation-policy/v2', metrics: 'rgb-unit-range-v1+geometry-coverage-v2', regionGrid: 4,
  }).version, 'spatial-evaluation-policy/v2');
  assert.deepEqual(parseSpatialParameters('scene-consistency', {
    version: 'scene-consistency-policy/v2', thresholds: 'hierarchy-v2',
  }).version, 'scene-consistency-policy/v2');
  assert.throws(() => parseSpatialParameters('spatial-evaluate', {
    version: 'spatial-evaluation-policy/v2', metrics: 'rgb-unit-range-v1', regionGrid: 4,
  }));
});

test('PR4 adapter maps the finding to inference without numeric authenticity', () => {
  const adapter = source('forensics-server/spatial_adapter.py');
  assert.match(adapter, /'id':'spatial-instrument-finding'/);
  assert.match(adapter, /'kind':'inference'/);
  assert.match(adapter, /instrument\['geometryValidity'\]\['field'\]/);
  assert.match(adapter, /Fixed-F4-camera conditional appearance only; not geometric or authenticity proof/);
  assert.doesNotMatch(adapter, /\bREAL\b/);
  assert.doesNotMatch(adapter, /\bFAKE\b/);
  assert.doesNotMatch(adapter, /DEEPFAKE/);
  assert.doesNotMatch(adapter, /percent authentic/i);
  assert.match(source('lib/forensics/spatial-read-server.ts'), /parseSpatialInstrumentFindingV2/);
});

test('PR4 Python evaluate_v2 emits parser-valid evaluation and finding artifacts', () => {
  const script = `
import json, sys, tempfile, pathlib, numpy as np
from PIL import Image
sys.path.insert(0,'forensics-server')
import spatial_child, spatial_io
from spatial_dataset import SCOPE, GENERATOR_SCOPE
SHA='a'*64
FRAME='00000000-0000-4000-8000-00000000000a:0'
POLICY={'version':'spatial-evaluation-policy/v2','metrics':'rgb-unit-range-v1+geometry-coverage-v2','regionGrid':4}
CONS={'version':'scene-consistency-policy/v2','thresholds':'hierarchy-v2'}
COUNTS={'registered':6,'train':3,'validation':1,'heldOut':2,'rejected':0}

def look_at(center, target=(0.0,0.0,0.0)):
    center=np.asarray(center,np.float64); z=np.asarray(target,np.float64)-center; z=z/np.linalg.norm(z)
    x=np.cross(np.array([0.0,1.0,0.0]), z)
    if np.linalg.norm(x)<1e-8: x=np.cross(np.array([1.0,0.0,0.0]), z)
    x=x/np.linalg.norm(x); y=np.cross(z,x); rotation=np.stack([x,y,z])
    return {'model':'PINHOLE','params':[40.0,45.0,16.0,16.0],'worldToCameraR':rotation.tolist(),'worldToCameraT':(-rotation@center).tolist(),'center':center.tolist()}

root=pathlib.Path(tempfile.mkdtemp()); inputs=root/'in'; out=root/'out'; inputs.mkdir(); out.mkdir()
image=np.full((32,32,3),70,np.uint8)
src=inputs/'src.png'; pred=inputs/'pred.png'; Image.fromarray(image).save(src); Image.fromarray(image).save(pred)
layers=inputs/'layers.npz'; np.savez_compressed(layers, alpha=np.ones((32,32),np.float32), depth=np.full((32,32),4.0,np.float32))
src_b=spatial_io.blob(src,'image/png'); pred_b=spatial_io.blob(pred,'image/png'); layer_b=spatial_io.blob(layers,'application/x-npz')
gaussians={'positions':np.zeros((16,3),np.float32),'scales':np.full((16,3),0.05,np.float32),'rotations':np.zeros((16,4),np.float32),'opacities':np.full(16,0.8,np.float32),'colors':np.full((16,3),0.4,np.float32)}
gaussians['rotations'][:,0]=1
for i in range(16):
    gaussians['positions'][i,0]=(i%4)*0.2-0.3; gaussians['positions'][i,1]=(i//4)*0.2-0.3
gp=inputs/'gaussians.npz'; np.savez_compressed(gp,**gaussians); tensors=spatial_io.blob(gp,'application/x-npz')
frames=[]
for i,c in enumerate(((-1.0,0.0,4.0),(0.0,0.0,4.0),(1.0,0.0,4.0))):
    frames.append({'frameId':f'00000000-0000-4000-8000-00000000000{i+1}:0','sourceEvidenceId':'00000000-0000-4000-8000-000000000001','nativeSha256':SHA,'displaySha256':SHA,'width':32,'height':32,'pts':None,'timeBaseNumerator':None,'timeBaseDenominator':None,'camera':look_at(c),'masks':[]})
training={'schema':'forensic-spatial-training/v1','datasetSha256':SHA,'sourceGeometrySha256':SHA,'scope':SCOPE,'coordinateSystem':{'handedness':'right'},'seed':7,'initialization':'train-camera-frustum-v1','frames':frames,'limitations':['fixture']}
tp=inputs/'training.json'; spatial_io.write_json(tp,training); train_b=spatial_io.blob(tp,'application/json')
coverage={'schema':'forensic-spatial-coverage/v2','sceneScale':4.0,'baseline':2.0,'focus':[0.0,0.0,0.0],'pcaSingularValues':[1.0,0.5,0.1],'trainHull':[[-1,-1],[1,-1],[0,1]],'elevationDiversity':20.0,'perFrame':[
    {'frameId':FRAME,'split':'held-out','coverageClass':'near-hull','dHullOverB':0.2,'minAngleDegToTrain':0.0},
    {'frameId':frames[0]['frameId'],'split':'train','coverageClass':'in-hull','dHullOverB':0.0,'minAngleDegToTrain':0.0},
    {'frameId':frames[1]['frameId'],'split':'train','coverageClass':'in-hull','dHullOverB':0.0,'minAngleDegToTrain':0.0},
    {'frameId':frames[2]['frameId'],'split':'train','coverageClass':'in-hull','dHullOverB':0.0,'minAngleDegToTrain':0.0},
],'limitations':['fixture']}
cp=inputs/'coverage.json'; spatial_io.write_json(cp,coverage); cov_b=spatial_io.blob(cp,'application/json')
state={'schema':'forensic-gaussian-state/v2','count':16,'tensors':tensors,'datasetSha256':SHA,'trainingSha256':SHA}
sp=inputs/'state.json'; spatial_io.write_json(sp,state); state_b=spatial_io.blob(sp,'application/json')
view={'frameId':FRAME,'split':'held-out','width':32,'height':32,'camera':look_at((0.0,0.0,4.0)),'rgb':pred_b,'layers':layer_b}
render={'schema':'forensic-spatial-render/v2','datasetSha256':SHA,'stateSha256':state_b['sha256'],'label':'reconstructed-synthesized-view','gaussianCount':16,'localizationCellSize':0.5,'views':[view]}
rp=inputs/'render.json'; spatial_io.write_json(rp,render); render_b=spatial_io.blob(rp,'application/json')
files={render_b['sha256']:rp, tensors['sha256']:gp, train_b['sha256']:tp, cov_b['sha256']:cp, state_b['sha256']:sp, src_b['sha256']:src, pred_b['sha256']:pred, layer_b['sha256']:layers}
params={'renderSha256':render_b['sha256'],'datasetSha256':SHA,'policy':POLICY,'datasetCounts':COUNTS,'targets':[{'frameId':FRAME,'targetSha256':src_b['sha256'],'masks':[]}],'coverageSha256':cov_b['sha256'],'trainingSha256':train_b['sha256']}
spatial_child.evaluate_v2({'parameters':params},{k:str(v) for k,v in files.items()},out)
evaluation=spatial_io.read_json(out/'evaluation.json')
ep=out/'evaluation-copy.json'; spatial_io.write_json(ep,evaluation); ev_b=spatial_io.blob(ep,'application/json')
cons=root/'cons'; cons.mkdir()
loc=out/'view-000-localization.json'
spatial_child.consistency_v2({'parameters':{'evaluationSha256s':[ev_b['sha256']],'datasetSha256':SHA,'policy':CONS}},{ev_b['sha256']:str(ep), evaluation['views'][0]['localization']['sha256']:str(loc)},cons)
finding=spatial_io.read_json(cons/'instrument-finding.json')
print(json.dumps({'evaluation':evaluation,'finding':finding,'scope':evaluation['scope'],'outputs':sorted(p.name for p in cons.iterdir())}))
`;
  const result = spawnSync(python, ['-c', script], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const payload = JSON.parse(result.stdout);
  const evaluation = parseSpatialEvaluationV2(payload.evaluation);
  assert.equal(evaluation.schema, 'forensic-spatial-evaluation/v2');
  assert.equal(evaluation.scope, SPATIAL_SCOPE);
  assert.equal(evaluation.views[0].coverageClass, 'near-hull');
  assert.ok(evaluation.geometryMetrics.needleRayFraction !== undefined);
  const parsedFinding = parseSpatialInstrumentFindingV2(payload.finding);
  assert.equal(parsedFinding.authenticity.status, 'ineligible');
  assert.equal(parsedFinding.cameras.authorityType, 'F4_SOLVED');
  assert.equal(parsedFinding.recipeId, 'f5-bounded-3dgs/v2');
  assert.deepEqual(payload.outputs.sort(), ['consistency.json', 'instrument-finding.json', 'persistent-residuals.json']);
  assert.throws(() => parseSpatialEvaluation(payload.evaluation));
  assert.equal(GENERATOR_SPATIAL_SCOPE.startsWith('generator'), true);
});

test('PR4 Python policy key sets: v1 rejects coverage grant, v2 requires it', () => {
  const script = `import json,sys
sys.path.insert(0,'forensics-server')
from spatial_policy import parameters
from protocol import Refusal
payload=json.load(sys.stdin)
parameters('spatial-evaluate', payload['v1'])
parameters('spatial-evaluate', payload['v2'])
parameters('scene-consistency', payload['c1'])
parameters('scene-consistency', payload['c2'])
try:
  parameters('spatial-evaluate', payload['v1extra'])
except Refusal:
  pass
else:
  raise AssertionError('v1 admitted coverageSha256')
try:
  parameters('spatial-evaluate', payload['v2missing'])
except Refusal:
  pass
else:
  raise AssertionError('v2 admitted without coverage')
print('pr4-policy-ok')`;
  const frame = { frameId: FRAME, targetSha256: SHA, masks: [] };
  const counts = { registered: 6, train: 3, validation: 1, heldOut: 2, rejected: 0 };
  const result = spawnSync(python, ['-c', script], {
    cwd: ROOT, encoding: 'utf8',
    input: JSON.stringify({
      v1: { policy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, renderSha256: SHA, datasetSha256: SHA, targets: [frame], datasetCounts: counts },
      v2: { policy: { version: 'spatial-evaluation-policy/v2', metrics: 'rgb-unit-range-v1+geometry-coverage-v2', regionGrid: 4 }, renderSha256: SHA, datasetSha256: SHA, targets: [frame], datasetCounts: counts, coverageSha256: SHA, trainingSha256: SHA },
      v1extra: { policy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, renderSha256: SHA, datasetSha256: SHA, targets: [frame], datasetCounts: counts, coverageSha256: SHA },
      v2missing: { policy: { version: 'spatial-evaluation-policy/v2', metrics: 'rgb-unit-range-v1+geometry-coverage-v2', regionGrid: 4 }, renderSha256: SHA, datasetSha256: SHA, targets: [frame], datasetCounts: counts },
      c1: { policy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' }, datasetSha256: SHA, evaluationSha256s: [SHA] },
      c2: { policy: { version: 'scene-consistency-policy/v2', thresholds: 'hierarchy-v2' }, datasetSha256: SHA, evaluationSha256s: [SHA, 'b'.repeat(64)] },
    }),
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /pr4-policy-ok/);
});

test('PR4 focused Python unit tests pass', () => {
  const result = spawnSync(python, ['-B', '-m', 'unittest', 'discover', '-s', 'forensics-server/tests', '-p', 'test_spatial_evaluate_v2.py', '-v'], {
    cwd: ROOT, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
