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
    for rel,want in pins.items():
        if hashlib.sha256((comfy_root/rel).read_bytes()).hexdigest()!=want:raise ValueError('installed source mismatch: '+rel)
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
    stream_ns={'os':os,'json':json,'torch':torch,'save_file':save_file,'SCHEMA':'cockpit-taps/v1','PACK_SHA256':parent_sha,'file_sha256':lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()}
    tree=ast.parse((pack/'taps.py').read_text());nodes=[n for n in tree.body if isinstance(n,(ast.ClassDef,ast.FunctionDef)) and n.name in ('_Stream','_atomic_json')]
    if len(nodes)!=2:raise ValueError('existing stream owner definitions differ')
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<existing-Prism-stream>','exec'),stream_ns)
    examples=[];tests=types.ModuleType('attention_cpu_tests');sys.modules[tests.__name__]=tests
    exec(compile(source('tests/python/prism_attention_v1_cases.py'),'<attention-CPU-cases>','exec'),tests.__dict__)
    context={'CrossAttention':CrossAttention,'ACTUAL_TOKENIZER':actual,'BASE_TOKENIZER':tokenizer,'SPECIAL_IDS':{i for i,t in tokenizer.get_added_tokens_decoder().items() if t.special},'ACTUAL_STREAM':stream_ns['_Stream'],'SAFE_OPEN':safe_open,'MODULE_SHA':hashlib.sha256(python.encode()).hexdigest(),'PARENT_PACK_SHA':parent_sha,'EXAMPLES':examples,'hashlib':hashlib,'re':re,'MODEL_MANAGEMENT':model_management,'APPLY_ROTARY':apply_rotary_emb}
    result=unittest.TextTestRunner(verbosity=2).run(tests.proof_suite(context))
    if torch.cuda.is_initialized():raise AssertionError('CUDA was initialized')
    if hashing['pack_sha256'](str(pack))!=parent_sha:raise AssertionError('existing Prism pack changed')
    output.mkdir(parents=True,exist_ok=True)
    (output/'cpu-examples.json').write_text(json.dumps(examples,indent=2)+'\n')
    (output/'cpu-evidence.json').write_text(json.dumps({'tests':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skips':len(result.skipped),'torch':torch.__version__,'cudaInitialized':False,'configuredBackend':'attention_pytorch','sourceSha256':hashlib.sha256(python.encode()).hexdigest(),'writerPackSha256':parent_sha,'sourcesMatched':True,'scope':'Pinned CrossAttention tiny random CPU weights, real Gemma4 tokenizer and Prism stream. Synthetic explicit connector/callback/grid witnesses; no full encoder/connector/sampler, real weights, GPU parity or semantic qualification.'},indent=2)+'\n')
    return 0 if result.wasSuccessful() else 1

if __name__=='__main__':raise SystemExit(main())
