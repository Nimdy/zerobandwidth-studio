"""Small real-filesystem source ownership tests; no child or namespace launch."""
import copy
import hashlib
import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from spatial_candidate_bundle import PinnedBundle, SCHEMA
from protocol import Refusal


class Tests(unittest.TestCase):
    def fixture(self, root):
        sources = {'first.py': b'import second\nimport sys\nsys.path.insert(0,"private-module-only")\nVALUE=second.VALUE+1\n',
                   'second.py': b'VALUE=40\n'}
        rows = []
        for name, value in sources.items():
            path = root/name
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:os.write(fd, value)
            finally:os.close(fd)
            rows.append({'name': name, 'sha256': hashlib.sha256(value).hexdigest(), 'byteLength': len(value)})
        return {'schema': SCHEMA, 'root': str(root), 'sources': rows}
    def test_exact_bytes_private_import_map_and_descriptor_close(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            record = self.fixture(root)
            paths = list(sys.path)
            with PinnedBundle(record, expected_root=root) as bundle:
                fd = bundle.fd
                self.assertEqual(bundle.load('first').VALUE, 41)
                self.assertEqual(sys.path, paths)
                self.assertEqual(bundle.load('second').VALUE, 40)
            with self.assertRaises(OSError):os.fstat(fd)
    def test_unknown_modules_extra_python_and_hash_drift_refuse(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            record = self.fixture(root)
            with PinnedBundle(record, expected_root=root) as bundle:
                with self.assertRaises(Refusal):bundle.load('../second')
                with self.assertRaises(Refusal):bundle.load('ungranted')
                (root/'second.py').write_bytes(b'VALUE=99\n')
                with self.assertRaisesRegex(Refusal, 'hash changed'):bundle.load('second')
            (root/'extra.py').write_bytes(b'raise Exception()\n')
            with self.assertRaisesRegex(Refusal, 'closure differs'):
                PinnedBundle(record, expected_root=root)
    def test_nonregular_symlink_and_writable_sources_are_not_executed(self):
        for kind in ('symlink', 'directory', 'writable'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                record = self.fixture(root)
                path = root/'second.py'
                if kind == 'writable':path.chmod(0o666)
                else:
                    path.unlink()
                    if kind == 'directory':path.mkdir()
                    else:path.symlink_to(root/'first.py')
                with self.assertRaises((OSError, Refusal)):
                    PinnedBundle(record, expected_root=root)
    def test_source_and_root_replacement_refuse_even_equal_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = pathlib.Path(directory)
            root = parent/'bundle'
            root.mkdir(mode=0o700)
            record = self.fixture(root)
            with PinnedBundle(record, expected_root=root) as bundle:
                old = root/'second.py'
                value = old.read_bytes()
                original_leaf = old.stat()
                original_directory = root.stat()
                old.rename(root/'saved')
                fd = os.open(old, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                try:os.write(fd, value)
                finally:os.close(fd)
                # verify() checks the directory before individual leaves. Make
                # that mutation explicit instead of depending on clock timing.
                os.utime(root, ns=(original_directory.st_atime_ns, original_directory.st_mtime_ns + 1000000))
                self.assertEqual(old.read_bytes(), value)
                self.assertNotEqual(old.stat().st_ino, original_leaf.st_ino)
                self.assertNotEqual(root.stat().st_mtime_ns, original_directory.st_mtime_ns)
                with self.assertRaisesRegex(Refusal, '^Candidate source directory changed$') as refused:
                    bundle.load('second')
                self.assertEqual(refused.exception.code, 'candidate-source-refused')
                self.assertEqual(bundle.modules, {})
            with PinnedBundle(record, expected_root=root) as bundle:
                root.rename(parent/'retained')
                root.mkdir(mode=0o700)
                self.fixture(root)
                with self.assertRaisesRegex(Refusal, '(directory|ancestry) changed'):bundle.verify()
    def test_leaf_metadata_change_refuses_without_directory_mutation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            record = self.fixture(root)
            with PinnedBundle(record, expected_root=root) as bundle:
                leaf = root/'second.py'
                original_leaf = leaf.stat()
                original_directory = root.stat()
                value = leaf.read_bytes()
                leaf.chmod(0o400)
                self.assertEqual(leaf.read_bytes(), value)
                self.assertEqual(leaf.stat().st_ino, original_leaf.st_ino)
                self.assertNotEqual(leaf.stat().st_mode, original_leaf.st_mode)
                fields = ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
                self.assertEqual(tuple(getattr(root.stat(), key) for key in fields),
                                 tuple(getattr(original_directory, key) for key in fields))
                with self.assertRaisesRegex(Refusal, '^Candidate source inode or metadata changed$') as refused:
                    bundle.load('second')
                self.assertEqual(refused.exception.code, 'candidate-source-refused')
                self.assertEqual(bundle.modules, {})
    def test_ancestor_alias_replacement_refuses_even_same_leaf_inode(self):
        with tempfile.TemporaryDirectory() as directory:
            base = pathlib.Path(directory)
            ancestor = base/'ancestor';ancestor.mkdir(mode=0o700)
            root = ancestor/'bundle';root.mkdir(mode=0o700)
            record = self.fixture(root)
            with PinnedBundle(record, expected_root=root) as bundle:
                ancestor.rename(base/'retained')
                ancestor.symlink_to(base/'retained', target_is_directory=True)
                with self.assertRaises((OSError, Refusal)):bundle.load('second')

    def test_manifest_guard_rejects_unbounded_or_duplicate_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            record = self.fixture(root)
            for edit in (lambda v:v.update(root='/another-root'),
                         lambda v:v['sources'].append(dict(v['sources'][0])),
                         lambda v:v['sources'][0].update(byteLength=True),
                         lambda v:v['sources'][0].update(name='../outside.py')):
                bad = copy.deepcopy(record)
                edit(bad)
                with self.assertRaises(Refusal):PinnedBundle(bad, expected_root=root)


if __name__ == '__main__':unittest.main()
