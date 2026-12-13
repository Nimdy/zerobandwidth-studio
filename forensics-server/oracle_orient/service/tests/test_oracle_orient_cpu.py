"""Actual frozen CPU math through Oracle metadata and write-only output boundaries."""
import copy
import hashlib
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def exercise(directory):
    assembled = load('oracle_orient_test_assembler', HERE/'assemble_fixture.py').assemble(directory)
    tree = pathlib.Path(assembled['output']); sys.path.insert(0, str(tree))
    oracle_orient = load('oracle_orient_cpu_under_test', tree/'spatial_oracle_orient_cpu.py')
    historical = load('frozen_cpu_tests', tree/'tests/test_spatial_cpu_output.py')
    child = oracle_orient.child
    original = child.io, child.np, child.Image, child.dataset_tools
    authority = {'authorityType':'GENERATOR_GROUND_TRUTH','admissionId':'a','admissionSha256':'b'*64,'datasetId':'c','datasetSha256':'a'*64}
    binding = {'experimentId':'a6520bec-2d88-4067-aa09-968771ac30a9','freezeSha256':'d'*64,'stage':'evaluate','repeatIndex':0,'arm':'control','checkpoint':1000}
    result = []
    for mode, count in (('held-out',4),('validation',1)):
        root = pathlib.Path(directory)/mode; root.mkdir()
        request, _, paths = historical.fixture(root, child)
        old_sha = request['parameters']['renderSha256']; render_path = pathlib.Path(paths.pop(old_sha))
        render = child.io.read_json(render_path); render['views'] = render['views'][:count]
        for view in render['views']: view['split'] = mode
        request['parameters']['targets'] = request['parameters']['targets'][:count]
        child.io.write_json(render_path, render)
        old_sha = hashlib.sha256(render_path.read_bytes()).hexdigest(); paths[old_sha] = str(render_path)
        request['parameters']['renderSha256'] = old_sha
        expected = root/'expected'; historical.precreate(expected, historical.adapter.output_types(request, paths, child.io))
        child.evaluate(request, paths, expected)
        render.update(schema='forensic-spatial-oracle-orient-render/v1',cameraAuthority=authority,oracleOrient={**binding,'stage':'render'},oracleAuthority='ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel='ORACLE / PRIVILEGED DIAGNOSTIC',productionInitializationEligible=False,scientificQualification=False,privilegedGeometryUsed=True,geometryReadThisStage=False)
        child.io.write_json(render_path, render); paths.pop(old_sha)
        sha = hashlib.sha256(render_path.read_bytes()).hexdigest(); paths[sha] = str(render_path)
        request['parameters'].update(renderSha256=sha,oracleOrient=binding)
        request['oracleOrientContext'] = {'experimentId':binding['experimentId'],'cameraAuthority':authority}
        actual = root/'actual'; names = historical.adapter.output_types(request, paths, child.io)
        historical.precreate(actual, names)
        with historical.modeled_write_only(actual, []): records = oracle_orient.run(request, paths, actual)
        assert (child.io,child.np,child.Image,child.dataset_tools) == original
        for name, record in records.items():
            raw = (actual/name).read_bytes()
            assert hashlib.sha256(raw).hexdigest() == record['sha256']
            if name != 'evaluation.json': assert raw == (expected/name).read_bytes(), name
        report = child.io.read_json(actual/'evaluation.json')
        baseline = child.io.read_json(expected/'evaluation.json')
        for key in ('views','metricDefinitions','policy','datasetCounts','gaussianCount','localizationCellSize'):
            assert report[key] == baseline[key], key
        assert report['scope'] == oracle_orient.SCOPE and report['cameraAuthority'] == authority and report['oracleOrient'] == binding
        # Removing the write-only blob facade reproduces the forbidden readback.
        mutant = root/'mutant'; historical.precreate(mutant, names)
        with patch.object(oracle_orient.output_adapter.IoFacade,'blob',lambda self,p,m:self.original.blob(p,m)):
            try:
                with historical.modeled_write_only(mutant, []): oracle_orient.run(request,paths,mutant)
            except PermissionError: pass
            else: raise AssertionError('Readback mutant escaped the unchanged output boundary')
        assert (child.io,child.np,child.Image,child.dataset_tools) == original
        # The unchanged consistency function reads only committed parent inputs.
        report_sha = hashlib.sha256((actual/'evaluation.json').read_bytes()).hexdigest()
        consistency_paths = {report_sha:str(actual/'evaluation.json')}
        for view in report['views']:
            row = view['localization']; consistency_paths[row['sha256']] = str(actual/row['basename'])
        crequest = {'action':'scene-consistency','oracleOrientContext':request['oracleOrientContext'],'parameters':{
            'datasetSha256':'a'*64,'evaluationSha256s':[report_sha],
            'policy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'},
            'oracleOrient':{**binding,'stage':'consistency'}}}
        destination = root/'consistency'; historical.precreate(destination,['consistency.json','persistent-residuals.json'])
        with historical.modeled_write_only(destination, []): oracle_orient.run(crequest,consistency_paths,destination)
        for name in ('consistency.json','persistent-residuals.json'):
            value = child.io.read_json(destination/name)
            assert value['scope'] == oracle_orient.SCOPE and value['cameraAuthority'] == authority
        consistency = child.io.read_json(destination/'consistency.json')
        assert consistency['staticScene']['status'] == ('not-established' if mode == 'held-out' else 'unknown')
        assert consistency['observations']['heldOutViewCount'] == (4 if mode == 'held-out' else 0)
        # Changed exact parent binding is refused before any output is committed.
        for key, value in (('experimentId','other'),('freezeSha256','e'*64),('repeatIndex',1),('checkpoint',2000),('stage','train'),('arm','orient')):
            altered = copy.deepcopy(render); altered['oracleOrient'][key] = value; child.io.write_json(render_path,altered)
            bad = root/('bad-'+key); historical.precreate(bad,names)
            try: oracle_orient.run(request,paths,bad)
            except ValueError as error: assert 'parent authority' in str(error)
            else: raise AssertionError('Changed parent binding accepted: '+key)
            assert all(p.stat().st_size == 0 for p in bad.iterdir())
        result.append({'mode':mode,'outputs':len(records),'writeOnlyReadbackMutationRefused':True,'numericalOutputsExact':True})
    print(json.dumps({'passed':True,'cases':result}))


class Tests(unittest.TestCase):
    def test_actual_cpu_math_and_write_only_refusal(self):
        with tempfile.TemporaryDirectory(prefix='oracle_orient-cpu-test-') as directory:
            result = subprocess.run([sys.executable,'-B',str(__file__),'--exercise',directory],text=True,capture_output=True,timeout=45)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertTrue(json.loads(result.stdout)['passed'])


if __name__ == '__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise': exercise(sys.argv[2])
    else: unittest.main()
