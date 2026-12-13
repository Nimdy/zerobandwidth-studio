"""Actual loaded sidecar/parent declaration proof; bounded CPU only."""
import copy
import json
import tempfile
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

class InstallProof(unittest.TestCase):
 def test_loaded_probe_owns_exact_six_file_digest_without_parent_alias(self):
  self.assertEqual(SIDECAR.PACK_SHA256,SIDECAR.pack_hash.pack_sha256(str(Path(SIDECAR.__file__).parent)))
  self.assertIn('sha256:'+SIDECAR.PACK_SHA256,SIDECAR.CockpitAttentionManifestV1.DESCRIPTION)
  self.assertEqual(len(SIDECAR.provenance(PARENT)['files']),6)
  self.assertEqual(SIDECAR.resolve_parent(),PARENT)
 def call(self,folder,expected=None,parent_expected=None):
  with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT('declaration-proof','1230'):
   result=SIDECAR.CockpitAttentionManifestV1().declare({'samples':object()},expected or SIDECAR.PACK_SHA256,parent_expected or SIDECAR.PARENT_SHA)
   manifest=PARENT.collect_manifest('declaration-proof')
  return result,manifest
 def test_matched_declaration_is_parent_stream_and_manifest_return_exact(self):
  with tempfile.TemporaryDirectory() as folder:
   returned=[]
   def profile(frame,event,value):
    if event=='return' and frame.f_code is PARENT.CockpitTapManifest.declare.__code__:returned.append(value)
   try:sys.setprofile(profile);result,m=self.call(folder)
   finally:sys.setprofile(None)
   self.assertEqual(len(returned),1);self.assertIs(result,returned[0]);self.assertTrue(m['verified']);self.assertEqual(m['files'],[])
   stream=m['streams'][0];self.assertEqual((stream['label'],stream['stream'],stream['complete']),('instrumentation','attention-declaration-v1',True))
   d=stream['attentionDeclaration'];self.assertEqual(d['status'],'matched');self.assertIsNone(d['reason']);self.assertIsNone(d['identity']['runId']);self.assertEqual(d['identity']['nodeId'],'1230');self.assertEqual(d['observed']['sidecar'],SIDECAR.provenance(PARENT))
 def test_expected_values_never_become_observed_or_change_delegate(self):
  for side,parent in [('a'*64,SIDECAR.PARENT_SHA),(SIDECAR.PACK_SHA256,'b'*64),('bad',SIDECAR.PARENT_SHA)]:
   with tempfile.TemporaryDirectory() as folder:
    _,m=self.call(folder,side,parent);d=m['streams'][0]['attentionDeclaration'];self.assertEqual(d['status'],'unavailable'if side=='bad'else'mismatch');self.assertTrue(d['reason']);self.assertEqual(d['observed']['sidecar']['sha256'],SIDECAR.PACK_SHA256);self.assertEqual(d['observed']['parentPackSha256'],SIDECAR.PARENT_SHA)
 def test_duplicate_declaration_never_overwrites_old_success_and_exposes_failure(self):
  with tempfile.TemporaryDirectory() as folder:
   _,before=self.call(folder);_,after=self.call(folder)
   family=[s for s in after['streams']if s.get('attentionDeclaration')];self.assertEqual(len(family),2)
   original=next(s for s in family if s['stream']=='attention-declaration-v1');self.assertEqual(original,before['streams'][0]);self.assertEqual(next(s for s in family if s['stream'].endswith('failure-v1'))['attentionDeclaration']['status'],'unavailable')
 def test_source_drift_cannot_refresh_loaded_probe_or_observed_provenance(self):
  old=SIDECAR.CockpitAttentionManifestV1.DESCRIPTION
  with patch.object(SIDECAR.pack_hash,'pack_sha256',return_value='0'*64):
   with self.assertRaisesRegex(ValueError,'changed after load'):SIDECAR.provenance(PARENT)
   with tempfile.TemporaryDirectory() as folder:
    _,m=self.call(folder);d=m['streams'][0]['attentionDeclaration'];self.assertEqual(d['status'],'unavailable');self.assertIsNone(d['observed']['sidecar'])
  self.assertEqual(SIDECAR.CockpitAttentionManifestV1.DESCRIPTION,old)

def proof_suite(context):
 globals().update(context)
 return unittest.defaultTestLoader.loadTestsFromTestCase(InstallProof)
