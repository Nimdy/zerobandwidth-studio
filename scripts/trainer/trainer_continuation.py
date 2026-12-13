#!/usr/bin/env python3
"""Strict ai-toolkit continuation. Inspection is stdlib-only; training stays in its supervisor.
The guard changes no optimizer/math. It refuses a missing restore before training can update.
"""
from __future__ import annotations
import argparse,builtins,collections,hashlib,io,json,os,pickle,runpy,stat,struct,sys,zipfile
from pathlib import Path

TRAINER_PINS = {
 'toolkit/lora_special.py':'dcca49bceb2b5660cd14a53c15ffd0d38ff6a07eb1630f6f69b729132f9d385e',
 'toolkit/network_mixins.py':'0c1b621503231a9a7f165f7631ff34f7a888857a6ea0969190d6c05ae50f3e8f',
 'toolkit/kohya_lora.py':'01bfe3cb55db3268de3174cabf530afb7db8df842b5f49f650450e57c25eb978',
 'run.py':'4aba20c5543580480d052ad6f9d8b6b707dc4e0a4b094b1452ddfc8b335d971a',
 'jobs/process/BaseSDTrainProcess.py':'c152ef68477bb941338d0051b5e4190427e9b285485256840e5ee1c777c765d7',
 'toolkit/scheduler.py':'f37e55704e11240a63a940b30b412dc4d68835ec17cea3d6f1a7733a339b1efd',
 'toolkit/config_modules.py':'3e60f1909376abedbeb490c92b5ee941d4dc65688ef61ae2d7cc0e29a0a3731b',
 'toolkit/optimizer.py':'871e6e70e584e6b4624c604b185d650de7c95d965721262553af35b3f73ecc24',
 'extensions_built_in/sd_trainer/DiffusionTrainer.py':'90893f183bc3f1745a14c47e9327589860b8235a859e14b3fc429445ff79e172',
 'extensions_built_in/sd_trainer/SDTrainer.py':'e65e532d58644aa3a2dd5c2132d7a8abf7d20c085ee0ddaa0ef8724580e619d3',
}
class ContinuationRefusal(BaseException):
 """Not caught by ai-toolkit's broad Exception fallback for optimizer loading."""

def require(ok,message):
 if not ok:raise ValueError(message)
def stamp(s):return (s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def stable_file(path,reader):
 path=Path(path);require(path.is_absolute(),'Continuation path must be absolute.')
 with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
  before=os.fstat(f.fileno());require(stat.S_ISREG(before.st_mode) and before.st_nlink==1,'Continuation source must be a single regular file.')
  value=reader(f)
  require(stamp(before)==stamp(os.fstat(f.fileno()))==stamp(path.stat(follow_symlinks=False)),'Continuation source changed during read.')
 return value

def identity(path):
 def read(f):
  h=hashlib.sha256();size=0
  while True:
   b=f.read(1<<20)
   if not b:break
   h.update(b);size+=len(b)
  return {'sha256':h.hexdigest(),'byteLength':size}
 return stable_file(path,read)

def checkpoint_header(path):
 def read(f):
  b=f.read(8);require(len(b)==8,'Checkpoint header is truncated.');n=struct.unpack('<Q',b)[0];require(0<n<=16*1024*1024,'Checkpoint header is unbounded.');b=f.read(n);require(len(b)==n,'Checkpoint header is truncated.');return json.loads(b)
 hdr=stable_file(path,read);meta=hdr.get('__metadata__',{});info=json.loads(meta.get('training_info','null'));require(isinstance(info,dict),'Checkpoint has no training state.')
 step=info.get('step');epoch=info.get('epoch');require(type(step)is int and step>0,'Checkpoint has no positive training step.');require(epoch is None or type(epoch)is int and epoch>=0,'Checkpoint epoch is invalid.')
 keys={k:v for k,v in hdr.items() if k!='__metadata__'};require(0<len(keys)<=10000,'Checkpoint parameter count is invalid.')
 require(all(isinstance(v,dict) and v.get('dtype')=='BF16' and isinstance(v.get('shape'),list) and all(type(d)is int and d>0 for d in v['shape']) for v in keys.values()),'Continuation requires the recorded BF16 LoRA topology.')
 return {'step':step,'epoch':epoch,'parameterShapes':[v['shape'] for v in keys.values()],'parameterCount':len(keys)}

class Storage:pass
def rebuild(storage,offset,size,stride,requires_grad,hooks):return {'storage':storage,'offset':offset,'size':size,'stride':stride}
class Restricted(pickle.Unpickler):
 def find_class(self,module,name):
  choices={('collections','OrderedDict'):collections.OrderedDict,('torch','FloatStorage'):Storage,('torch._utils','_rebuild_tensor_v2'):rebuild}
  require((module,name) in choices,'Unsupported optimizer pickle symbol.');return choices[module,name]
 def persistent_load(self,pid):
  require(isinstance(pid,tuple) and len(pid)==5 and pid[0]=='storage' and pid[1]is Storage and str(pid[2]).isdigit() and type(pid[4])is int and pid[4]>0,'Unsupported optimizer storage.')
  return {'key':str(pid[2]),'device':pid[3],'elements':pid[4]}

def optimizer_summary(path):
 def read(f):
  with zipfile.ZipFile(f) as z:
   names=z.namelist();require(len(names)==len(set(names)) and len(names)<=40000,'Invalid optimizer archive.');pickles=[n for n in names if n.endswith('/data.pkl')];require(len(pickles)==1,'Optimizer metadata is missing.');name=pickles[0];require(z.getinfo(name).file_size<=4*1024*1024,'Optimizer metadata is unbounded.');value=Restricted(io.BytesIO(z.read(name))).load();require(isinstance(value,dict) and set(value)=={'state','param_groups'},'Unexpected optimizer state.');states=value['state'];groups=value['param_groups'];require(isinstance(states,dict) and 0<len(states)<=10000 and isinstance(groups,list) and len(groups)==1,'Continuation requires one nonempty AdamW parameter group.');prefix=name[:-len('data.pkl')];steps=[];shapes=[]
   for row in states.values():
    require(isinstance(row,dict) and set(row)=={'step','exp_avg','exp_avg_sq'},'Incomplete AdamW moments.');step=row['step'];require(step['storage']['elements']==1 and step['offset']==0 and step['size']==(),'Invalid AdamW update count.');stepname=prefix+'data/'+step['storage']['key'];require(z.getinfo(stepname).file_size==4,'Invalid AdamW update storage.');number=struct.unpack('<f',z.read(stepname))[0];require(number>0 and number.is_integer(),'Invalid AdamW completed updates.');steps.append(int(number));a=row['exp_avg'];b=row['exp_avg_sq'];require(a['size']==b['size'] and a['offset']==b['offset']==0,'Optimizer moment shapes disagree.');shapes.append(list(a['size']))
   require(len(set(steps))==1,'Optimizer parameter update counts disagree.');group=groups[0];require(isinstance(group,dict) and group.get('params')==list(range(len(states))) and list(states)==list(range(len(states))),'Optimizer parameter mapping disagrees.')
   require(set(group)<= {'params','lr','betas','eps','weight_decay','amsgrad','maximize','foreach','capturable','differentiable','fused','decoupled_weight_decay','initial_lr'} and all(group.get(k) is False for k in ('amsgrad','maximize','capturable','differentiable')) and group.get('foreach') is None and group.get('fused') is None and group.get('decoupled_weight_decay',True) is True and group.get('initial_lr',group.get('lr'))==group.get('lr'),'Optimizer flags differ from the supported frozen AdamW recipe.')
   return {'step':steps[0],'parameterCount':len(states),'parameterShapes':shapes,'learningRate':group.get('lr'),'weightDecay':group.get('weight_decay'),'betas':list(group.get('betas',[])),'eps':group.get('eps'),'amsgrad':group.get('amsgrad')}
 return stable_file(path,read)

def check_pair(checkpoint,opt):
 ck=checkpoint_header(checkpoint);name=Path(checkpoint).name
 if name=='lora.safetensors':require(opt['step']==ck['step'],'Final checkpoint and optimizer steps disagree.')
 else:
  import re
  m=re.fullmatch(r'lora_(\d{9})\.safetensors',name);require(m is not None and int(m.group(1))==ck['step'] and opt['step']==ck['step']+1,'Numbered checkpoint and optimizer cursor disagree.')
 require(ck['parameterCount']==opt['parameterCount'] and sorted(ck['parameterShapes'])==sorted(opt['parameterShapes']),'Checkpoint and optimizer topologies disagree.')
 return ck

def inspect_pair(checkpoint,optimizer):
 opt=optimizer_summary(optimizer);ck=check_pair(checkpoint,opt)
 return {'version':1,'checkpoint':identity(checkpoint)|{'step':ck['step'],'epoch':ck['epoch'],'parameterCount':ck['parameterCount']},'optimizer':identity(optimizer)|{k:v for k,v in opt.items() if k!='parameterShapes'},'nextStep':opt['step']}
def select_pair(folder):
 folder=Path(folder);optimizer=folder/'optimizer.pt';opt=optimizer_summary(optimizer);matches=[]
 files=list(folder.glob('lora*.safetensors'));require(len(files)<=10000,'Unbounded checkpoint inventory.')
 for candidate in files:
  try:check_pair(candidate,opt);matches.append(candidate)
  except ValueError:pass
 require(len(matches)==1,'Exactly one checkpoint must match the retained optimizer.')
 return {'file':matches[0].name,'pair':inspect_pair(matches[0],optimizer)}

def install_guards(base,torch,expected):
 """Injected types support isolated CPU execution; production supplies pinned actual classes."""
 loaded={'weights':False,'optimizerObject':None,'optimizerValue':None,'checked':False,'preparing':False,'setupRestores':0,'setupState':None}
 original_latest=base.get_latest_save_path;original_weights=base.load_weights;original_hook=base.hook_before_train_loop;original_load=torch.load;original_restore=torch.optim.AdamW.load_state_dict
 checkpoint=expected['checkpointPath'];optimizer=expected['optimizerPath'];pair=expected['pair'];target=expected['targetSteps']
 def fail(message):raise ContinuationRefusal(message)
 def check(ok,message):
  if not ok:fail(message)
 def latest(self,name=None,post='',include_pretrained_lora=True):
  check(name in (None,'lora') and not post and self.network_config.pretrained_lora_path is None,'Continuation requested an undeclared weight source.')
  return checkpoint
 def weights(self,path):
  check(path==checkpoint and not loaded['weights'],'Continuation loaded a different or repeated checkpoint.')
  check(identity(path)=={k:pair['checkpoint'][k] for k in ('sha256','byteLength')},'Continuation checkpoint bytes changed.')
  network=self.network;real_state_load=network.load_state_dict;restores=[]
  def exact_state(value,*args,**kwargs):
   parameters=dict(network.named_parameters());check(len(parameters)==pair['checkpoint']['parameterCount'],'Continuation network parameter count changed.')
   check(all(k in value and tuple(value[k].shape)==tuple(p.shape) for k,p in parameters.items()),'Continuation weight mapping is incomplete or resizes parameters.')
   answer=real_state_load(value,*args,**kwargs)
   check(not set(answer.missing_keys).intersection(parameters) and not answer.unexpected_keys,'Continuation has missing or unexpected weight keys.')
   restores.append(True);return answer
  network.load_state_dict=exact_state
  try:value=original_weights(self,path)
  finally:network.load_state_dict=real_state_load
  check(len(restores)==1 and not network.did_change_weights and value is None,'Continuation did not restore one exact LoRA state.')
  check(identity(path)=={k:pair['checkpoint'][k] for k in ('sha256','byteLength')},'Continuation checkpoint changed while loading.');loaded['weights']=True;return value
 def load(path,*args,**kwargs):
  if isinstance(path,(str,os.PathLike)) and str(path)==optimizer:
   check(kwargs.get('weights_only') is True and loaded['optimizerValue'] is None,'Continuation optimizer load is not exact.')
   check(identity(path)=={k:pair['optimizer'][k] for k in ('sha256','byteLength')},'Continuation optimizer bytes changed.')
   try:value=original_load(path,*args,**kwargs)
   except Exception as e:fail('Continuation optimizer could not be loaded: '+type(e).__name__)
   check(identity(path)=={k:pair['optimizer'][k] for k in ('sha256','byteLength')},'Continuation optimizer changed while loading.');loaded['optimizerValue']=value;return value
  return original_load(path,*args,**kwargs)
 def state_stamp(value):
  # Keep only digests. Each transfer is at most 262144 tensor elements; do
  # not clone an entire optimizer (the real LoRA has hundreds of moments).
  total=0
  def visit(item,depth=0):
   nonlocal total
   check(depth<=16,'Continuation optimizer state nesting is unbounded.')
   if torch.is_tensor(item):
    check(item.is_contiguous(),'Continuation optimizer tensor layout is unsupported.')
    check(item.element_size() in (1,2,4,8) and item.numel()<=pair['optimizer']['byteLength'],'Continuation optimizer tensor is unbounded.')
    total+=item.numel()*item.element_size();check(total<=pair['optimizer']['byteLength'],'Continuation optimizer tensor bytes exceed its frozen file.')
    h=hashlib.sha256();flat=item.detach().reshape(-1)
    for start in range(0,flat.numel(),262144):h.update(flat[start:start+262144].to(device='cpu').contiguous().view(torch.uint8).numpy().tobytes())
    return ['tensor',str(item.dtype),list(item.shape),h.hexdigest()]
   if isinstance(item,dict):
    check(len(item)<=10000 and all(type(k) in (int,str) for k in item),'Continuation optimizer mapping is unsupported.')
    return ['dict',[[type(k).__name__,k,visit(v,depth+1)] for k,v in item.items()]]
   if type(item) in (list,tuple):
    check(len(item)<=10000,'Continuation optimizer list is unbounded.');return [type(item).__name__,[visit(v,depth+1) for v in item]]
   check(item is None or type(item) in (bool,int,float,str),'Continuation optimizer scalar is unsupported.')
   if type(item)is float:check(item==item and abs(item)!=float('inf'),'Continuation optimizer scalar is nonfinite.')
   return [type(item).__name__,item]
  return hashlib.sha256(json.dumps(visit(value),separators=(',',':'),allow_nan=False).encode()).hexdigest()
 def restore(self,value):
  if loaded['preparing']:
   check(self is loaded['optimizerObject'],'Continuation setup restored a different optimizer.')
   check(loaded['setupRestores']==0,'Continuation setup repeated its optimizer restore.')
   check(state_stamp(value)==loaded['setupState'] and state_stamp(self.state_dict())==loaded['setupState'],'Continuation optimizer setup state differs.')
   try:answer=original_restore(self,value)
   except Exception as e:fail('Continuation optimizer setup restore failed: '+type(e).__name__)
   check(state_stamp(self.state_dict())==loaded['setupState'],'Continuation prepared optimizer state changed.')
   loaded['setupRestores']+=1;return answer
  check(value is loaded['optimizerValue'] and value is not None and loaded['optimizerObject'] is None,'Continuation optimizer did not restore the exact loaded state.')
  try:answer=original_restore(self,value)
  except Exception as e:fail('Continuation optimizer state did not restore: '+type(e).__name__)
  loaded['optimizerObject']=self;return answer
 def hook(self):
  check(not loaded['checked'] and loaded['weights'] and self.optimizer is loaded['optimizerObject'],'Continuation did not restore both weights and optimizer.')
  check(self.step_num==pair['checkpoint']['step'] and self.train_config.steps==target and target>pair['nextStep'],'Continuation cursor or target disagrees.')
  check(self.train_config.start_step is None and self.train_config.lr_scheduler=='constant','Continuation cannot override the cursor or scheduler.')
  check([id(p) for g in self.optimizer.param_groups for p in g['params']]==[id(p) for p in self.network.parameters() if p.requires_grad],'Continuation optimizer parameter order differs from the loaded network.')
  state=self.optimizer.state_dict();check(len(state['state'])==pair['optimizer']['parameterCount'],'Continuation optimizer state is incomplete.')
  check(all(set(v)=={'step','exp_avg','exp_avg_sq'} and float(v['step'].item())==pair['nextStep'] for v in state['state'].values()),'Continuation optimizer counters disagree.')
  check(all(g['lr']==expected['learningRate'] and g['weight_decay']==expected['weightDecay'] for g in self.optimizer.param_groups),'Continuation changed the learning rate or optimizer.')
  # ecee894 numbered saves label the just-completed zero-based loop index.
  # Advance to its actual Adam update count; final saves already use that count.
  self.step_num=self.start_step=pair['nextStep']
  loaded['setupState']=state_stamp(state);loaded['preparing']=True
  try:answer=original_hook(self)
  finally:loaded['preparing']=False
  prepared=self.optimizer;original=loaded['optimizerObject']
  check(prepared is original or (type(prepared).__module__=='accelerate.optimizer' and type(prepared).__name__=='AcceleratedOptimizer' and prepared.optimizer is original),'Continuation prepared a different optimizer wrapper.')
  check([id(p) for g in prepared.param_groups for p in g['params']]==[id(p) for p in self.network.parameters() if p.requires_grad],'Continuation prepared optimizer parameter order changed.')
  check(state_stamp(original.state_dict())==loaded['setupState'],'Continuation prepared optimizer state changed.')
  check(self.step_num==pair['nextStep'] and self.start_step==pair['nextStep'] and self.train_config.steps==target,'Continuation prepared cursor or target changed.')
  check(self.train_config.start_step is None and self.train_config.lr_scheduler=='constant','Continuation prepared scheduler configuration changed.')
  loaded['checked']=True
  proof = {'nextStep':pair['nextStep'],'targetSteps':target,'checkpointSha256':pair['checkpoint']['sha256'],'optimizerSha256':pair['optimizer']['sha256']}
  proof.update(expected.get('execution', {}))
  print('COCKPIT_CONTINUATION_RESTORED '+json.dumps(proof,sort_keys=True),flush=True)
  return answer
 base.get_latest_save_path=latest;base.load_weights=weights;base.hook_before_train_loop=hook;torch.load=load;torch.optim.AdamW.load_state_dict=restore
 def cleanup():
  base.get_latest_save_path=original_latest;base.load_weights=original_weights;base.hook_before_train_loop=original_hook;torch.load=original_load;torch.optim.AdamW.load_state_dict=original_restore
 return cleanup,loaded

def run(entry,config,guard,guard_sha256):
 root=Path(entry).resolve().parent
 for name,sha in TRAINER_PINS.items():require(identity(root/name)['sha256']==sha,'Pinned trainer source changed: '+name)
 require(identity(guard)['sha256']==guard_sha256,'Continuation guard changed.')
 expected=stable_file(guard,lambda f:json.load(f));require(expected['version']==1,'Unknown continuation guard version.')
 bootstrap_sha256=identity(Path(__file__).absolute())['sha256']
 require(bootstrap_sha256==expected['bootstrapSha256'],'Continuation bootstrap changed.')
 require(identity(config)['sha256']==expected['configSha256'],'Continuation config changed.')
 pair=inspect_pair(expected['checkpointPath'],expected['optimizerPath']);require(pair==expected['pair'],'Continuation state changed.');require(pair['nextStep']<expected['targetSteps'],'Continuation has no additional updates.')
 expected['execution']={'bootstrapSha256':bootstrap_sha256,'guardSha256':guard_sha256,'configSha256':expected['configSha256']}
 # Let pinned run.py perform dotenv/unified-memory setup before model imports.
 # The first completed import of the actual Base class installs the guard,
 # before the importing trainer can instantiate or run it.
 original_import=builtins.__import__;installed=[]
 def watching_import(*args,**kwargs):
  value=original_import(*args,**kwargs)
  module=sys.modules.get('jobs.process.BaseSDTrainProcess')
  base=getattr(module,'BaseSDTrainProcess',None)
  if base is not None and not installed:
   builtins.__import__=original_import
   installed.append(install_guards(base,sys.modules['torch'],expected))
  return value
 sys.path.insert(0,str(root));sys.argv=[str(entry),str(config)];builtins.__import__=watching_import
 try:
  try:runpy.run_path(str(entry),run_name='__main__')
  except SystemExit as e:
   if e.code not in (None,0):raise
  if not installed or not installed[0][1]['checked']:raise ContinuationRefusal('Trainer exited without restoring continuation state.')
 finally:
  builtins.__import__=original_import
  if installed:installed[0][0]()

def main(argv=None):
 ap=argparse.ArgumentParser();sub=ap.add_subparsers(dest='command',required=True);i=sub.add_parser('inspect');i.add_argument('checkpoint');i.add_argument('optimizer');q=sub.add_parser('select');q.add_argument('folder');r=sub.add_parser('run');r.add_argument('entry');r.add_argument('config');r.add_argument('guard');r.add_argument('guard_sha256');args=ap.parse_args(argv)
 try:
  if args.command=='inspect':print(json.dumps(inspect_pair(args.checkpoint,args.optimizer),sort_keys=True))
  elif args.command=='select':print(json.dumps(select_pair(args.folder),sort_keys=True))
  else:run(args.entry,args.config,args.guard,args.guard_sha256)
 except (Exception,ContinuationRefusal) as e:print('Continuation refused: '+str(e),file=sys.stderr);return 2
 return 0
if __name__=='__main__':raise SystemExit(main())
