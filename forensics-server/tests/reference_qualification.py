"""Explicit actual-tool qualification; requires provisioned capsule, never skips."""
import argparse,json,pathlib,sys,threading,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from runtime import Inventory,Runner
from protocol import resources
from analyzers import analyze

def main():
    p=argparse.ArgumentParser();p.add_argument('--capsule',required=True);p.add_argument('--media',required=True);p.add_argument('--scratch',required=True);p.add_argument('--analyzer',choices=('container','metadata','c2pa','native-frames','image-measurements'));args=p.parse_args()
    inventory=Inventory(args.capsule)
    if inventory.reason:raise RuntimeError(inventory.reason)
    results=[]
    pathlib.Path(args.scratch).mkdir(mode=0o700,parents=True,exist_ok=True)
    for name in ([args.analyzer] if args.analyzer else ('container','metadata','c2pa','native-frames','image-measurements')):
        req={'analyzer':{'id':name},'resources':resources(name),'parameters':{'maxPackets':16} if name=='container' else {'streamIndex':0,'frameOrdinals':[0,1]} if name in ('native-frames','image-measurements') else {},'inputs':[{'evidenceId':str(uuid.uuid4())}]}
        runner=Runner(inventory,req,pathlib.Path(args.scratch)/(name+'-'+str(uuid.uuid4()))/'outputs',threading.Event(),lambda p:None)
        try:
            facts,limits=analyze(runner,args.media)
            assert facts and runner.outputs()
            results.append({'analyzer':name,'passed':True,'outputs':runner.outputs(),'limits':limits,'commands':runner.commands})
        except Exception as exc:
            results.append({'analyzer':name,'passed':False,'error':str(exc),'stderr':[p.read_text()[-4000:] for p in runner.directory.glob('*.stderr')]})
    print(json.dumps({'implementationSha256':inventory.implementation,'environmentSha256':inventory.environment,'isolationProof':inventory.isolation_proof,'results':results},indent=2))
    if not all(x['passed'] for x in results):raise SystemExit(1)
if __name__=='__main__':main()
