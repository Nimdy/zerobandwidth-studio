"""Explicit CPU proof runner for #190. No source writes, model weights, GPU or network.

Requires the hash-matching installed Comfy source and separately extracted local
Gemma4 tokenizer JSON. --overlay executes proposed strings without materializing
source; omit it only after the proposal has been applied for normal validation.
"""
import argparse
import ast
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import socket
import sys
import types
import unittest


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--comfy-root',required=True)
    parser.add_argument('--tokenizer-json',required=True)
    parser.add_argument('--output-dir',required=True)
    parser.add_argument('--overlay')
    args=parser.parse_args()
    repo=Path.cwd().resolve();comfy_root=Path(args.comfy_root).resolve();output=Path(args.output_dir).resolve()
    if output==repo or repo in output.parents or output==comfy_root or comfy_root in output.parents:
        raise ValueError('CPU proof output must be outside the checkout and ComfyUI')
    os.environ['CUDA_VISIBLE_DEVICES']='';os.environ['TOKENIZERS_PARALLELISM']='false';sys.dont_write_bytecode=True
    socket.socket.connect=lambda *a,**k:(_ for _ in ()).throw(AssertionError('network forbidden in CPU proof'))
    overlay=json.loads(Path(args.overlay).read_text()) if args.overlay else {}
    def source(path):return overlay[path] if path in overlay else (repo/path).read_text()
    python=source('lib/qa/prism_attention_v1.py')
    assignments=ast.parse(python).body
    pins=next(ast.literal_eval(n.value) for n in assignments if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='PINNED_SOURCES' for t in n.targets))
    bridge_source=source('lib/qa/prism_attention_bridge_v1.py')
    bridge_nodes=ast.parse(bridge_source).body
    bridge_pins=next(ast.literal_eval(n.value) for n in bridge_nodes if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='BRIDGE_PINNED_SOURCES' for t in n.targets))
    pins={**pins,**bridge_pins}
    for rel,want in pins.items():
        if hashlib.sha256((comfy_root/rel).read_bytes()).hexdigest()!=want:raise ValueError('installed source mismatch: '+rel)
    fixture_pins = {
        'comfy/text_encoders/llama.py': 'de20f78e44a4cbd911ff7cc32a0ef74e1bcb7b202372f9e552f49ce78383d027',
        'comfy/model_management.py': 'ddf5fe6399398d9101850d42604dce20eec0a6b6cba18135ea4ad5d3da3de99e',
        'comfy/utils.py': 'f3ee59baf72f6910b7662224854e372c713ba3ad01c89739ba092e5ee22460e6',
    }
    for rel,want in fixture_pins.items():
        if hashlib.sha256((comfy_root/rel).read_bytes()).hexdigest()!=want:raise ValueError('CLIP fixture source mismatch: '+rel)
    sys.path.insert(0,str(comfy_root))
    import torch
    torch.set_num_threads(2);torch.set_num_interop_threads(1)
    torch.load=lambda *a,**k:(_ for _ in ()).throw(AssertionError('model weight loading forbidden'))
    import safetensors
    import safetensors.torch
    original_safe_open=safetensors.safe_open
    def safe_fixture_open(filename,*a,**k):
        candidate=Path(filename).resolve()
        if not any(parent.name.startswith('attention-stream-') for parent in candidate.parents):
            raise AssertionError('model tensor file opening forbidden')
        return original_safe_open(filename,*a,**k)
    safetensors.safe_open=safe_fixture_open
    safetensors.torch.load_file=lambda *a,**k:(_ for _ in ()).throw(AssertionError('model tensor loading forbidden'))
    import comfy.cli_args
    comfy.cli_args.args.cpu=True
    # A declared isolated CPU proof configuration; never changes a running engine.
    comfy.cli_args.args.use_pytorch_cross_attention=True
    from comfy.ldm.lightricks.model import CrossAttention,apply_rotary_emb
    import comfy.model_management as model_management
    if torch.cuda.is_initialized():raise AssertionError('CUDA was initialized')
    model_management.load_models_gpu=lambda *a,**k:(_ for _ in ()).throw(AssertionError('residency call outside explicit fixture seam'))
    module=types.ModuleType('prism_attention_v1');exec(compile(python,'<attention-observer>','exec'),module.__dict__);sys.modules[module.__name__]=module
    from tokenizers import Tokenizer
    ns={'__name__':'pinned_tokenizer_proof','os':os,'re':re,'logging':logging,'CLIPTokenizer':object,'Tokenizer':Tokenizer,'torch':types.SimpleNamespace(Tensor=type('UnusedTensor',(),{}))}
    selected=[('comfy/sd1_clip.py',['escape_important','unescape_important','SDTokenizer','SD1Tokenizer']),('comfy/text_encoders/gemma4.py',['Gemma4_Tokenizer','_Gemma4Tokenizer','Gemma4SDTokenizer','Gemma4Tokenizer','Gemma4UnifiedSDTokenizer','Gemma4UnifiedTokenizer']),('comfy/text_encoders/lt.py',['ltxav_gemma4_tokenizer'])]
    for path,names in selected:
        tree=ast.parse((comfy_root/path).read_text());nodes=[n for n in tree.body if isinstance(n,(ast.ClassDef,ast.FunctionDef)) and n.name in names]
        if {n.name for n in nodes}!=set(names):raise ValueError('tokenizer definition set differs')
        exec(compile(ast.Module(body=nodes,type_ignores=[]),path,'exec'),ns)
        if path.endswith('sd1_clip.py'):ns['sd1_clip']=types.SimpleNamespace(SDTokenizer=ns['SDTokenizer'],SD1Tokenizer=ns['SD1Tokenizer'])
    raw=Path(args.tokenizer_json).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=module.TOKENIZER_SHA256:raise ValueError('tokenizer tensor bytes differ')
    actual=ns['ltxav_gemma4_tokenizer'](ns['Gemma4UnifiedTokenizer'])(tokenizer_data={'tokenizer_json':raw});tokenizer=actual.gemma4.tokenizer.tokenizer
    from safetensors.torch import save_file
    from safetensors import safe_open
    pack=repo/'comfy-nodes/cockpit-taps'
    hashing={'__name__':'pack_hash_for_cpu_proof'};exec(compile((pack/'pack_hash.py').read_text(),str(pack/'pack_hash.py'),'exec'),hashing)
    parent_sha=hashing['pack_sha256'](str(pack))
    expected_parent=next(ast.literal_eval(n.value) for n in bridge_nodes if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='PARENT_PRISM_PACK_SHA256' for t in n.targets))
    if parent_sha!=expected_parent:raise ValueError('frozen parent Prism pack bytes differ')
    stream_ns={'os':os,'json':json,'torch':torch,'save_file':save_file,'SCHEMA':'cockpit-taps/v1','PACK_SHA256':parent_sha,'file_sha256':lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()}
    tree=ast.parse((pack/'taps.py').read_text());nodes=[n for n in tree.body if isinstance(n,(ast.ClassDef,ast.FunctionDef)) and n.name in ('_Stream','_atomic_json')]
    if len(nodes)!=2:raise ValueError('existing stream owner definitions differ')
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<existing-Prism-stream>','exec'),stream_ns)
    bridge_source=source('lib/qa/prism_attention_bridge_v1.py')
    bridge=types.ModuleType('prism_attention_bridge_v1');exec(compile(bridge_source,'<attention-bridge>','exec'),bridge.__dict__);sys.modules[bridge.__name__]=bridge
    for rel,want in bridge.BRIDGE_PINNED_SOURCES.items():
        if hashlib.sha256((comfy_root/rel).read_bytes()).hexdigest()!=want:raise ValueError('bridge source mismatch: '+rel)
    # Entire hash-pinned class AST is compiled unchanged; avoid importing sd.py's
    # unrelated VAE/diffusion constructors. Only no_init=True is exercised.
    from comfy.utils import ProgressBar
    from comfy.sd1_clip import SDClipModel
    clip_source=(comfy_root/'comfy/sd.py').read_text()
    clip_node=next(n for n in ast.parse(clip_source).body if isinstance(n,ast.ClassDef) and n.name=='CLIP')
    clip_ns={'__name__':'pinned_comfy_sd_clip_fixture','torch':torch,'model_management':model_management,
        'comfy':comfy,'ProgressBar':ProgressBar,'logging':logging}
    exec(compile(ast.Module(body=[clip_node],type_ignores=[]),'comfy/sd.py','exec'),clip_ns)
    clip_class_sha=hashlib.sha256(ast.get_source_segment(clip_source,clip_node).encode()).hexdigest()
    from comfy.text_encoders.gemma4 import Gemma4UnifiedBase,gemma4_text_encoder_model
    from comfy.text_encoders.gemma4 import Gemma4Config,Gemma4Transformer
    from comfy.text_encoders.lt import LTXAVTEModel
    from comfy.ldm.lightricks.av_model import LTXAVModel
    from comfy.ldm.lightricks.embeddings_connector import Embeddings1DConnector
    from comfy.ldm.lightricks.symmetric_patchifier import SymmetricPatchifier
    import comfy.ops
    from comfy.k_diffusion.sampling import sample_euler,sample_heun
    class SyntheticCFG:
        def predict_noise(self,*a,**k):return self.fixture_predict()
    fake_comfy=types.SimpleNamespace(samplers=types.SimpleNamespace(CFGGuider=SyntheticCFG,sampling_function=lambda inner,*a,**k:inner()))
    guider_ns={'comfy':fake_comfy,'torch':torch,'Any':object,'REAL_PASS_ALONE':'alone','REAL_PASS_BREAK_TEST':'batch-text-arm-with-real',
        '_host_copy':lambda t:t.detach().cpu().clone(),'_rng_snapshot':lambda device:torch.random.get_rng_state().clone(),
        'clone_options':lambda v:__import__('copy').deepcopy(v)}
    old_class=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name=='ObservingGuider')
    old_class.body=[n for n in old_class.body if isinstance(n,ast.FunctionDef) and n.name in ('predict_noise','_run_arm')]
    exec(compile(ast.Module(body=[old_class],type_ignores=[]),'<pinned-Prism-predict-owner>','exec'),guider_ns)
    examples=[];tests=types.ModuleType('attention_bridge_cpu_tests');sys.modules[tests.__name__]=tests
    exec(compile(source('tests/python/prism_attention_bridge_v1_cases.py'),'<attention-CPU-cases>','exec'),tests.__dict__)
    context={'CrossAttention':CrossAttention,'ACTUAL_TOKENIZER':actual,'BASE_TOKENIZER':tokenizer,'SPECIAL_IDS':{i for i,t in tokenizer.get_added_tokens_decoder().items() if t.special},'ACTUAL_STREAM':stream_ns['_Stream'],'SAFE_OPEN':safe_open,'MODULE_SHA':hashlib.sha256(python.encode()).hexdigest(),'PARENT_PACK_SHA':parent_sha,'EXAMPLES':examples,'hashlib':hashlib,'re':re,'MODEL_MANAGEMENT':model_management,'APPLY_ROTARY':apply_rotary_emb}
    context.update(Gemma4Config=Gemma4Config,Gemma4Transformer=Gemma4Transformer,LTXAVTEModel=LTXAVTEModel,LTXAVModel=LTXAVModel,Embeddings1DConnector=Embeddings1DConnector,SymmetricPatchifier=SymmetricPatchifier,COMFY_OPS=comfy.ops.manual_cast,sample_euler=sample_euler,sample_heun=sample_heun,BRIDGE_PINS=bridge.BRIDGE_PINNED_SOURCES,OBSERVER_SHA=context['MODULE_SHA'],BRIDGE_SHA=hashlib.sha256(bridge_source.encode()).hexdigest(),ACTUAL_OBSERVING_GUIDER=guider_ns['ObservingGuider'])
    context.update(ACTUAL_CLIP=clip_ns['CLIP'],CLIP_CLASS_SOURCE_SHA=clip_class_sha,SDClipModel=SDClipModel,
        Gemma4UnifiedBase=Gemma4UnifiedBase,gemma4_text_encoder_model=gemma4_text_encoder_model)
    clip_tests=types.ModuleType('attention_clip_cpu_tests');sys.modules[clip_tests.__name__]=clip_tests
    exec(compile(source('tests/python/prism_attention_clip_scheduling_cases.py'),'<actual-CLIP-CPU-cases>','exec'),clip_tests.__dict__)
    suite=unittest.TestSuite([tests.proof_suite(context),clip_tests.proof_suite(context)])
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    if torch.cuda.is_initialized():raise AssertionError('CUDA was initialized')
    if hashing['pack_sha256'](str(pack))!=parent_sha:raise AssertionError('existing Prism pack changed')
    output.mkdir(parents=True,exist_ok=True)
    (output/'cpu-examples.json').write_text(json.dumps(examples,indent=2)+'\n')
    (output/'cpu-evidence.json').write_text(json.dumps({'tests':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skips':len(result.skipped),'torch':torch.__version__,'cudaInitialized':False,'configuredBackend':'attention_pytorch','sourceSha256':hashlib.sha256(bridge_source.encode()).hexdigest(),'writerPackSha256':parent_sha,'sourcesMatched':True,'clipClassSha256':clip_class_sha,'additionalFixturePins':fixture_pins,'scope':'13 prior bridge tests plus actual unchanged CLIP tokenize/load_model/encode_from_tokens/encode_from_tokens_scheduled class methods, actual SDClip/Gemma4 text wrappers, LTX projection and tiny random Gemma4Transformer. CLIP constructor bypassed; fixture patcher/schedule hooks/residency; Gemma4 wrapper has text-only fixture constructor; cache retrieval simulated. Prior CFG shell remains synthetic. No Comfy graph executor, trained weights, GPU parity or semantic qualification.'},indent=2)+'\n')
    return 0 if result.wasSuccessful() else 1

if __name__=='__main__':raise SystemExit(main())
