"""Trusted candidate participant entry; no scope or admission owner."""
import pathlib
import sys
sys.path.insert(0, str(pathlib.Path(__file__).absolute().parent))
import proc_cpu

def main(argv=None):
    args=sys.argv[1:] if argv is None else argv
    if len(args) not in (3,4,8) or args[0] not in ('--bootstrap','--helper'):
        raise ValueError('closed candidate participant invocation')
    if args[0]=='--bootstrap':
        if len(args) not in (4,8):raise ValueError('bootstrap requires its analyzer transport')
        limits=None
        if len(args)==8:
            if args[4]!='--scene-limits' or args[5] not in ('gaussian-train','spatial-render','research-scene-render','gaussian-reconstruction','learned-geometry','spatial-d1-oracle','spatial-d1b-oracle','spatial-d1c-gate') or any(not v.isascii() or not v.isdecimal() or len(v)>10 for v in args[6:]):raise ValueError('closed scene limit delivery')
            limits={'action':args[5],'cpuSeconds':int(args[6]),'fileBytes':int(args[7])}
        return proc_cpu.bootstrap(int(args[1]),int(args[2]),int(args[3]),probe_affinity=True,**({'execution_limits':limits} if limits is not None else {}))
    if len(args)!=3:raise ValueError('helper accepts no diagnostic mode')
    import trusted_helper
    return trusted_helper.run_helper(int(args[1]),int(args[2]),proc_cpu.helper_api(),probe_affinity=True,probe_mqueue=True)

if __name__=='__main__':raise SystemExit(main())
