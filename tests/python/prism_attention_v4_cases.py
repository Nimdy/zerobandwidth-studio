"""Actual production model flags and actual conversion/sampler owners; tiny CPU weights."""
import copy,json,types,unittest,tempfile,base64,hashlib,sys,contextlib
from pathlib import Path
from unittest.mock import patch
import torch

class FullModelProof(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  CLIP_CASE.ClipSchedulingProof.setUpClass()
  import comfy.supported_models as configs
  import comfy.model_base as models
  cls.config={**MODEL_CONFIG['transformer'],'in_channels':8,'audio_in_channels':128,'cross_attention_dim':8,'audio_cross_attention_dim':8,'attention_head_dim':4,'audio_attention_head_dim':4,'num_attention_heads':2,'audio_num_attention_heads':2,'caption_channels':8,'num_layers':1,'connector_attention_head_dim':4,'connector_num_attention_heads':2,'connector_num_layers':1,'audio_connector_attention_head_dim':4,'audio_connector_num_attention_heads':2,'dtype':torch.bfloat16}
  config=configs.LTXAV(cls.config);config.manual_cast_dtype=torch.bfloat16;config.custom_operations=torch.nn
  cls.base_model=models.LTXAV(config,device='cpu')
  cls.model=cls.base_model.diffusion_model
  with torch.random.fork_rng(devices=[]),torch.no_grad():
   torch.manual_seed(1904)
   for value in cls.model.parameters():value.uniform_(-.1,.1)
  cls.x=torch.linspace(-.4,.4,48).reshape(1,8,1,2,3);cls.audio=torch.zeros(1,8,1,16)
 def setUp(self):
  self.clipcase=CLIP_CASE.ClipSchedulingProof('test_actual_clip_and_sdclip_chain_token_rows_return_input_rng');self.clip=self.clipcase.make_clip()
  self.core=SIDECAR
 def encode(self,case):
  run=case['sourceSnapshot']['runId'];wire=case['wire']
  with CONTEXT(run,'1007'),self.clipcase.residency(self.clip),torch.no_grad():return self.core.CockpitAttentionEncodeV4().encode(self.clip,wire['prompt'],wire['spansJson'])
 def guider(self,positive,negative,ticket,stage,case,observed=True):
  from comfy.model_patcher import ModelPatcher
  p=ModelPatcher(self.base_model,torch.device('cpu'),torch.device('cpu'));p.pre_run()
  gi=case['compiledGraph']['1022' if stage=='stage1' else '1110']['inputs']
  if not observed:
   g=PARENT.ObservingGuider(p);g.set_conds(positive,negative);g.set_cfg(gi['cfg']);g.configure(label=stage,arms=(),probe_blocks=PARENT.parse_blocks(gi['probe_blocks']),real_pass=gi['real_pass'],record_real=gi['record_real'],unprompted=None);return g
  return self.core.CockpitAttentionGuiderV4().get_guider(p,positive,negative,gi['cfg'],stage,False,False,False,False,False,gi['probe_blocks'],gi['record_real'],gi['real_pass'],ticket,gi['block_index'],gi['callback_index'],gi['query_rows_json'])[0]
 def sample(self,guider,folder,run,stage):
  import comfy.samplers as samplers
  import comfy.utils as utils
  trace=[];base_model=self.base_model;calls={'model':0,'target':0,'caption':0,'adaln':0}
  codes={base_model.diffusion_model.forward.__func__.__code__:'model',base_model.diffusion_model.transformer_blocks[0].attn2.forward.__func__.__code__:'target',base_model.diffusion_model.caption_projection.__code__:'caption'}
  import comfy.ldm.lightricks.model as model_module
  codes[model_module.apply_cross_attention_adaln.__code__]='adaln'
  old_profile=sys.getprofile()
  def profile(frame,event,value):
   if event=='call' and frame.f_code in codes:
    key=codes[frame.f_code]
    if key!='target' or frame.f_locals.get('self') is base_model.diffusion_model.transformer_blocks[0].attn2:calls[key]+=1
  latent,shapes=utils.pack_latents([self.x,self.audio]);noise=torch.zeros_like(latent)
  # Replace only residency/CFG outer setup: actual condition conversion, full
  # BaseModel/AV forward, CFG evaluation, KSAMPLER and Euler callback run below.
  def cpu_shell(owner,noise,latent_image,sampler,sigmas,denoise_mask=None,callback=None,disable_pbar=False,seed=None):
   owner.inner_model=base_model;base_model.latent_shapes=shapes
   owner.conds=samplers.process_conds(base_model,noise,{k:[x.copy() for x in rows] for k,rows in owner.original_conds.items()},torch.device('cpu'),latent_image,None,seed,latent_shapes=shapes)
   trace.append({'conditioningDtype':str(owner.conds['positive'][0]['model_conds']['c_crossattn'].cond.dtype)})
   result=sampler.sample(owner,sigmas,{'model_options':{},'seed':seed},callback,noise,latent_image,disable_pbar=True)
   trace.append(result);return result
  sampler=samplers.ksampler('euler' if stage=='stage1' else 'euler_ancestral');callbacks=[]
  with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),patch.object(samplers.CFGGuider,'sample',cpu_shell),CONTEXT(run,'1023' if stage=='stage1' else '1111'),torch.no_grad():
   try:
    sys.setprofile(profile);out=guider.sample(noise,latent,sampler,torch.tensor([1.,0.]),callback=lambda *args:callbacks.append(args),seed=77)
   finally:sys.setprofile(old_profile)
  trace.insert(1,calls)
  self.assertIs(out,trace[-1]);self.assertEqual(len(callbacks),1);self.assertEqual(callbacks[0][0],0)
  return out,trace,callbacks
 def conditioned(self,case):
  run=case['sourceSnapshot']['runId'];positive,ticket=self.encode(case)
  self.assertEqual(ticket.status(),'witnessed',ticket.reason)
  import nodes
  with self.clipcase.residency(self.clip),torch.no_grad():negative=nodes.CLIPTextEncode().encode(self.clip,case['compiledGraph']['1008']['inputs']['text'])[0]
  with CONTEXT(run,'1006'):result=self.core.conditioning.CockpitAttentionConditioningV4.execute(positive,negative,24.0,ticket)
  return result,ticket
 def test_actual_bf16_conversion_full_forward_two_guiders_and_sampler_callbacks(self):
  case=COMPILED_WIRE['cases'][2];run=case['sourceSnapshot']['runId'];result,ticket=self.conditioned(case)
  with tempfile.TemporaryDirectory(prefix='attention-stream-v4-full-') as folder:
   for stage in ('stage1','stage2'):
    guider=self.guider(result[0],result[1],ticket,stage,case);out,trace,callbacks=self.sample(guider,folder,run,stage)
    self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
    self.assertEqual(trace[0]['conditioningDtype'],'torch.bfloat16');self.assertEqual(trace[1],{'model':1,'target':1,'caption':2,'adaln':2})
    witness=guider.picture_text_result['witness'];self.assertEqual(witness['schema'],'cockpit-picture-text-witness/v2');self.assertEqual(witness['contextTransform']['output'],witness['targetContext']);self.assertEqual(witness['contextTransform']['input'],witness['preparedContext']);self.assertNotEqual(witness['targetContext']['sha256'],witness['preparedContext']['sha256'])
    self.assertEqual(witness['targetContext']['dtype'],'bfloat16');self.assertEqual(witness['capture']['actual']['sourceDtype'],'bfloat16');self.assertEqual(witness['capture']['actual']['backend'],'attention_pytorch');self.assertEqual(witness['callback']['evaluationIndices'],[0])
   with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT(run,'1230'):
    self.core.CockpitAttentionManifestV4().declare({'samples':out},self.core.PACK_SHA256,self.core.PARENT_SHA);manifest=PARENT.collect_manifest(run)
   self.assertTrue(manifest['verified'],manifest['problems'])
   records={str(path.relative_to(folder)):base64.b64encode(path.read_bytes()).decode() for path in Path(folder).rglob('*') if path.is_file()}
   EXAMPLES.append({'kind':'v4-production-flags-original-compiled-wire','wireProof':{'utf8':COMPILED_WIRE_UTF8,'sha256':hashlib.sha256(COMPILED_WIRE_UTF8.encode()).hexdigest(),'caseIndex':2},'manifest':manifest,'fileBytesBase64':records,'runtime':self.core.provenance(PARENT),'modelConfig':MODEL_CONFIG,'scope':'Actual production flags, pinned encoder factories, original TS DTO, model_base.LTXAV BF16 conditioning conversion, ModelPatcher, full tiny AV forward and KSAMPLER Euler/Euler-ancestral callbacks, parent writer/manifest. Tiny synthetic weights and dimensions; CFG residency shell replaces device loading only. No production weight/GPU/full graph or semantic claim.'})
  self.assertFalse(torch.cuda.is_initialized())

 def test_control_and_observed_outputs_rng_calls_and_original_objects_identical(self):
  case=COMPILED_WIRE['cases'][0];run=case['sourceSnapshot']['runId'];result,ticket=self.conditioned(case)
  with tempfile.TemporaryDirectory(prefix='attention-stream-v4-parity-') as folder:
   for stage in ('stage1','stage2'):
    rng=torch.random.get_rng_state().clone();parent=self.guider(result[0],result[1],ticket,stage,case,False)
    with tempfile.TemporaryDirectory(prefix='attention-stream-v4-control-') as control_folder:before,trace0,_=self.sample(parent,control_folder,run,stage)
    after0=torch.random.get_rng_state().clone();torch.random.set_rng_state(rng)
    observed=self.guider(result[0],result[1],ticket,stage,case);after,trace1,_=self.sample(observed,folder,run,stage)
    self.assertTrue(torch.equal(before,after));self.assertTrue(torch.equal(after0,torch.random.get_rng_state()));self.assertEqual(trace0[1],trace1[1]);self.assertEqual(observed.picture_text_result['status'],'witnessed')
    for owner,name in ((self.model,'preprocess_text_embeds'),(self.model,'_process_input'),(self.model,'_prepare_context'),(self.model.transformer_blocks[0],'_apply_text_cross_attention')):self.assertNotIn(name,owner.__dict__)
    for child in self.model.modules():self.assertFalse(child._forward_hooks);self.assertFalse(child._forward_pre_hooks)
 def test_all_original_compiler_unicode_and_integral_wire_cases_full_forward(self):
  for case in COMPILED_WIRE['cases']:
   with self.subTest(case=case['sourceSnapshot']['runId']):
    run=case['sourceSnapshot']['runId'];result,ticket=self.conditioned(case)
    self.assertEqual(ticket.spans_json,case['wire']['spansJson'])
    with tempfile.TemporaryDirectory(prefix='attention-stream-v4-wire-') as folder:
     for stage in ('stage1','stage2'):
      g=self.guider(result[0],result[1],ticket,stage,case);self.sample(g,folder,run,stage)
      self.assertEqual(g.picture_text_result['status'],'witnessed',g.picture_text_result)
      w=g.picture_text_result['witness'];self.assertEqual([{k:v[k] for k in ('text','startUtf16','endUtf16')} for v in w['mapping']['groups']],json.loads(case['wire']['spansJson']));self.assertEqual(w['capture']['target']['queryRows'],[0,3,5])
 def test_four_packs_remain_distinct_loaded_classes_tickets_and_visible_versions(self):
  import sys
  for kind in ('Encode','Conditioning','Guider','Manifest'):
   values=[NODES.NODE_CLASS_MAPPINGS['CockpitAttention'+kind+'V'+str(v)] for v in range(1,5)];self.assertEqual(len(set(values)),4)
   for v,mappings in [(1,V1_MAPPINGS),(2,V2_MAPPINGS),(3,V3_MAPPINGS)]:self.assertIs(values[v-1],mappings['CockpitAttention'+kind+'V'+str(v)])
   self.assertIn('v4',self.core.NODE_DISPLAY_NAME_MAPPINGS['CockpitAttention'+kind+'V4'])
  tickets=[sys.modules[NODES.NODE_CLASS_MAPPINGS['CockpitAttentionEncodeV'+str(v)].__module__].Ticket for v in range(1,5)];self.assertEqual(len(set(tickets)),4)
  self.assertEqual(self.core.CockpitAttentionEncodeV4.RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V4');self.assertEqual(self.core.conditioning.CockpitAttentionConditioningV4.GET_SCHEMA().category,'cockpit/attention-v4')
 def test_identity_lambda_original_function_and_loaded_helper_code_are_required(self):
  guard=lambda:self.core.model_contract(PARENT,RUNTIME,self.model,0)
  self.assertIs(guard()[0],self.model.caption_projection)
  with patch.object(self.model,'caption_projection',lambda a:a):
   with self.assertRaisesRegex(ValueError,'loaded method differs'):guard()
  import comfy.ldm.lightricks.model as mm
  import comfy.ldm.lightricks.av_model as av
  original=mm.apply_cross_attention_adaln
  def copy(*a,**k):return original(*a,**k)
  with patch.object(mm,'apply_cross_attention_adaln',copy),patch.object(av,'apply_cross_attention_adaln',copy):
   with self.assertRaisesRegex(ValueError,'loaded method differs'):guard()
  for name in ('caption_proj_before_connector','cross_attention_adaln'):
   with patch.object(self.model,name,False):
    with self.assertRaisesRegex(ValueError,'configuration'):guard()
  self.assertIs(guard()[0],self.model.caption_projection)
 def fault_run(self,alter,reason):
  case=COMPILED_WIRE['cases'][1];run=case['sourceSnapshot']['runId'];result,ticket=self.conditioned(case)
  g=self.guider(result[0],result[1],ticket,'stage1',case)
  with tempfile.TemporaryDirectory(prefix='attention-stream-v4-fault-') as folder,alter():
   self.sample(g,folder,run,'stage1')
  self.assertEqual(g.picture_text_result['status'],'unresolved',g.picture_text_result);self.assertIn(reason,g.picture_text_result['reason']);self.assertIsNone(g.picture_text_result['witness'])
  return g
 def test_transformed_target_formula_guard_rejects_same_shape_wrong_bytes(self):
  original=self.core.bridge.StageWitness._target
  def wrong(owner,module,args,kwargs):
   value=args[1] if len(args)>1 else kwargs['context'];changed=value+torch.ones_like(value)
   if len(args)>1:return original(owner,module,(args[0],changed,*args[2:]),kwargs)
   return original(owner,module,args,{**kwargs,'context':changed})
  self.fault_run(lambda:patch.object(self.core.bridge.StageWitness,'_target',wrong),'target differs from pinned formula')
 def test_prepared_context_clone_is_not_owned_input_even_when_bytes_equal(self):
  original=self.core.bridge.StageWitness._text_attention
  def copied(owner,call,x,context,*a,**kw):return original(owner,call,x,context.clone(),*a,**kw)
  self.fault_run(lambda:patch.object(self.core.bridge.StageWitness,'_text_attention',copied),'not the prepared context')
 def test_observed_original_operands_cannot_change_before_target(self):
  original=self.core.bridge.StageWitness._target
  def changed(owner,module,args,kwargs):
   scope=owner.transform_scope
   if scope is not None:scope['promptTime'].add_(1)
   return original(owner,module,args,kwargs)
  self.fault_run(lambda:patch.object(self.core.bridge.StageWitness,'_target',changed),'operands changed')
 def test_repeated_target_does_not_claim_one_call(self):
  original=self.core.bridge.StageWitness._target
  def repeated(owner,module,args,kwargs):original(owner,module,args,kwargs);return original(owner,module,args,kwargs)
  self.fault_run(lambda:patch.object(self.core.bridge.StageWitness,'_target',repeated),'target context missing or repeated')
 def test_backend_capture_dtype_must_match_actual_target_context(self):
  original=self.core.observer.PictureTextObserver.finish_callback
  def changed(owner,*a,**kw):
   result=original(owner,*a,**kw)
   if result['status']=='captured':result['actual']['sourceDtype']='float32'
   return result
  self.fault_run(lambda:patch.object(self.core.observer.PictureTextObserver,'finish_callback',changed),'backend dtype differs')
 def test_original_forward_exception_preserved_and_scopes_removed(self):
  case=COMPILED_WIRE['cases'][1];run=case['sourceSnapshot']['runId'];result,ticket=self.conditioned(case);g=self.guider(result[0],result[1],ticket,'stage1',case)
  expected=RuntimeError('synthetic full-forward failure');calls=[]
  def failing(module,args):calls.append(1);raise expected
  handle=self.model.transformer_blocks[0].attn2.register_forward_pre_hook(failing)
  try:
   with tempfile.TemporaryDirectory(prefix='attention-stream-v4-exception-') as folder:
    try:self.sample(g,folder,run,'stage1');self.fail('must raise original exception')
    except RuntimeError as error:self.assertIs(error,expected)
  finally:handle.remove()
  self.assertEqual(calls,[1]);self.assertEqual(g.picture_text_result['status'],'unresolved')
  for owner,name in ((self.model,'preprocess_text_embeds'),(self.model,'_process_input'),(self.model,'_prepare_context'),(self.model.transformer_blocks[0],'_apply_text_cross_attention')):self.assertNotIn(name,owner.__dict__)
 def test_context_cap_accepts_actual_bf16_layout_and_refuses_float32(self):
  value=torch.zeros(1,1024,6144,dtype=torch.bfloat16);self.assertEqual(self.core.bridge.stamp(value)['shape'],[1,1024,6144]);self.assertEqual(value.numel()*value.element_size(),12582912)
  with self.assertRaisesRegex(ValueError,'byte cap'):self.core.bridge.stamp(torch.zeros(1,1024,6144,dtype=torch.float32))
  self.assertEqual(self.core.bridge.MAX_CONTEXT_BYTES,16*1024*1024)

def install(context):
 globals().update(context)
 return unittest.defaultTestLoader.loadTestsFromTestCase(FullModelProof)
