import importlib.util,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
PACK=Path(sys.argv.pop(1))
spec=importlib.util.spec_from_file_location('sidecar_hasher',PACK/'pack_hash.py');h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
class HashProof(unittest.TestCase):
 def source(self,root):
  root.mkdir()
  for name in h.FILES:(root/name).write_bytes((PACK/name).read_bytes())
  return root
 def test_copy_exact_files_same_hash_and_existing_destination_refusal(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);src=self.source(root/'src');(src/'__pycache__').mkdir();(src/'__pycache__'/'ignored.pyc').write_bytes(b'cache');expected=h.pack_sha256(src);dest=root/'dest'
   self.assertEqual(h.copy_pack(src,dest),expected);self.assertEqual(sorted(p.name for p in dest.iterdir()),list(h.FILES));self.assertEqual(h.snapshot(src),h.snapshot(dest))
   with self.assertRaises(FileExistsError):h.copy_pack(src,dest)
   self.assertEqual(h.pack_sha256(src),expected)
 def test_missing_extra_symlink_fifo_and_byte_bounds_refuse(self):
  for fault in ['missing','extra','symlink','fifo','large','cache-symlink']:
   with self.subTest(fault=fault),tempfile.TemporaryDirectory() as d:
    root=Path(d);src=self.source(root/'src');file=src/'observer.py'
    if fault in ['missing','symlink','fifo']:file.unlink()
    if fault=='extra':(src/'other.py').write_text('pass\n')
    if fault=='symlink':file.symlink_to(src/'bridge.py')
    if fault=='fifo':os.mkfifo(file)
    if fault=='large':file.write_bytes(b'');os.truncate(file,h.MAX_FILE_BYTES+1)
    if fault=='cache-symlink':(src/'__pycache__').symlink_to(root,target_is_directory=True)
    with self.assertRaises((ValueError,OSError)):h.pack_sha256(src)
 def test_hasher_itself_changes_identity(self):
  with tempfile.TemporaryDirectory() as d:
   src=self.source(Path(d)/'src');before=h.pack_sha256(src);file=src/'pack_hash.py';file.write_bytes(file.read_bytes()+b'\n# changed hasher\n');self.assertNotEqual(h.pack_sha256(src),before)
 def test_replaced_earlier_file_during_snapshot_refuses_mixed_identity(self):
  with tempfile.TemporaryDirectory() as d:
   src=self.source(Path(d)/'src');original=os.read;calls=0
   def changed(fd,count):
    nonlocal calls
    data=original(fd,count);calls+=1
    if calls==2:
     temp=src/'replacement';temp.write_bytes((src/'__init__.py').read_bytes());os.replace(temp,src/'__init__.py')
    return data
   with patch.object(h.os,'read',changed),self.assertRaisesRegex(ValueError,'snapshot changed'):h.snapshot(src)
 def test_source_replacement_during_copy_refuses(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);src=self.source(root/'src');original=h.pack_sha256
   def changed(path):
    if Path(path)==src:(src/'observer.py').write_bytes((src/'observer.py').read_bytes()+b'\n# changed\n')
    return original(path)
   with patch.object(h,'pack_sha256',changed),self.assertRaisesRegex(ValueError,'source changed'):h.copy_pack(src,root/'dest')
if __name__=='__main__':unittest.main(verbosity=2)
