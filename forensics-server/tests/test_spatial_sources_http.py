"""Whole-main F5 source acquisition rehearsal; fake network, temp artifacts only."""
import contextlib
import importlib.util
import io
import pathlib
import tempfile
import unittest
from unittest.mock import patch

REPO=pathlib.Path(__file__).resolve().parents[2]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
helper=load('spatial_sources_stub',REPO/'forensics-server/tests/geometry_controls_http_test.py')
driver=load('spatial_sources_driver',REPO/'scripts/forensics-qualify-spatial-sources.py');core=driver.core


class SourcesMain(unittest.TestCase):
    def prepared(self,root):
        prepared=root/'prepared';prepared.mkdir();cases=[];entries=[]
        for name in driver.CASES:
            folder=prepared/name;folder.mkdir();frames=[]
            for i in range(12):
                frames.append({'ordinal':i,'center':[i,0,0],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[-i,0,0],'intrinsics':{'model':'PINHOLE','width':512,'height':384,'params':[430,430,256,192]}})
            data=(name+' synthetic stub video ').encode()*100;(folder/'input.mkv').write_bytes(data)
            cases.append({'id':name,'frames':frames});entries.append({'id':name,'video':name+'/input.mkv','sha256':core.sha(data),'byteLength':len(data),'frameCount':12,'groundTruthOrdinals':list(range(12))})
        core.save(prepared/'ground-truth-qualification-only.json',{'schema':'forensic-spatial-corpus/v1','qualificationOnly':True,'cases':cases})
        core.save(prepared/'prepared.json',{'schema':'forensic-spatial-sources-prepared/v1','pins':driver.pins(),'manifestSha256':core.sha(core.read(prepared/'ground-truth-qualification-only.json')),'cases':entries})
        return prepared,{c['id']:c for c in cases}

    def invoke(self,root,prepared,api):
        stream=io.StringIO()
        with patch('urllib.request.OpenerDirector.open',side_effect=api),patch.object(core.time,'sleep',return_value=None),contextlib.redirect_stdout(stream),contextlib.redirect_stderr(stream):
            result=driver.main(['run','--prepared',str(prepared),'--out',str(root/'run'),'--base','http://127.0.0.1:3001'])
        self.assertIn('FORENSIC_F5_SOURCE_EXIT ',stream.getvalue())
        if result==1 and api.failure is None:self.fail(stream.getvalue())
        return result

    def test_main_success_idempotency_and_pose_free_inputs(self):
        with tempfile.TemporaryDirectory() as temp:
            root=pathlib.Path(temp);prepared,truth=self.prepared(root);api=helper.HTTP(truth)
            self.assertEqual(self.invoke(root,prepared,api),0)
            state=core.json_read(root/'run/run.json');self.assertEqual(len(state['cases']),4);self.assertEqual(api.stage_count,12)
            self.assertTrue(all(c['result']['metrics']['registeredFrames']==12 for c in state['cases']))
            self.assertTrue(all(set(c)=={'schema','cameraModel','width','height','params','source','uncertaintyPixels'} for c in api.raw_calibrations))
            posts=[b for m,p,b in api.calls if m=='POST' and p=='/api/forensics/experiments']
            self.assertTrue(all(b['analyzerId'] in ('image-measurements','frame-selection','scene-geometry') for b in posts))
            self.assertFalse(any('worldToCamera' in str(b) or 'center' in str(b) for b in posts))
            n=len(api.calls);self.assertEqual(self.invoke(root,prepared,api),0);self.assertTrue(all(m=='GET' for m,_,_ in api.calls[n:]))

    def test_sticky_refusals_and_uncertain_requests(self):
        for failure in ('refused','cancelled','unsealable','ambiguous','busy','unavailable','artifact-corrupt'):
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as temp:
                root=pathlib.Path(temp);prepared,truth=self.prepared(root);api=helper.HTTP(truth,failure)
                self.assertEqual(self.invoke(root,prepared,api),1);self.assertLessEqual(api.stage_count,1)
                n=len(api.calls);self.assertEqual(self.invoke(root,prepared,api),1);self.assertEqual(len(api.calls),n)

    def test_failed_native_is_preserved_and_cannot_reach_geometry(self):
        with tempfile.TemporaryDirectory() as temp:
            root=pathlib.Path(temp);prepared,truth=self.prepared(root);api=helper.HTTP(truth,'failed')
            self.assertEqual(self.invoke(root,prepared,api),2)
            state=core.json_read(root/'run/run.json');self.assertEqual(state['cases'][0]['status'],'analytical-failure');self.assertNotIn('geometry',state['cases'][0]['stages']);self.assertEqual(api.geometry_count,3)

    def test_get_loss_resume_does_not_repeat_post(self):
        with tempfile.TemporaryDirectory() as temp:
            root=pathlib.Path(temp);prepared,truth=self.prepared(root);api=helper.HTTP(truth,'get-lost')
            self.assertEqual(self.invoke(root,prepared,api),1)
            state=core.json_read(root/'run/run.json');key=state['cases'][0]['stages']['native']['body']['idempotencyKey']
            api.failure=None;self.assertEqual(self.invoke(root,prepared,api),0)
            self.assertEqual(len([b for m,p,b in api.calls if m=='POST' and p=='/api/forensics/experiments' and b['idempotencyKey']==key]),1)


if __name__=='__main__':unittest.main()
