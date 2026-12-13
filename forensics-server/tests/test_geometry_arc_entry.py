"""Execute the actual arc entry with file-only module discovery permissions.

CI stubs only the unused COLMAP import/version check. Real NumPy, math module,
entry-point JSON IO and assertions run in an isolated subprocess. The separate
Spark sandbox replay validates the actual pinned COLMAP environment and kernel.
"""
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
import numpy
import PIL

ROOT=pathlib.Path(__file__).resolve().parents[1]
BOOTSTRAP=r'''
import importlib._bootstrap_external as external,json,os,pathlib,sys,types
source=pathlib.Path(sys.argv[1]);sys.path.extend(json.loads(sys.argv[2]));args=sys.argv[3:]
# No COLMAP operation occurs on the arc branch; only its identity is inspected.
pc=types.SimpleNamespace(__version__='3.13.0',has_cuda=False,logging=types.SimpleNamespace(WARNING=1))
sys.modules['pycolmap']=pc
original=external._os.listdir
blocked=source.parent.resolve()
def restricted_listdir(path):
    if pathlib.Path(path).resolve()==blocked:raise PermissionError('Exact source file is readable; parent directory discovery is denied')
    return original(path)
external._os.listdir=restricted_listdir
sys.path_importer_cache.pop(str(blocked),None)
sys.argv=[str(source),*args]
exec(compile(source.read_bytes(),str(source),'exec'),{'__name__':'__main__','__file__':str(source)})
'''

def static_geometry():
    return {'schema':'forensic-geometry/v1','coordinateSystem':{'handedness':'right','cameraAxes':'x-right-y-down-z-forward','poseConvention':'world-to-camera','scale':'relative'},'chronology':'timed','frames':[{'id':'synthetic-static-0','ordering':0,'state':'unregistered','camera':None,'pts':'0','timeBaseNumerator':'1','timeBaseDenominator':'24'}],'points':[],'pairs':[],'diagnostics':[],'limitations':['Synthetic entry-point fixture; no image-based pose qualification.'],'support':{'connectedComponents':0,'medianTriangulationAngleDegrees':None,'rotationOnly':False,'staticSceneSupport':'insufficient','intrinsicsStable':None,'degeneracies':['no-registered-reconstruction']}}

class ArcEntry(unittest.TestCase):
    def test_real_arc_entry_reads_exact_math_file_without_parent_directory_discovery(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory);geometry=root/'geometry.json';geometry.write_text(json.dumps(static_geometry()));sensitivity=root/'sensitivity.json';sensitivity.write_text('{"schema":"forensic-geometry-sensitivity/v1","runs":[]}')
            sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
            request=root/'request.json';request.write_text(json.dumps({'action':'arc','geometrySha256':sha(geometry),'sensitivitySha256':sha(sensitivity),'policy':{'version':'arc-analysis-policy/v1','thresholds':'trajectory-thresholds/v1'}}))
            result=subprocess.run([sys.executable,'-I','-B','-c',BOOTSTRAP,str(ROOT/'geometry_child.py'),json.dumps(sorted({str(pathlib.Path(module.__file__).resolve().parents[1]) for module in (numpy,PIL)})),str(request),str(root),sha(geometry),str(geometry),sha(sensitivity),str(sensitivity)],capture_output=True,text=True,timeout=15)
            self.assertEqual(result.returncode,0,result.stderr)
            report=json.loads((root/'path-analysis.json').read_text());trajectory=json.loads((root/'trajectory.json').read_text())
            self.assertEqual(report['classification']['label'],'insufficient-evidence');self.assertEqual(report['classification']['status'],'insufficient')
            self.assertEqual(report['sourceGeometrySha256'],sha(geometry));self.assertIsNone(report['models']['arc'])
            self.assertEqual(trajectory['sourceGeometrySha256'],sha(geometry));self.assertEqual(trajectory['frameIds'],['synthetic-static-0']);self.assertEqual(trajectory['registeredFrames'],[]);self.assertEqual(len(trajectory['registrationGaps']),1)
            self.assertEqual(json.loads(geometry.read_text()),static_geometry())

if __name__=='__main__':unittest.main()
