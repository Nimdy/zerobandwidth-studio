import os,pathlib,signal,subprocess,sys,tempfile,time,unittest
LAUNCHER=pathlib.Path(__file__).with_name('bounded_cpu.py')

def wait_for(path,seconds=3):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if path.exists():return
        time.sleep(.01)
    raise AssertionError('marker did not arrive')

def running(pid):
    try:return pathlib.Path(f'/proc/{pid}/stat').read_text().split()[2]!='Z'
    except (FileNotFoundError, ProcessLookupError):return False  # gone between open and read (ESRCH): not running

class CpuOwnership(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='cpu-owner-fixture-');self.p=pathlib.Path(self.temp.name)
        self.script=self.p/'fixture.py';self.script.write_text('import os,pathlib,sys,time\npathlib.Path(sys.argv[1]).write_text(str(os.getpid()))\ntime.sleep(30)\n');self.children=[]
    def tearDown(self):
        for child in self.children:
            if child.poll() is None:child.kill()
            child.communicate(timeout=3)
        self.temp.cleanup()
    def start(self,marker,lock=None):
        child=subprocess.Popen([sys.executable,'-I',str(LAUNCHER),'--parent-pid',str(os.getpid()),'--lock',str(lock or self.p/'stable.lock'),str(self.script),str(marker)],stdout=subprocess.PIPE,stderr=subprocess.PIPE);self.children.append(child);return child
    def test_competing_process_refuses_before_instrument_then_lock_released_after_exit(self):
        first=self.start(self.p/'first');wait_for(self.p/'first');second=self.start(self.p/'second');_,err=second.communicate(timeout=3)
        self.assertNotEqual(second.returncode,0);self.assertIn(b'Another Prism CPU observation',err);self.assertFalse((self.p/'second').exists())
        first.kill();first.communicate(timeout=3);third=self.start(self.p/'third');wait_for(self.p/'third');self.assertTrue(running(third.pid))
    def test_parent_death_kills_actual_instrument_and_releases_kernel_lock(self):
        parent=self.p/'parent.py';marker=self.p/'orphan';parent.write_text('import os,subprocess,sys,time\nsubprocess.Popen([sys.executable,"-I",sys.argv[1],"--parent-pid",str(os.getpid()),"--lock",sys.argv[2],sys.argv[3],sys.argv[4]],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\ntime.sleep(30)\n')
        proc=subprocess.Popen([sys.executable,str(parent),str(LAUNCHER),str(self.p/'stable.lock'),str(self.script),str(marker)],stdout=subprocess.PIPE,stderr=subprocess.PIPE);self.children.append(proc);wait_for(marker);pid=int(marker.read_text());proc.kill();proc.communicate(timeout=3)
        try:
            end=time.monotonic()+2
            while running(pid) and time.monotonic()<end:time.sleep(.01)
            self.assertFalse(running(pid),'detached CPU inference survived its owning parent')
            child=self.start(self.p/'successor');wait_for(self.p/'successor');self.assertTrue(running(child.pid))
        finally:
            if running(pid):os.kill(pid,signal.SIGKILL)
    def test_symlink_lock_and_wrong_parent_refuse_before_instrument(self):
        (self.p/'real').touch();(self.p/'symlink').symlink_to(self.p/'real');child=self.start(self.p/'no',self.p/'symlink');child.communicate(timeout=3);self.assertNotEqual(child.returncode,0);self.assertFalse((self.p/'no').exists())
        proc=subprocess.run([sys.executable,'-I',str(LAUNCHER),'--parent-pid','2','--lock',str(self.p/'other'),str(self.script),str(self.p/'wrong')],capture_output=True,timeout=3)
        self.assertNotEqual(proc.returncode,0);self.assertFalse((self.p/'wrong').exists())
if __name__=='__main__':unittest.main()
