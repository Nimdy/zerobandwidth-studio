"""Isolated sidecar wiring atop actual pinned CPU methods. No graph executor."""
import copy
import io
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import torch

class SidecarProof(unittest.TestCase):
 def setUp(self):
  self.clipcase=CLIP_CASE.ClipSchedulingProof('test_actual_clip_and_sdclip_chain_token_rows_return_input_rng')
  self.clip=self.clipcase.make_clip();self.parent=PARENT;self.core=SIDECAR
  self.spans=json.dumps(self.clipcase.spans)
 def encode(self,text=None,spans=None):
  text=CLIP_CASE.PROMPT if text is None else text
  with CONTEXT('sidecar-prompt','encoder-7'),self.clipcase.residency(self.clip),torch.no_grad():
   return self.core.CockpitAttentionEncodeV1().encode(self.clip,text,self.spans if spans is None else spans)
 def make_guider(self,conditioning,ticket,**changes):
  model=BRIDGE_CASE.BridgeProof.model
  patcher=types.SimpleNamespace(model_options={},is_dynamic=lambda:False,model=types.SimpleNamespace(diffusion_model=model))
  args=dict(model=patcher,positive=conditioning,negative=conditioning,cfg=1,label='stage1',arm_deaf=False,arm_mute=False,arm_unprompted=False,arm_negative=False,arm_probe=False,probe_blocks='0',record_real=False,real_pass='alone',ticket=ticket,block_index=0,callback_index=0,query_rows_json='[0,3,5]');args.update(changes)
  return self.core.CockpitAttentionGuiderV1().get_guider(**args)[0]
 def sample(self,guider,directory,prompt='sidecar-prompt',error=None,callback=None):
  seen=[];model=BRIDGE_CASE.BridgeProof.model;x=BRIDGE_CASE.BridgeProof.x;audio=BRIDGE_CASE.BridgeProof.audio
  def model_call(*_a,**_kw):
   seen.append('backend-path')
   if error is not None:raise error
   pictures,coords,extra=model._process_input([x,audio],None,None)
   ctx,mask=model._prepare_context(guider._fixture_processed,1,pictures)
   result=model.transformer_blocks[0].attn2(pictures[0],context=ctx[0],transformer_options={});seen.append(result);return result
  def sample_shell(owner,noise,latent_image,sampler,sigmas,denoise_mask=None,callback=None,disable_pbar=False,seed=None):
   owner._fixture_processed=model.preprocess_text_embeds(owner._attention_positive[0][0],unprocessed=True)
   owner.inner_model=types.SimpleNamespace(latent_shapes=None);owner.conds=owner.original_conds
   result=owner.predict_noise(x,torch.tensor([1.0]),{},seed)
   if callback is not None:callback(0,result,x,1)
   return result
  with patch.object(PARENT.folder_paths,'get_output_directory',return_value=directory),patch.object(PARENT.comfy.samplers.CFGGuider,'sample',sample_shell),patch.object(PARENT.comfy.samplers,'sampling_function',side_effect=model_call),CONTEXT(prompt,'sampler-1023'),torch.no_grad():
   result=guider.sample(torch.zeros_like(x),x,None,torch.tensor([1.,0.]),callback=callback,seed=77)
  return result,seen
 def test_lazy_resolution_uses_mapped_loaded_module_without_second_import(self):
  self.assertEqual(set(self.core.NODE_CLASS_MAPPINGS),{'CockpitAttentionEncodeV1','CockpitAttentionGuiderV1','CockpitAttentionManifestV1','CockpitAttentionConditioningV1'})
  before=dict(sys.modules);self.assertIs(self.core.resolve_parent(),PARENT)
  self.assertEqual(set(before),set(sys.modules));self.assertIs(self.core.resolve_parent(dict(PARENT.NODE_CLASS_MAPPINGS)),PARENT)
  with self.assertRaisesRegex(ValueError,'not loaded'):self.core.resolve_parent({})
  old=MAPPINGS['CockpitObservingGuider'];MAPPINGS['CockpitObservingGuider']=type('Foreign',(old,),{})
  try:
   with self.assertRaisesRegex(ValueError,'does not own'):self.core.resolve_parent()
  finally:MAPPINGS['CockpitObservingGuider']=old
 def test_parent_method_replacement_refuses_even_with_unchanged_disk(self):
  old=PARENT.ObservingGuider.predict_noise
  try:
   PARENT.ObservingGuider.predict_noise=types.FunctionType((lambda self,*a,**kw:None).__code__,PARENT.__dict__)
   with self.assertRaisesRegex(ValueError,'loaded method differs'):self.core.resolve_parent()
  finally:PARENT.ObservingGuider.predict_noise=old
  self.assertIs(self.core.resolve_parent(),PARENT)
 def test_parent_bytes_and_duplicate_registration_refuse(self):
  old=MAPPINGS['CockpitTapManifest'];MAPPINGS['CockpitTapManifest']=type('Foreign',(),{})
  try:
   with self.assertRaisesRegex(ValueError,'registered node'):self.core.resolve_parent()
  finally:MAPPINGS['CockpitTapManifest']=old
  original=self.core.bounded
  with patch.object(self.core,'bounded',side_effect=lambda p,*a:original(p,*a)+b'\n' if Path(p).name=='taps.py' else original(p,*a)):
   with self.assertRaisesRegex(ValueError,'source bytes differ'):self.core.resolve_parent()
 def test_actual_encoder_called_once_exact_identity_tokens_rng_and_unresolved_spans(self):
  # Observe exact scheduled return without overriding TE (the witness refuses TE overrides).
  calls=[];original_encode=CORE_ENCODER.encode
  def recording(owner,*a,**kw):out=original_encode(owner,*a,**kw);calls.append(out);return out
  # A wrapper over the node is only a test recorder; runtime pin validation stays against its original class.
  with patch.object(self.core,'runtime',return_value=RUNTIME),patch.object(RUNTIME,'encoder',type('Recording',(),{'encode':recording})):
   rng=torch.random.get_rng_state().clone();cond,ticket=self.encode()
  self.assertEqual(len(calls),1);self.assertIs(cond,calls[0][0]);self.assertIs(cond[0][0],ticket.encoded.projected);self.assertEqual(ticket.status(),'witnessed');self.assertTrue(torch.equal(rng,torch.random.get_rng_state()))
  self.assertNotIn('encode_from_tokens_scheduled',self.clip.__dict__);self.assertNotIn('encode_token_weights',self.clipcase.te.__dict__)
  cond,unknown=self.encode(spans='[]');self.assertEqual(unknown.status(),'unresolved');self.assertEqual(cond[0][0].shape,ticket.conditioning[0][0].shape)
 def test_original_encoder_exception_is_same_object_and_not_retried(self):
  expected=RuntimeError('original encoder failure');calls=[]
  class Broken:
   def encode(self,*a,**kw):calls.append(1);raise expected
  with patch.object(self.core,'runtime',return_value=RUNTIME),patch.object(RUNTIME,'encoder',Broken):
   try:self.encode();self.fail('original should throw')
   except RuntimeError as actual:self.assertIs(actual,expected)
  self.assertEqual(calls,[1]);self.assertNotIn('encode_from_tokens_scheduled',self.clip.__dict__)
 def test_actual_full_parent_sample_writer_manifest_and_unchanged_result(self):
  cond,ticket=self.encode();guider=self.make_guider(cond,ticket);callbacks=[]
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder:
   before=torch.random.get_rng_state().clone();result,calls=self.sample(guider,folder,callback=lambda *a:callbacks.append(a))
   self.assertEqual(len(calls),2);self.assertIs(result,calls[1]);self.assertIs(callbacks[0][1],result);self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
   self.assertTrue(torch.equal(before,torch.random.get_rng_state()));report=guider.picture_text_result['witness'];capture=report['capture'];self.assertEqual(guider.picture_text_witness.observer.backend_calls,1);self.assertEqual(guider.picture_text_witness.observer.calls,1)
   with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT('sidecar-prompt','manifest-9'):
    delegated=[];prior_profile=sys.getprofile()
    def profile(frame,event,value):
     if event=='return' and frame.f_code is PARENT.CockpitTapManifest.declare.__code__:delegated.append(value)
    try:
     sys.setprofile(profile);result=self.core.CockpitAttentionManifestV1().declare({'samples':object()},self.core.PACK_SHA256,self.core.PARENT_SHA)
    finally:sys.setprofile(prior_profile)
    self.assertEqual(len(delegated),1);self.assertIs(result,delegated[0]);manifest=PARENT.collect_manifest('sidecar-prompt')
   self.assertTrue(manifest['verified'],manifest['problems']);self.assertEqual(len(manifest['files']),1);self.assertEqual(manifest['pack']['sha256'],self.core.PARENT_SHA)
   self.assertEqual(next(s for s in manifest['streams'] if s.get('attentionSchema'))['attentionSchema'],'cockpit-attention-sidecar/v1');self.assertIsNone(next(s for s in manifest['streams'] if s.get('attentionSchema'))['identity']['runId']);self.assertEqual(next(s for s in manifest['streams'] if s.get('attentionSchema'))['identity']['runBinding'],'unresolved-until-receipt');self.assertEqual(next(s for s in manifest['streams'] if s.get('attentionSchema'))['sidecar']['name'],'cockpit-attention-v1');self.assertEqual(next(s for s in manifest['streams'] if s.get('attentionSchema'))['attentionWitness'],guider.picture_text_result);self.assertEqual(result['ui']['cockpit_taps'][1]['sha256'],manifest['files'][0]['sha256'])
   EXAMPLES.append({'kind':'sidecar-bootstrap','result':guider.picture_text_result,'manifest':manifest,'scope':'actual parent writer and methods; artificial CFG sample/residency, no executor'})
 def test_actual_8160_query_grid_sparse_64_row_capture_preserves_backend_and_budget(self):
  cond,ticket=self.encode();rows=[i*8159//63 for i in range(64)];self.assertEqual(len(set(rows)),64)
  x=torch.linspace(-.4,.4,8*8160).reshape(1,8,16,17,30);model=BRIDGE_CASE.BridgeProof.model
  guider=self.make_guider(cond,ticket,query_rows_json=json.dumps(rows));before=torch.random.get_rng_state().clone()
  with torch.no_grad():
   processed=model.preprocess_text_embeds(cond[0][0],unprocessed=True)
   pictures,coords,extra=model._process_input([x,BRIDGE_CASE.BridgeProof.audio],None,None)
   context,mask=model._prepare_context(processed,1,pictures)
   baseline=model.transformer_blocks[0].attn2(pictures[0],context=context[0],transformer_options={})
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder,patch.object(BRIDGE_CASE.BridgeProof,'x',x):
   result,calls=self.sample(guider,folder);self.assertIs(result,calls[1]);self.assertTrue(torch.equal(result,baseline));self.assertEqual(len(calls),2)
   self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
   witness=guider.picture_text_result['witness'];capture=witness['capture'];actual=capture['actual'];artifact=capture['artifact']
   self.assertEqual(witness['grid']['shape'],[16,17,30]);self.assertEqual(witness['grid']['outputRows'],8160);self.assertEqual(actual['queryRowsTotal'],8160)
   self.assertEqual(capture['target']['queryRows'],rows);self.assertEqual(artifact['tensors']['selected_queries']['shape'],[1,64,8]);self.assertEqual(actual['massShape'],[1,2,64,len(capture['mapping']['groups'])+2])
   expected=self.core.observer.capture_budget(2,4,64,actual['keyRows'],len(capture['mapping']['groups'])+2)
   self.assertEqual(actual['budgetBytes'],expected);self.assertLessEqual(expected,64*1024*1024);self.assertLessEqual(actual['copiedBytes'],expected);self.assertLessEqual(artifact['bytes'],64*1024*1024)
   self.assertEqual(guider.picture_text_witness.observer.backend_calls,1);self.assertEqual(guider.picture_text_witness.observer.calls,1);self.assertTrue(torch.equal(before,torch.random.get_rng_state()))
   with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder):manifest=PARENT.collect_manifest('sidecar-prompt')
   self.assertTrue(manifest['verified'],manifest['problems']);self.assertEqual(manifest['files'][0]['sha256'],artifact['sha256'])
   EXAMPLES.append({'kind':'sidecar-8160-query-sparse-cpu','result':guider.picture_text_result,'fixture':{'heads':2,'headDim':4,'latentChannels':8,'dtype':'float32','fullQueryRows':8160,'selectedQueryRows':64},'scope':'actual query geometry and sparse capture; tiny random CPU model, not production model or GPU cost'})
 def test_cached_ticket_and_changed_conditioning_are_unresolved_without_encode(self):
  cond,ticket=self.encode()
  for prompt,positive in [('next-prompt',cond),('sidecar-prompt',list(cond))]:
   guider=self.make_guider(positive,ticket)
   with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder:
    result,calls=self.sample(guider,folder,prompt=prompt)
    self.assertIs(result,calls[1]);self.assertEqual(len(calls),2);self.assertEqual(guider.picture_text_result['status'],'unresolved');self.assertFalse(list(Path(folder).rglob('picture-text-*.safetensors')))
    records=list(Path(folder).rglob('picture-text-v1/index.json'));self.assertEqual(len(records),1);record=json.loads(records[0].read_text())
    self.assertEqual(record['attentionWitness']['status'],'unresolved');self.assertIsNone(record['attentionWitness']['witness']);self.assertEqual(record['identity']['promptId'],prompt);self.assertEqual(record['files'],[])
 def test_original_sampling_exception_is_exact_and_scope_cleans(self):
  cond,ticket=self.encode();guider=self.make_guider(cond,ticket);expected=RuntimeError('original sampling failure')
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder:
   try:self.sample(guider,folder,error=expected);self.fail('must preserve original exception')
   except RuntimeError as error:self.assertIs(error,expected)
   self.assertEqual(guider.picture_text_result['status'],'unresolved')
   model=BRIDGE_CASE.BridgeProof.model
   self.assertNotIn('preprocess_text_embeds',model.__dict__);self.assertNotIn('_process_input',model.__dict__);self.assertFalse(model.transformer_blocks[0].attn2._forward_pre_hooks)
 def test_sidecar_writer_error_does_not_replace_original_sampling_result(self):
  cond,ticket=self.encode();guider=self.make_guider(cond,ticket)
  # Inject the filesystem failure inside original writer; never replace the pinned method.
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder,patch.object(PARENT,'save_file',side_effect=OSError('fixture disk refusal')):
   result,calls=self.sample(guider,folder);self.assertIs(result,calls[1]);self.assertEqual(guider.picture_text_result['status'],'unresolved')
 def test_sidecar_setup_write_failure_is_advisory_and_duplicate_never_overwrites(self):
  cond,ticket=self.encode();guider=self.make_guider(cond,ticket)
  # Disk failure is injected below the code-pinned writer, preserving its implementation.
  original_replace=PARENT.os.replace
  def refuse_replace(source,target):
   if 'picture-text-v1' in str(target):raise OSError('fixture index unavailable')
   return original_replace(source,target)
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder,patch.object(PARENT.os,'replace',side_effect=refuse_replace):
   result,calls=self.sample(guider,folder);self.assertIs(result,calls[1]);self.assertEqual(guider.picture_text_result['status'],'unresolved')
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder:
   self.sample(guider,folder);index=next(Path(folder).rglob('picture-text-v1/index.json'));saved=index.read_bytes()
   # Parent's other streams enforce the same duplicate-label contract. An explicit
   # second sidecar constructor cannot replace the existing descriptor or tensor.
   with self.assertRaisesRegex(RuntimeError,'already recorded'):
    PARENT._Stream(str(index.parents[2]),'stage1','picture-text-v1',{})
   self.assertEqual(index.read_bytes(),saved)
 def test_manifest_original_exception_preserved(self):
  expected=OSError('original manifest write failure')
  with tempfile.TemporaryDirectory(prefix='attention-stream-sidecar-') as folder,patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),patch.object(PARENT.os,'replace',side_effect=expected),CONTEXT('sidecar-manifest-error','manifest-9'):
   try:self.core.CockpitAttentionManifestV1().declare({'samples':object()},self.core.PACK_SHA256,self.core.PARENT_SHA);self.fail('original must throw')
   except OSError as actual:self.assertIs(actual,expected)
 def test_parent_configuration_and_conditioning_identity_are_unchanged(self):
  cond,ticket=self.encode();actual=self.make_guider(cond,ticket,cfg=1.25,probe_blocks='2, 0',record_real=True)
  expected=PARENT.CockpitObservingGuider().get_guider(actual.model_patcher,cond,cond,1.25,'stage1',False,False,False,False,False,'2, 0',True,'alone')[0]
  for key in ('cfg','label','arms','probe_blocks','record_real','real_pass'):self.assertEqual(getattr(actual,key),getattr(expected,key))
  self.assertIs(actual.model_options,expected.model_options)
  for key in ('positive','negative'):
   self.assertEqual(set(actual.original_conds[key][0]),set(expected.original_conds[key][0]))
   self.assertIs(actual.original_conds[key][0]['cross_attn'],expected.original_conds[key][0]['cross_attn'])
 def test_existing_parent_configuration_error_is_preserved(self):
  cond,ticket=self.encode()
  with self.assertRaisesRegex(ValueError,'label must'):self.make_guider(cond,ticket,label='../bad')

def proof_suite(context):
 globals().update(context);return unittest.defaultTestLoader.loadTestsFromTestCase(SidecarProof)
