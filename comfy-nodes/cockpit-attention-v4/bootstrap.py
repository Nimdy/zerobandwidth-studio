"""Unqualified sidecar wiring. No parent alias import, cache busting, or extra model call."""
from __future__ import annotations
import contextlib
import hashlib
import importlib
import json
import os
from pathlib import Path
import stat
import sys
import types
import torch
from . import pack_hash
_IMPORTED_FILES=pack_hash.snapshot(str(Path(__file__).parent))
from . import observer, bridge

NAME='cockpit-attention-v4'
PARENT_SHA='d51515ad8f74fb7407c5f89720e864954189d376f460bcdf8d9561291d9e6fb1'
PARENT_FILES={'__init__.py':'f8959c28c5cdc0830a143fb2855c388192fb1b337c4a86359c211ffbd8ea50c6','taps.py':'4500dc3fbd6435394198d488fd54682b45a3d414824aca28bb4e5f1fc1e0d1a5','pack_hash.py':'8cc1c26a5eca2f21c7ac9ee17275ad38c67f5146df108a7c823598f3c996021d'}
NODES_SHA='bc13c5b30448ab9af58491a07c343b21c5300bb952bb22d2552b1c7c8194ac35'
def need(ok,reason):
 if not ok:raise ValueError(reason)
def sha(data):return hashlib.sha256(data).hexdigest()
def bounded(path,limit=2*1024*1024):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  before=os.fstat(fd);need(stat.S_ISREG(before.st_mode) and 0<before.st_size<=limit,'source is not bounded regular bytes')
  pieces=[];left=before.st_size
  while left:
   data=os.read(fd,min(left,65536));need(data,'source ended early');pieces.append(data);left-=len(data)
  after=os.fstat(fd);need((before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns),'source changed during read')
  return b''.join(pieces)
 finally:os.close(fd)
def code_at(code,*names):
 for name in names:
  matches=[c for c in code.co_consts if isinstance(c,types.CodeType) and c.co_name==name];need(len(matches)==1,'pinned definition missing');code=matches[0]
 return code
def code_signature(code):
 # marshal bytes depend on intern/reference bookkeeping, so compare every executable code field.
 constants=tuple(code_signature(v) if isinstance(v,types.CodeType) else v for v in code.co_consts)
 fields=('co_nlocals','co_stacksize','co_code','co_names','co_varnames','co_freevars','co_cellvars','co_flags','co_argcount','co_posonlyargcount','co_kwonlyargcount','co_filename','co_name','co_qualname','co_firstlineno','co_linetable','co_exceptiontable')
 return constants,tuple(getattr(code,k) for k in fields)
def check_function(function,code,globals_dict):
 need(isinstance(function,types.FunctionType) and function.__globals__ is globals_dict and code_signature(function.__code__)==code_signature(code),'loaded method differs from pinned source')
def verify_class(cls,code,globals_dict):
 need(isinstance(cls,type),'loaded class missing')
 for method in (c for c in code.co_consts if isinstance(c,types.CodeType)):
  live=cls.__dict__.get(method.co_name)
  if isinstance(live,(classmethod,staticmethod)):live=live.__func__
  check_function(live,method,globals_dict)

def resolve_parent(mapping=None):
 """Only the current global mapping establishes which already-loaded pack owns the nodes."""
 if mapping is None:
  nodes=sys.modules.get('nodes');need(nodes is not None,'Comfy nodes registry is not loaded');mapping=nodes.NODE_CLASS_MAPPINGS
 cls=mapping.get('CockpitObservingGuider');need(isinstance(cls,type),'parent CockpitObservingGuider is not loaded')
 module=sys.modules.get(cls.__module__);need(module is not None and getattr(module,'CockpitObservingGuider',None) is cls,'mapped class does not own its loaded module')
 path=Path(module.__file__);need(path.name=='taps.py' and not path.is_symlink(),'parent module location differs')
 contents={name:bounded(path.parent/name) for name in PARENT_FILES}
 need(all(sha(contents[n])==v for n,v in PARENT_FILES.items()),'parent pack source bytes differ')
 # The actual loaded pack's hasher is itself checked, including the code object.
 hash_module=sys.modules.get(module.pack_sha256.__module__);need(hash_module is not None,'loaded parent hash owner missing')
 hash_code=compile(contents['pack_hash.py'],hash_module.__file__,'exec',dont_inherit=True)
 for name in ('pack_files','file_sha256','pack_sha256','_excluded'):check_function(getattr(hash_module,name),code_at(hash_code,name),hash_module.__dict__)
 need(module.pack_sha256 is hash_module.pack_sha256 and module.file_sha256 is hash_module.file_sha256,'parent hash aliases differ')
 need(module.PACK_SHA256==PARENT_SHA and module.pack_sha256(str(path.parent))==PARENT_SHA,'parent pack identity differs')
 code=compile(contents['taps.py'],module.__file__,'exec',dont_inherit=True)
 for name in ('CockpitObservingGuider','CockpitLatentTap','CockpitTapManifest'):
  need(mapping.get(name) is getattr(module,name) and module.NODE_CLASS_MAPPINGS.get(name) is getattr(module,name),'parent registered node identity differs')
 for name in ('CockpitObservingGuider','CockpitTapManifest','ObservingGuider','_Stream'):verify_class(getattr(module,name),code_at(code,name),module.__dict__)
 for name in ('open_session','current_prompt','collect_manifest','write_manifest','ui_entries','_atomic_json'):check_function(getattr(module,name),code_at(code,name),module.__dict__)
 return module

_LOADED=pack_hash.files_sha256(_IMPORTED_FILES)
PACK_SHA256=pack_hash.snapshot_sha256(_IMPORTED_FILES)
need(pack_hash.pack_sha256(str(Path(__file__).parent))==PACK_SHA256,'sidecar source changed during load')
del _IMPORTED_FILES
def provenance(parent):
 need(pack_hash.pack_sha256(str(Path(__file__).parent))==PACK_SHA256,'sidecar source changed after load')
 return {'name':NAME,'sha256':PACK_SHA256,'parentPackSha256':PARENT_SHA,'files':dict(_LOADED)}
def registry():
 module=sys.modules.get('nodes');need(module is not None,'Comfy nodes registry unavailable');return module.NODE_CLASS_MAPPINGS

def runtime(parent):
 root=Path(parent.comfyui_root())
 for rel,want in bridge.BRIDGE_PINNED_SOURCES.items():need(sha(bounded(root/rel))==want,'Comfy witness source differs: '+rel)
 node_module=sys.modules.get('nodes');need(node_module is not None and Path(node_module.__file__).resolve()==(root/'nodes.py').resolve(),'loaded core node module differs')
 raw=bounded(root/'nodes.py');need(sha(raw)==NODES_SHA,'core encoder node bytes differ')
 encoder=registry().get('CLIPTextEncode');need(encoder is getattr(node_module,'CLIPTextEncode',None),'registered core encoder differs')
 verify_class(encoder,code_at(compile(raw,node_module.__file__,'exec',dont_inherit=True),'CLIPTextEncode'),node_module.__dict__)
 # These are class definitions only; never a model constructor or alternate backend.
 return types.SimpleNamespace(encoder=encoder,clip=importlib.import_module('comfy.sd').CLIP,
  te=importlib.import_module('comfy.text_encoders.lt').LTXAVTEModel,
  model=importlib.import_module('comfy.ldm.lightricks.av_model').LTXAVModel,
  patchifier=importlib.import_module('comfy.ldm.lightricks.symmetric_patchifier').SymmetricPatchifier,
  connector=importlib.import_module('comfy.ldm.lightricks.embeddings_connector').Embeddings1DConnector,
  attention=importlib.import_module('comfy.ldm.lightricks.model').CrossAttention)

def model_contract(parent,rt,model,block_index):
 """Only the pinned LTX2.5 identity-caption and ADaLN path is witnessed."""
 root=Path(parent.comfyui_root())
 modules={}
 for rel,name in (('comfy/ldm/lightricks/model.py','comfy.ldm.lightricks.model'),('comfy/ldm/lightricks/av_model.py','comfy.ldm.lightricks.av_model')):
  module=sys.modules.get(name);need(module is not None and Path(module.__file__).resolve()==(root/rel).resolve(),'LTX model module differs')
  raw=bounded(root/rel);need(sha(raw)==bridge.BRIDGE_PINNED_SOURCES[rel],'LTX model source differs')
  modules[name]=(module,compile(raw,module.__file__,'exec',dont_inherit=True))
 base,base_code=modules['comfy.ldm.lightricks.model'];av,av_code=modules['comfy.ldm.lightricks.av_model']
 need(rt.model is av.LTXAVModel and type(model) is rt.model and rt.attention is base.CrossAttention,'LTX model class differs')
 for cls,code,module in ((base.LTXBaseModel,code_at(base_code,'LTXBaseModel'),base),(base.CrossAttention,code_at(base_code,'CrossAttention'),base),(av.LTXAVModel,code_at(av_code,'LTXAVModel'),av),(av.BasicAVTransformerBlock,code_at(av_code,'BasicAVTransformerBlock'),av)):
  verify_class(cls,code,module.__dict__)
 check_function(base.apply_cross_attention_adaln,code_at(base_code,'apply_cross_attention_adaln'),base.__dict__)
 need(av.apply_cross_attention_adaln is base.apply_cross_attention_adaln,'LTX ADaLN helper alias differs')
 need(model.caption_proj_before_connector is True and model.caption_projection_first_linear is False and model.cross_attention_adaln is True,'unsupported LTX caption/ADaLN configuration')
 projection=model.caption_projection
 check_function(projection,code_at(base_code,'LTXBaseModel','_init_common_components','<lambda>'),base.__dict__)
 need(projection.__closure__ is None and projection.__defaults__ is None and projection.__kwdefaults__ is None and not projection.__dict__,'LTX caption identity function differs')
 need(type(block_index) is int and 0<=block_index<len(model.transformer_blocks),'LTX target block is unavailable')
 block=model.transformer_blocks[block_index]
 need(type(block) is av.BasicAVTransformerBlock and block.cross_attention_adaln is True and model.use_prompt_adaln_single is True,'unsupported LTX target ADaLN configuration')
 need(type(block.attn2) is rt.attention and block.attn2 is model.get_submodule(f'transformer_blocks.{block_index}.attn2'),'LTX target identity differs')
 return projection,av.BasicAVTransformerBlock

def encoder_reason(ticket):
 """Expose only code-owned, bounded reasons; exception text can contain source text."""
 reason=getattr(ticket,'reason',None)
 known={
  'encode not witnessed','foreign CLIP wrapper','foreign LTX encoder',
  'selected span prompt exceeds bounds','selected span prompt has unpaired surrogate','selected span JSON exceeds bounds',
  'selected span JSON is invalid','selected span fields differ','selected span offsets are invalid','selected span splits a surrogate pair',
  'selected span quote differs','selected span is duplicated','selected span mapping changed',
  'multiple scheduled encode calls','tokenizer tensor is not bounded CPU bytes','tokenizer raw bytes differ','selected spans exceed bounds',
  'actual tokenizer configuration differs','tokenizer bytes not pinned','multiple or foreign token batches','only one bounded token batch is witnessed',
  'encoder token axis unresolved','actual encoder attention mask missing','actual encoder mask differs from executed token rows',
  'projection has no unique encoder witness','projection did not receive exactly the unpadded rows','scheduled, repeated or foreign encoding',
  'unsupported encoder projection mode','unprocessed conditioning provenance missing','projected encoder rows differ',
  'encoding was not uniquely observed','multiple scheduled conditionings unsupported','conditioning is not the observed encoder result',
  'conditioning lost unprocessed flag','conditioning schedules, hooks or transforms unsupported','conditioning changed after encode',
  'token offsets do not describe actual executed rows','witness tensor byte cap exceeded','pre-existing module hooks/forward override are unresolved',
  'loaded method differs from pinned source','loaded class missing','pinned definition missing',
  'LTX encoder factory source or module differs','LTX encoder must be the pinned factory subclass','LTX encoder factory closure differs',
  'LTX encoder factory metadata exceeds bound','LTX encoder factory parameters differ','LTX encoder factory child differs',
  'LTX encoder factory class differs','LTX encoder instance differs from factory parameters','LTX encoder projection differs from factory parameters',
  'Gemma encoder source or module differs','Gemma encoder factory class differs','Gemma encoder factory variant differs',
 }
 for name in ('encode_from_tokens_scheduled','encode_token_weights'):
  known.add('method implementation differs: '+name);known.add('method already has a scoped owner: '+name)
 return reason if type(reason) is str and reason in known else 'unclassified encoder observation refusal'

def factory_encoder(parent,rt,te):
 """Validate a loaded ltxav_te factory result, without constructing any model.

 File pins alone do not identify the loaded base, nested initializer or closure.
 The original factory is called only to create a comparison CLASS; no initializer
 executes here. A subclass supplied by a caller is not an encoder authority.
 """
 root=Path(parent.comfyui_root());lt=sys.modules.get('comfy.text_encoders.lt')
 need(lt is not None and rt.te is lt.LTXAVTEModel and Path(lt.__file__).resolve()==(root/'comfy/text_encoders/lt.py').resolve(),'LTX encoder factory source or module differs')
 raw=bounded(root/'comfy/text_encoders/lt.py')
 need(sha(raw)==bridge.BRIDGE_PINNED_SOURCES['comfy/text_encoders/lt.py'],'LTX encoder factory source or module differs')
 compiled=compile(raw,lt.__file__,'exec',dont_inherit=True)
 verify_class(rt.te,code_at(compiled,'LTXAVTEModel'),lt.__dict__)
 check_function(lt.ltxav_te,code_at(compiled,'ltxav_te'),lt.__dict__)
 cls=type(te)
 need(cls is not rt.te and cls.__bases__==(rt.te,) and cls.__module__==lt.__name__,'LTX encoder must be the pinned factory subclass')
 init=cls.__dict__.get('__init__')
 check_function(init,code_at(compiled,'ltxav_te','LTXAVTEModel_','__init__'),lt.__dict__)
 names=init.__code__.co_freevars;cells=init.__closure__
 need(cells is not None and len(cells)==len(names),'LTX encoder factory closure differs')
 values={name:cell.cell_contents for name,cell in zip(names,cells)}
 expected={'__class__','audio_projection_bias','audio_projection_dim','dtype_llama','llama_quantization_metadata','text_encoder_key','text_encoder_model','text_projection_type','video_projection_bias','video_projection_dim'}
 need(set(values)==expected and values.pop('__class__') is cls,'LTX encoder factory closure differs')
 need(values['dtype_llama'] is None or isinstance(values['dtype_llama'],torch.dtype),'LTX encoder factory parameters differ')
 metadata=values['llama_quantization_metadata']
 need(metadata is None or type(metadata) is dict,'LTX encoder factory parameters differ')
 # Metadata is copied by the original constructor; it is not provenance or model identity.
 try:metadata_json=json.dumps(metadata,allow_nan=False,sort_keys=True)
 except (TypeError,ValueError):raise ValueError('LTX encoder factory parameters differ') from None
 need(len(metadata_json.encode())<=65536,'LTX encoder factory metadata exceeds bound')
 need(values['text_encoder_key']=='gemma4' and values['text_projection_type'] in ('single_linear','dual_linear'),'LTX encoder factory parameters differ')
 need(all(type(values[k]) is int and 0<values[k]<=16384 for k in ('video_projection_dim','audio_projection_dim')),'LTX encoder factory parameters differ')
 need(values['video_projection_bias'] is None or type(values['video_projection_bias']) is bool,'LTX encoder factory parameters differ')
 need(type(values['audio_projection_bias']) is bool,'LTX encoder factory parameters differ')
 gemma=sys.modules.get('comfy.text_encoders.gemma4');sdclip=sys.modules.get('comfy.sd1_clip')
 for module,rel in ((gemma,'comfy/text_encoders/gemma4.py'),(sdclip,'comfy/sd1_clip.py')):
  need(module is not None and Path(module.__file__).resolve()==(root/rel).resolve(),'Gemma encoder source or module differs')
  source=bounded(root/rel);need(sha(source)==bridge.BRIDGE_PINNED_SOURCES[rel],'Gemma encoder source or module differs')
  code=compile(source,module.__file__,'exec',dont_inherit=True)
  if module is gemma:
   for name in ('Gemma4Model','Gemma4UnifiedBase','Gemma4_12B'):verify_class(getattr(module,name),code_at(code,name),module.__dict__)
   check_function(module.gemma4_text_encoder_model,code_at(code,'gemma4_text_encoder_model'),module.__dict__)
  else:verify_class(module.SDClipModel,code_at(code,'SDClipModel'),module.__dict__)
 child=values['text_encoder_model']
 need(isinstance(child,type) and type(te.gemma3_12b) is child,'LTX encoder factory child differs')
 expected_child=gemma.gemma4_text_encoder_model(gemma.Gemma4_12B)
 need(child.__bases__==expected_child.__bases__ and set(child.__dict__)==set(expected_child.__dict__) and all(child.__dict__[k] is v or type(v) is str and child.__dict__[k]==v for k,v in expected_child.__dict__.items()),'Gemma encoder factory class differs')
 need(type(te.gemma3_12b.transformer) is gemma.Gemma4_12B,'Gemma encoder factory variant differs')
 expected_class=lt.ltxav_te(**values)
 need(set(cls.__dict__)==set(expected_class.__dict__) and all(k=='__init__' or cls.__dict__[k]==v for k,v in expected_class.__dict__.items()),'LTX encoder factory class differs')
 need(init.__defaults__==expected_class.__init__.__defaults__ and init.__kwdefaults__==expected_class.__init__.__kwdefaults__,'LTX encoder factory class differs')
 need(te.text_encoder_key==values['text_encoder_key'] and te.text_projection_type==values['text_projection_type'] and te.compat_mode is False,'LTX encoder instance differs from factory parameters')
 projection=te.text_embedding_projection
 if values['text_projection_type']=='dual_linear':
  need(type(projection) is lt.DualLinearProjection,'LTX encoder projection differs from factory parameters')
  verify_class(lt.DualLinearProjection,code_at(compiled,'DualLinearProjection'),lt.__dict__)
  shapes=((projection.video_aggregate_embed,values['video_projection_dim'],True if values['video_projection_bias'] is None else values['video_projection_bias']),(projection.audio_aggregate_embed,values['audio_projection_dim'],values['audio_projection_bias']))
 else:shapes=((projection,values['video_projection_dim'],False if values['video_projection_bias'] is None else values['video_projection_bias']),)
 need(all(p.out_features==width and (p.bias is not None)==bias for p,width,bias in shapes),'LTX encoder projection differs from factory parameters')
 return cls


def json_integer(value):
 """JavaScript Number.isSafeInteger semantics within the bounded wire domains."""
 return type(value) is int or type(value) is float and value.is_integer()

def wire_rows(value):
 need(type(value) is str and 0<len(value)<=4096,'query row JSON exceeds bounds')
 try:rows=json.loads(value)
 except (TypeError,ValueError,RecursionError):raise ValueError('query row JSON is invalid') from None
 need(type(rows) is list and 1<=len(rows)<=8 and all(json_integer(n) and 0<=n<=131071 for n in rows),'query rows out of bounds')
 result=[int(n) for n in rows]
 need(len(set(result))==len(result),'query rows are duplicated')
 return result

def wire_spans(prompt,spans_json):
 """Translate the shipped UTF-16 DTO once; retain exact words and wire bytes.

 Observer internals use Python code-point offsets. JSON aliases, normalization
 and offsets inside a surrogate pair cannot establish that relationship.
 """
 need(type(prompt) is str and len(prompt)<=16384,'selected span prompt exceeds bounds')
 boundaries={0:0};units=0
 for index,char in enumerate(prompt):
  value=ord(char);need(not 0xD800<=value<=0xDFFF,'selected span prompt has unpaired surrogate')
  units+=2 if value>0xFFFF else 1;boundaries[units]=index+1
 need(type(spans_json) is str and 0<len(spans_json)<=16384,'selected span JSON exceeds bounds')
 need(sum(2 if ord(c)>0xFFFF else 1 for c in spans_json)<=16384,'selected span JSON exceeds bounds')
 def pairs(items):
  out={}
  for key,value in items:
   need(key not in out,'selected span JSON has duplicate key');out[key]=value
  return out
 try:wire=json.loads(spans_json,object_pairs_hook=pairs,parse_constant=lambda _value:need(False,'selected span JSON is invalid'))
 except (TypeError,ValueError,RecursionError):raise ValueError('selected span JSON is invalid') from None
 need(type(wire) is list and 1<=len(wire)<=6,'selected spans exceed bounds')
 result=[];seen=set()
 for span in wire:
  need(type(span) is dict and set(span)=={'text','startUtf16','endUtf16'},'selected span fields differ')
  a,z=span['startUtf16'],span['endUtf16']
  need(json_integer(a) and json_integer(z) and 0<=a<z<=units,'selected span offsets are invalid')
  a,z=int(a),int(z)  # JSON number spelling is preserved in wire; indices are internal.
  need(a in boundaries and z in boundaries,'selected span splits a surrogate pair')
  need(type(span['text']) is str and prompt[boundaries[a]:boundaries[z]]==span['text'],'selected span quote differs')
  need((a,z) not in seen,'selected span is duplicated');seen.add((a,z))
  result.append({'text':span['text'],'start':boundaries[a],'end':boundaries[z]})
 return result,wire

class Ticket:
 """An in-memory exact encode witness, not a cross-Run cache-origin certificate."""
 def __init__(self,origin,prompt,pack):
  self.origin=origin;self.prompt=prompt;self.pack=pack;self.encoded=None;self.conditioning=None;self.reason='encode not witnessed';self.conditioning_snapshot=None;self.conditioning_transform=None;self.conditioning_transform_attempts=0;self.conditioning_transform_reason=None
 def refuse(self,reason):self.reason=str(reason);self.encoded=None
 def status(self):return 'witnessed' if self.encoded is not None and self.encoded.status=='witnessed' else 'unresolved'

def encode_once(parent,rt,clip,text,spans_json):
 """Delegate the original CLIPTextEncode call once and observe its actual scheduled call."""
 ticket=Ticket(parent.current_prompt(),text,provenance(parent));ticket.spans_json=spans_json;stack=contextlib.ExitStack()
 def scheduled(original,tokens,*args,**kwargs):
  witness=None;scope=contextlib.ExitStack()
  try:
   need(ticket.encoded is None,'multiple scheduled encode calls')
   factory_encoder(parent,rt,clip.cond_stage_model)
   tokenizer_owner=clip.tokenizer.gemma4;raw=tokenizer_owner.tokenizer_json_data
   if isinstance(raw,torch.Tensor):
    need(raw.device.type=='cpu' and raw.dtype==torch.uint8 and raw.numel()<=64*1024*1024,'tokenizer tensor is not bounded CPU bytes');raw=raw.contiguous().numpy().tobytes()
   need(isinstance(raw,bytes) and len(raw)<=64*1024*1024 and sha(raw)==observer.TOKENIZER_SHA256,'tokenizer raw bytes differ')
   tokenizer=tokenizer_owner.tokenizer.tokenizer;spans,selected=wire_spans(text,spans_json)
   witness=bridge.EncoderWitness(prompt=text,tokens=tokens,tokenizer=tokenizer,spans=spans,special_ids={i for i,t in tokenizer.get_added_tokens_decoder().items() if t.special},tokenizer_sha256=sha(raw))
   scope.enter_context(witness.observe(clip.cond_stage_model,rt.te,type(clip.cond_stage_model.gemma3_12b)))
  except Exception as error:scope.close();ticket.refuse(error);witness=None
  # Original return/exception is never caught as a reason to retry.
  with scope:result=original(tokens,*args,**kwargs)
  if witness is not None:
   witness.finish(result,clip.cond_stage_model)
   if witness.status=='witnessed':
    try:need([{k:g[k] for k in ('text','startUtf16','endUtf16')} for g in witness.ticket['mapping']['groups']]==selected,'selected span mapping changed')
    except Exception as error:witness.refuse(error)
   ticket.encoded=witness;ticket.reason=witness.reason
  return result
 try:
  need(type(clip) is rt.clip,'foreign CLIP wrapper')
  stack.enter_context(bridge.method_scope(clip,'encode_from_tokens_scheduled',rt.clip,scheduled))
 except Exception as error:stack.close();ticket.refuse(error)
 with stack:original=rt.encoder().encode(clip,text)
 ticket.conditioning=original[0]
 conditioning.root_snapshot(ticket)
 return original[0],ticket

def stage_for(parent,rt,guider,ticket,block,callback,rows):
 prompt_id,node_id=parent.current_prompt();pack=provenance(parent)
 need(isinstance(ticket,Ticket),'encoder ticket unavailable')
 need(ticket.status()=='witnessed','encoder witness unresolved: '+encoder_reason(ticket))
 need(ticket.origin[0]==prompt_id,'cached conditioning was not encoded for this prompt; persistent origin provenance is unimplemented')
 need(ticket.pack==pack,'conditioning ticket pack differs')
 conditioning_binding=conditioning.binding(ticket,guider._attention_positive,parent)
 need(type(block) is int and 0<=block<=63 and type(callback) is int and 0<=callback<=31,'target selection out of bounds')
 need(isinstance(rows,list) and 1<=len(rows)<=64 and all(type(n) is int and n>=0 for n in rows) and len(set(rows))==len(rows),'query rows out of bounds')
 model=guider.model_patcher.model.diffusion_model;need(type(model) is rt.model,'foreign diffusion model')
 identity={'runId':None,'runBinding':'unresolved-until-receipt','promptId':prompt_id,'samplerNode':node_id,'stage':guider.label}
 def factory(mapping,grid,evaluation,cb):
  return observer.PictureTextObserver(model,rt.attention,block_index=block,selection={'evaluationIndex':evaluation,'callbackIndex':cb,'queryGrid':grid['shape'],'gridOrder':grid['order'],'gridWitness':'executed-patchifier','queryRows':rows},identity={**identity,'passKind':'real'},mapping=mapping,source_hashes=observer.PINNED_SOURCES,pack=pack,observer_sha256=_LOADED['observer.py'])
 caption_identity,block_type=model_contract(parent,rt,model,block)
 witness=bridge.StageWitness(ticket.encoded,model=model,model_type=rt.model,patchifier_type=rt.patchifier,connector_type=rt.connector,cross_attention_type=rt.attention,block_index=block,callback_index=callback,identity=identity,source_hashes=bridge.BRIDGE_PINNED_SOURCES,bridge_sha256=_LOADED['bridge.py'],observer_factory=factory,caption_identity=caption_identity,block_type=block_type,owner_check=lambda:model_contract(parent,rt,model,block))
 return witness,{'attentionSchema':'cockpit-attention-sidecar/v1','sidecar':pack,'identity':identity,'encoderOrigin':{'promptId':ticket.origin[0],'nodeId':ticket.origin[1],'promptSha256':sha(ticket.prompt.encode())},'conditioningBinding':conditioning_binding,'qualification':'CPU conditioning seam research; no GPU parity'}

def guider_type(parent,rt):
 base=bridge.attention_guider_type(parent.ObservingGuider,parent_pack_sha256=parent.PACK_SHA256)
 class SidecarGuider(base):
  def sample(self,*args,**kwargs):
   stream=None;self.picture_text_witness=None;self.picture_text_stream=None;self.picture_text_result={'status':'unresolved','reason':'sidecar setup did not finish','witness':None}
   try:
    # Current execution identity is sampled now, never read from an old encode ticket.
    need(resolve_parent() is parent,'parent registry changed after guider construction')
    prompt_id,node_id=parent.current_prompt()
    header={'attentionSchema':'cockpit-attention-sidecar/v1','sidecar':provenance(parent),'identity':{'runId':None,'runBinding':'unresolved-until-receipt','promptId':prompt_id,'samplerNode':node_id,'stage':self.label},'encoderOrigin':None,'qualification':'CPU bootstrap research only; no graph executor or GPU parity'}
    session=parent.open_session(prompt_id);stream=parent._Stream(session,self.label,'picture-text-v1',header)
    # A current unresolved descriptor uses the same owner even if no tensor is captured.
    witness,header=stage_for(parent,rt,self,self._attention_ticket,*self._attention_selection)
    stream.header.update(header);self.picture_text_witness=witness;self.picture_text_stream=stream
   except Exception as error:self.picture_text_result={'status':'unresolved','reason':str(error),'witness':None}
   ok=False
   try:
    original=super().sample(*args,**kwargs);ok=True;return original
   finally:
    if stream is not None:
     # Observer failures stay advisory; parent sampling/writer exceptions retain their identity.
     try:stream.finish(ok,{'attentionWitness':self.picture_text_result})
     except Exception as error:self.picture_text_result={'status':'unresolved','reason':'sidecar index write failed: '+str(error),'witness':None}
 return SidecarGuider

class CockpitAttentionEncodeV4:
 CATEGORY='cockpit/attention-v4';FUNCTION='encode';RETURN_TYPES=('CONDITIONING','COCKPIT_ATTENTION_TICKET_V4')
 @classmethod
 def INPUT_TYPES(cls):return {'required':{'clip':('CLIP',),'text':('STRING',{'multiline':True}),'spans_json':('STRING',{'default':'[]'})}}
 def encode(self,clip,text,spans_json):
  parent=resolve_parent();return encode_once(parent,runtime(parent),clip,text,spans_json)
class CockpitAttentionGuiderV4:
 CATEGORY='cockpit/attention-v4';FUNCTION='get_guider';RETURN_TYPES=('GUIDER',)
 @classmethod
 def INPUT_TYPES(cls):
  data=resolve_parent().CockpitObservingGuider.INPUT_TYPES();data['required'].update(ticket=('COCKPIT_ATTENTION_TICKET_V4',),block_index=('INT',{'default':0,'min':0,'max':63}),callback_index=('INT',{'default':1,'min':0,'max':31}),query_rows_json=('STRING',{'default':'[0]'}));return data
 def get_guider(self,model,positive,negative,cfg,label,arm_deaf,arm_mute,arm_unprompted,arm_negative,arm_probe,probe_blocks,record_real,real_pass,ticket,block_index,callback_index,query_rows_json,unprompted=None):
  parent=resolve_parent();rt=runtime(parent);selected={'deaf':arm_deaf,'mute':arm_mute,'unprompted':arm_unprompted,'negative':arm_negative,'probe':arm_probe}
  guider=guider_type(parent,rt)(model);guider.set_conds(positive,negative);guider.set_cfg(cfg)
  guider.configure(label=label,arms=tuple(arm for arm in parent.ARMS if selected[arm]),probe_blocks=parent.parse_blocks(probe_blocks),real_pass=real_pass,record_real=record_real,unprompted=unprompted)
  try:rows=wire_rows(query_rows_json)
  except (TypeError,ValueError):rows=None
  guider._attention_positive=positive;guider._attention_ticket=ticket;guider._attention_rows_json=query_rows_json;guider._attention_selection=(block_index,callback_index,rows)
  return (guider,)
def declaration(parent,expected_sidecar_sha256,expected_parent_sha256):
 prompt_id,node_id=parent.current_prompt()
 valid=lambda v:isinstance(v,str) and len(v)==64 and all(c in '0123456789abcdef' for c in v)
 expected={'sidecarSha256':expected_sidecar_sha256 if valid(expected_sidecar_sha256) else None,'parentPackSha256':expected_parent_sha256 if valid(expected_parent_sha256) else None}
 value={'schema':'cockpit-attention-declaration/v1','identity':{'runId':None,'runBinding':'unresolved-until-receipt','promptId':prompt_id,'nodeId':node_id},'expected':expected,'observed':{'sidecar':None,'parentPackSha256':parent.PACK_SHA256},'status':'unavailable','reason':'declaration did not finish'}
 try:
  value['observed']['sidecar']=provenance(parent)
  need(all(expected.values()),'expected pack declarations must be lowercase SHA256 literals')
  matched=expected['sidecarSha256']==PACK_SHA256 and expected['parentPackSha256']==parent.PACK_SHA256
  value.update(status='matched' if matched else 'mismatch',reason=None if matched else 'expected instrumentation differs from loaded provenance')
 except Exception as error:value['reason']=str(error)[:2000] or 'instrumentation unavailable'
 return value

def record_declaration(parent,value):
 session=parent.open_session(value['identity']['promptId'])
 try:
  stream=parent._Stream(session,'instrumentation','attention-declaration-v1',{'attentionDeclaration':value})
  stream.finish(True)
 except Exception as error:
  # Never erase/repair an earlier declaration. Multiple family streams make the
  # descriptor invalid; storage refusing BOTH writes cannot promise evidence.
  failed={**value,'status':'unavailable','reason':('declaration write failed: '+str(error))[:2000]}
  try:
   stream=parent._Stream(session,'instrumentation','attention-declaration-failure-v1',{'attentionDeclaration':failed})
   stream.finish(True)
  except Exception:pass

class CockpitAttentionManifestV4:
 DESCRIPTION='Unqualified sparse attention sidecar (cockpit-attention-v4 pack sha256:'+PACK_SHA256+'). Loaded identity only; no parity or semantic claim.'
 CATEGORY='cockpit/attention-v4';FUNCTION='declare';RETURN_TYPES=();OUTPUT_NODE=True
 @classmethod
 def INPUT_TYPES(cls):return {'required':{'samples':('LATENT',),'expected_sidecar_sha256':('STRING',),'expected_parent_sha256':('STRING',)}}
 @classmethod
 def IS_CHANGED(cls,samples,expected_sidecar_sha256,expected_parent_sha256):return float('nan')
 def declare(self,samples,expected_sidecar_sha256,expected_parent_sha256):
  parent=resolve_parent()
  try:record_declaration(parent,declaration(parent,expected_sidecar_sha256,expected_parent_sha256))
  except Exception:pass  # Instrument evidence is advisory; the parent delegates once.
  return parent.CockpitTapManifest().declare(samples)
NODE_CLASS_MAPPINGS={cls.__name__:cls for cls in (CockpitAttentionEncodeV4,CockpitAttentionGuiderV4,CockpitAttentionManifestV4)}
NODE_DISPLAY_NAME_MAPPINGS={'CockpitAttentionEncodeV4':'Cockpit Attention Encode v4 (research)','CockpitAttentionGuiderV4':'Cockpit Attention Guider v4 (research)','CockpitAttentionManifestV4':'Cockpit Attention Manifest v4 (research)'}

from . import conditioning
NODE_CLASS_MAPPINGS['CockpitAttentionConditioningV4']=conditioning.CockpitAttentionConditioningV4
NODE_DISPLAY_NAME_MAPPINGS['CockpitAttentionConditioningV4']='Cockpit Attention Conditioning v4 (research)'
