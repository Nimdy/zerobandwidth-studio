"""Read-only observations for one already completed private CPU case."""
import hashlib,json,os,pathlib,re,subprocess,sys,time,urllib.request
import private_evidence
ROOT=pathlib.Path(__file__).absolute().parent
def run(argv):
 p=subprocess.run(argv,capture_output=True,text=True,timeout=20)
 return {'argv':argv,'returnCode':p.returncode,'stdout':p.stdout,'stderr':p.stderr}
def main(label):
 if re.fullmatch('[a-zA-Z0-9]+',label) is None:raise ValueError('label')
 result=json.loads((ROOT/label/'result.json').read_text())
 audit=run(['journalctl','-k','--since','@'+str(int(result['startedAt'])-1),'--until','@'+str(int(result['endedAt'])+1),'--no-pager','-o','short-unix'])
 data={'at':time.time(),'resultLabel':label,'kernel':os.uname().release,'mountinfo':pathlib.Path('/proc/self/mountinfo').read_text(),'mountNamespace':os.readlink('/proc/self/ns/mnt'),'kernelAudit':audit}
 known={result['parentHostPid'],result['bootstrapHostPid'],result['helperHostPid']}
 for key in ['initIdentity','mounterIdentity','analyzerIdentity']:
  if result.get(key):known.add(result[key]['hostPid'])
 for event in result.get('events',[]):
  pid=event.get('senderCredentials',{}).get('hostPid')
  if type(pid) is int and pid>0:known.add(pid)
 for match in re.finditer(r'\bpid=([0-9]+)\b',audit['stdout']):known.add(int(match.group(1)))
 data['observedPids']={str(pid):{'procExists':pathlib.Path('/proc',str(pid)).exists()} for pid in sorted(known)}
 data['scope']=run(['systemctl','--user','show','zb-f5-proccpu-'+label.lower()+'.scope','--property=LoadState','--property=ActiveState','--property=ControlGroup','--property=InvocationID'])
 data['services']=run(['systemctl','--user','show','zb-forensics.service','zb-studio-next.service','--property=MainPID','--property=ExecMainStartTimestamp','--property=Id'])
 data['profileSourceSha256']=hashlib.sha256(pathlib.Path('/etc/apparmor.d/unprivileged_userns').read_bytes()).hexdigest()
 for key,path in [('queue','/api/queue'),('system','/api/system')]:
  data[key]=json.load(urllib.request.urlopen('http://127.0.0.1:3000'+path,timeout=15))
 data['hostMountUnchanged']=data['mountinfo']==result['hostMountBefore']['raw']
 with private_evidence.PrivateDirectory.open_existing(ROOT,protected_ancestors={'/home/user/.local/share/zerobandwidth/qualification':{'uid':1000,'gid':1000,'mode':0o775}}) as evidence:
  evidence.write_bytes(label+'-kernel-audit.txt',audit['stdout'].encode())
  evidence.write_json(label+'-after.json',data)
 print(json.dumps({'case':label,'pass':result['pass'],'failure':result.get('analyzerFailures'),'hostMountUnchanged':data['hostMountUnchanged'],'scope':data['scope'],'observedPids':data['observedPids'],'auditReturnCode':audit['returnCode']}))
if __name__=='__main__':main(sys.argv[1])
