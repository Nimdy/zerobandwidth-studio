"""Whole frozen CPU evaluator output and write-only artifact regressions.

Local kernel checks use the real production filesystem permission builder and
seccomp. ABI3 hosts require the same explicitly test-only filesystem structure
as test_runtime_entropy; the production ABI>=6 guard is never changed on disk.
This is local CPU evidence, not Spark environment qualification.
"""
import builtins
import contextlib
import copy
import ctypes
import errno
import hashlib
import importlib.util
import io
import json
import os
import pathlib
import resource
import stat
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, PngImagePlugin

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import sandbox

ADAPTER = ROOT / 'adapters/spatial_cpu_output.py'
spec = importlib.util.spec_from_file_location('cpu_output_adapter_tested', ADAPTER)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def precreate(directory, names):
    directory.mkdir(mode=0o700)
    for name in names:
        fd = os.open(directory / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)


def fixture(root, child):
    inputs = root / 'inputs'
    inputs.mkdir(mode=0o700)
    frozen = child.io
    files = {}
    targets, views = [], []
    camera = {'model': 'PINHOLE', 'params': [40., 45., 16., 16.],
              'worldToCameraR': [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
              'worldToCameraT': [0., 0., 0.], 'center': [0., 0., 0.]}
    for index in range(4):
        source = np.zeros((32, 32, 3), np.uint8)
        source[4:20, 8:24, index % 3] = 80 + index * 30
        prediction = source.copy()
        prediction[12:20, 12:20] = 255
        blobs = []
        for suffix, array in [('source', source), ('prediction', prediction)]:
            path = inputs / f'{index}-{suffix}.png'
            Image.fromarray(array).save(path)
            row = frozen.blob(path, 'image/png')
            files[row['sha256']] = str(path)
            blobs.append(row)
        layers = inputs / f'{index}-layers.npz'
        np.savez_compressed(layers, depth=np.full((32, 32), 2., np.float32), alpha=np.ones((32, 32), np.float32))
        layer = frozen.blob(layers, 'application/x-npz')
        files[layer['sha256']] = str(layers)
        frame_id = f'held-out-{index}'
        views.append({'frameId': frame_id, 'split': 'held-out', 'width': 32, 'height': 32,
                      'camera': camera, 'rgb': blobs[1], 'layers': layer})
        targets.append({'frameId': frame_id, 'targetSha256': blobs[0]['sha256'], 'masks': []})
    render = {'schema': 'forensic-spatial-render/v1', 'datasetSha256': 'a' * 64,
              'stateSha256': 'b' * 64, 'label': 'reconstructed-synthesized-view',
              'gaussianCount': 4096, 'localizationCellSize': .25, 'views': views}
    path = inputs / 'render.json'
    frozen.write_json(path, render)
    render_hash = hashlib.sha256(path.read_bytes()).hexdigest()
    files[render_hash] = str(path)
    request = {'action': 'spatial-evaluate', 'parameters': {'datasetSha256': 'a' * 64,
        'renderSha256': render_hash, 'targets': targets,
        'datasetCounts': {'registered': 12, 'train': 7, 'validation': 1, 'heldOut': 4, 'rejected': 0},
        'policy': {'version': 'spatial-evaluation-policy/v1', 'metrics': 'rgb-unit-range-v1', 'regionGrid': 4}}}
    req = inputs / 'request.json'
    frozen.write_json(req, request)
    return request, req, files


def argv(req, destination, files):
    return [str(ROOT / 'spatial_child.py'), str(req), str(destination),
            *(item for key in sorted(files) for item in (key, files[key]))]


def original_main(child, arguments):
    previous = sys.argv
    try:
        sys.argv = arguments
        child.main()
    finally:
        sys.argv = previous


@contextlib.contextmanager
def modeled_write_only(directory, calls):
    original_builtin, original_io = builtins.open, io.open

    def guarded(original):
        def opening(path, mode='r', *args, **kwargs):
            if not isinstance(path, int) and pathlib.Path(path).is_relative_to(directory):
                calls.append((str(path), mode))
                if 'r' in mode or '+' in mode:
                    raise PermissionError(errno.EACCES, 'modeled unchanged write-only output boundary', str(path))
            return original(path, mode, *args, **kwargs)
        return opening

    with patch.object(builtins, 'open', guarded(original_builtin)), patch.object(io, 'open', guarded(original_io)):
        yield


def denied(operation):
    try:
        operation()
    except OSError as error:
        if error.errno in (errno.EACCES, errno.EPERM):
            return error.errno
        raise
    raise AssertionError('Expected permission refusal was not reached')


def kernel_probe(root, mode):
    root = pathlib.Path(root)
    child = adapter.load_child()
    manifest = json.loads((root / 'kernel-config.json').read_bytes())
    request, files = manifest['request'], manifest['inputs']
    req, out = pathlib.Path(manifest['requestPath']), pathlib.Path(manifest['output'])
    # Imported serializers and numerical paths run on the same tiny fixture
    # before restriction, so lazy imports do not require an unrelated library
    # directory grant in this narrow permission test.
    warm = root / 'warm'
    precreate(warm, adapter.output_types(request, files, child.io))
    original_main(child, argv(req, warm, files))
    # Explicit-format stream saves call Pillow.preinit whereas extension-path
    # saves can import PNG alone. Production already grants these pinned PIL
    # files; preload them here instead of granting extra local library files.
    Image.preinit()
    prior, foreign = root / 'prior-evidence', out / 'unrelated-output'
    assert prior.read_bytes() == b'preserved prior evidence'
    assert foreign.read_bytes() == b'unrelated output'
    assert os.listdir(out)
    lib = sandbox.load_seccomp()
    observed = sandbox._libc().syscall(444, 0, 0, 1)
    if observed < 3:
        raise RuntimeError('Write-only regression requires Landlock ABI >=3; no skip')
    names = adapter.output_types(request, files, child.io)
    read = [str(req), *files.values()]
    write = [str(out / name) for name in names]
    if mode == 'broad-read-mutant':
        read.extend(write)
    # The source is already loaded; no inherited output/input descriptors exist.
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024**2, 1024**2))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (8, 8))
    args = (read, [], str(pathlib.Path(sys.executable).resolve()), write)
    if observed >= 6:
        sandbox.restrict_filesystem(*args)
        profile = 'unchanged-production-filesystem-and-seccomp'
    else:
        class FilesystemOnlyRuleset(ctypes.Structure):
            _fields_ = [('handled_access_fs', ctypes.c_uint64)]
            def __init__(self, fs, _network, _scoped):
                super().__init__(fs)
        with patch.object(sandbox, 'Ruleset', FilesystemOnlyRuleset), \
             patch.object(sandbox, 'ALL_FS', (1 << 15) - 1), \
             patch.object(sandbox, 'abi', lambda: observed):
            sandbox.restrict_filesystem(*args)
        profile = 'test-only-ABI3-filesystem-structure; unchanged-permission-builder-and-seccomp'
    sandbox.restrict_syscalls(lib)
    if mode == 'old':
        error = denied(lambda: original_main(child, argv(req, out, files)))
        print(json.dumps({'mode': mode, 'profile': profile, 'abi': observed, 'oldErrno': error}), flush=True)
        return
    if mode == 'readback-mutant':
        with patch.object(adapter.IoFacade, 'blob', lambda self, path, media: self.original.blob(path, media)):
            denied(lambda: adapter.run_child(child, argv(req, out, files)))
        print(json.dumps({'mode': mode, 'profile': profile, 'abi': observed, 'readbackDenied': True}), flush=True)
        return
    records = adapter.run_child(child, argv(req, out, files))
    checks = {
        'ownOutputRead': denied(lambda: (out / 'view-000-residual.png').read_bytes()),
        'ownOutputReadWrite': denied(lambda: os.open(out / 'view-000-residual.png', os.O_RDWR)),
        'unrelatedOutputRead': denied(lambda: foreign.read_bytes()),
        'outputEnumeration': denied(lambda: os.listdir(out)),
        'unrelatedPriorEvidenceRead': denied(lambda: prior.read_bytes()),
        'outsideTargetWrite': denied(lambda: os.open(out / '..' / 'prior-evidence', os.O_WRONLY)),
    }
    print(json.dumps({'mode': mode, 'profile': profile, 'abi': observed, 'records': records, 'denials': checks}), flush=True)


class Tests(unittest.TestCase):
    def test_original_path_reproduces_pillow_readwrite_and_complete_adapter_equivalence(self):
        child = adapter.load_child()
        original_modules = child.io, child.np, child.Image
        original_functions = child.np.savez_compressed, child.Image.Image.save, child.io.blob
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            request, req, files = fixture(root, child)
            names = adapter.output_types(request, files, child.io)
            old, expected, actual = root / 'old', root / 'expected', root / 'actual'
            for path in (old, expected, actual):
                precreate(path, names)
            attempts = []
            with modeled_write_only(old, attempts), self.assertRaises(PermissionError) as caught:
                original_main(child, argv(req, old, files))
            self.assertEqual(caught.exception.errno, errno.EACCES)
            self.assertEqual(attempts, [(str(old / 'view-000-residual.png'), 'w+b')])
            original_main(child, argv(req, expected, files))
            with modeled_write_only(actual, []):
                records = adapter.run_child(child, argv(req, actual, files))
            self.assertEqual(len(records), 17)
            for name, row in records.items():
                data = (actual / name).read_bytes()
                self.assertEqual(data, (expected / name).read_bytes(), name)
                self.assertEqual(row['sha256'], hashlib.sha256(data).hexdigest())
                self.assertEqual(row['byteLength'], len(data))
            np.testing.assert_array_equal(child.io.load_arrays(actual / 'view-000-residual.npz')['residual'],
                                          child.io.load_arrays(expected / 'view-000-residual.npz')['residual'])
            with Image.open(actual / 'view-000-mask.png') as a, Image.open(expected / 'view-000-mask.png') as b:
                np.testing.assert_array_equal(np.asarray(a), np.asarray(b))
            self.assertEqual((child.io, child.np, child.Image), original_modules)
            self.assertEqual((child.np.savez_compressed, child.Image.Image.save, child.io.blob), original_functions)
            # The same original consistency entry point consumes the completed
            # reports. Its generated JSON self-hash also cannot reopen output.
            report = child.io.read_json(actual / 'evaluation.json')
            evaluation_sha = hashlib.sha256((actual / 'evaluation.json').read_bytes()).hexdigest()
            consistency_files = {evaluation_sha: str(actual / 'evaluation.json')}
            for view in report['views']:
                row = view['localization']
                consistency_files[row['sha256']] = str(actual / row['basename'])
            consistency_request = {'action': 'scene-consistency', 'parameters': {
                'datasetSha256': 'a' * 64, 'evaluationSha256s': [evaluation_sha],
                'policy': {'version': 'scene-consistency-policy/v1', 'thresholds': 'descriptive-v1'}}}
            creq = root / 'consistency-request.json'
            child.io.write_json(creq, consistency_request)
            ca, cb = root / 'consistency-expected', root / 'consistency-actual'
            for path in (ca, cb):
                precreate(path, adapter.output_types(consistency_request, consistency_files, child.io))
            original_main(child, argv(creq, ca, consistency_files))
            with modeled_write_only(cb, []):
                result = adapter.run_child(child, argv(creq, cb, consistency_files))
            for name in result:
                self.assertEqual((ca / name).read_bytes(), (cb / name).read_bytes())

    def test_dataset_main_exact_bytes_and_main_failure_restores_all_bindings(self):
        from test_spatial_science import fixture as geometry_fixture
        child = adapter.load_child()
        original = child.io, child.np, child.Image
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            geometry, policy = geometry_fixture()
            source = root / 'geometry.json'
            child.io.write_json(source, geometry)
            source_sha = hashlib.sha256(source.read_bytes()).hexdigest()
            request = {'action': 'spatial-dataset', 'parameters': {'geometrySha256': source_sha,
                       'geometryReceiptId': 'fixture', 'policy': policy}}
            req = root / 'request.json'
            child.io.write_json(req, request)
            files = {source_sha: str(source)}
            first, second = root / 'first', root / 'second'
            for out in (first, second):
                precreate(out, adapter.output_types(request, files, child.io))
            original_main(child, argv(req, first, files))
            records = adapter.run_child(child, argv(req, second, files))
            for name in records:
                self.assertEqual((first / name).read_bytes(), (second / name).read_bytes())
            failed = root / 'failed'
            precreate(failed, records)
            previous_argv = sys.argv
            with patch.object(child, 'main', side_effect=ValueError('science refusal')):
                with self.assertRaisesRegex(ValueError, 'science refusal'):
                    adapter.run_child(child, argv(req, failed, files))
            self.assertEqual((child.io, child.np, child.Image), original)
            self.assertIs(sys.argv, previous_argv)

    def test_writer_identity_allowlist_metadata_and_no_global_patch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            out = root / 'outputs'
            precreate(out, ['good.json', 'unwritten.json'])
            writer = adapter.OutputWriter(out, {'good.json': 'application/json', 'unwritten.json': 'application/json'})
            with self.assertRaisesRegex(ValueError, 'before committed'):
                writer.blob(out / 'good.json', 'application/json')
            for path in (out / '../good.json', root / 'good.json', out / 'unknown.json'):
                with self.assertRaisesRegex(ValueError, 'not declared'):
                    writer.serialize(path, 'application/json', lambda b: b.write(b'{}'))
            with self.assertRaisesRegex(ValueError, 'not declared'):
                writer.serialize(out / 'good.json', 'image/png', lambda b: b.write(b'{}'))
            writer.serialize(out / 'good.json', 'application/json', lambda b: b.write(b'{}'))
            row = writer.blob(out / 'good.json', 'application/json')
            row['sha256'] = 'forged'
            self.assertEqual(writer.blob(out / 'good.json', 'application/json')['sha256'], hashlib.sha256(b'{}').hexdigest())
            with self.assertRaisesRegex(ValueError, 'already committed'):
                writer.serialize(out / 'good.json', 'application/json', lambda b: b.write(b'{}'))
            with self.assertRaisesRegex(ValueError, 'every declared'):
                writer.finish()
            path = out / 'unwritten.json'
            path.rename(out / 'preserved-original')
            path.write_bytes(b'')
            path.chmod(0o600)
            with self.assertRaisesRegex(ValueError, 'identity changed'):
                writer.serialize(path, 'application/json', lambda b: b.write(b'{}'))
            self.assertEqual(path.read_bytes(), b'')

    def test_precreated_leaf_refusals_and_check_open_substitution(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            for kind in ('symlink', 'hardlink', 'fifo', 'mode', 'nonempty'):
                out = root / kind
                precreate(out, ['leaf.json'])
                path = out / 'leaf.json'
                if kind == 'symlink':
                    path.unlink(); path.symlink_to(root / 'missing')
                elif kind == 'hardlink':
                    os.link(path, out / 'other')
                elif kind == 'fifo':
                    path.unlink(); os.mkfifo(path, 0o600)
                elif kind == 'mode':
                    path.chmod(0o644)
                else:
                    path.write_bytes(b'prior bytes')
                with self.assertRaises(ValueError):
                    adapter.OutputWriter(out, {'leaf.json': 'application/json'})
            out = root / 'swapped'
            precreate(out, ['leaf.json'])
            writer = adapter.OutputWriter(out, {'leaf.json': 'application/json'})
            original_open = os.open
            def changed(path, flags):
                path.rename(out / 'preserved')
                path.write_bytes(b''); path.chmod(0o600)
                return original_open(path, flags)
            with patch.object(adapter.os, 'open', changed), self.assertRaisesRegex(ValueError, 'opened identity'):
                writer.serialize(out / 'leaf.json', 'application/json', lambda b: b.write(b'{}'))
            self.assertEqual((out / 'leaf.json').read_bytes(), b'')

    def test_limits_serializer_seek_hash_short_write_and_fault_cleanup(self):
        with adapter.BoundedBuffer(6) as buffer:
            buffer.write(b'abcdef'); buffer.seek(0); buffer.write(b'XY')
            self.assertEqual(buffer.getvalue(), b'XYcdef')
            for action in (lambda: buffer.seek(7), lambda: buffer.truncate(7), lambda: buffer.write(b'12345')):
                with self.assertRaises(ValueError): action()
        with patch.object(adapter.resource, 'getrlimit', return_value=(4, 8)):
            self.assertEqual(adapter.current_file_limit(), 4)
        with patch.object(adapter.resource, 'getrlimit', return_value=(0, 0)), self.assertRaises(ValueError):
            adapter.current_file_limit()
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            out = root / 'output'
            precreate(out, ['leaf.json'])
            writer = adapter.OutputWriter(out, {'leaf.json': 'application/json'}, maximum=8)
            with self.assertRaisesRegex(ValueError, 'file limit'):
                writer.serialize(out / 'leaf.json', 'application/json', lambda b: b.write(b'123456789'))
            self.assertEqual((out / 'leaf.json').stat().st_size, 0)
            original_write = os.write
            with patch.object(adapter.os, 'write', lambda fd, data: original_write(fd, data[:2])):
                writer.serialize(out / 'leaf.json', 'application/json', lambda b: (b.write(b'abcd'), b.seek(0), b.write(b'XY')))
            self.assertEqual(writer.blob(out / 'leaf.json', 'application/json')['sha256'], hashlib.sha256(b'XYcd').hexdigest())
            for failure in ('write', 'zero-write', 'fsync', 'close', 'write-and-close'):
                other = root / failure
                precreate(other, ['leaf.json'])
                writer = adapter.OutputWriter(other, {'leaf.json': 'application/json'})
                closed = []
                original_close = os.close
                def closing(fd):
                    closed.append(fd); original_close(fd)
                    if failure in ('close', 'write-and-close'):
                        raise OSError(errno.EIO, 'close failed')
                with contextlib.ExitStack() as stack:
                    stack.enter_context(patch.object(adapter.os, 'close', closing))
                    if failure.startswith('write'):
                        stack.enter_context(patch.object(adapter.os, 'write', side_effect=OSError(errno.ENOSPC, 'write failed')))
                    if failure == 'zero-write':
                        stack.enter_context(patch.object(adapter.os, 'write', return_value=0))
                    if failure == 'fsync':
                        stack.enter_context(patch.object(adapter.os, 'fsync', side_effect=OSError(errno.EIO, 'sync failed')))
                    with self.assertRaises(OSError) as caught:
                        writer.serialize(other / 'leaf.json', 'application/json', lambda b: b.write(b'{}'))
                self.assertEqual(caught.exception.errno, errno.ENOSPC if failure.startswith('write') else None if failure == 'zero-write' else errno.EIO)
                self.assertEqual(len(closed), 1)
                self.assertEqual(writer.committed, {})
                if failure == 'write-and-close': self.assertIn('close also failed', caught.exception.__notes__[0])

    def test_actual_adapter_main_and_closed_serializer_contract(self):
        child = adapter.load_child()
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            request, req, files = fixture(root, child)
            out = root / 'output'
            precreate(out, adapter.output_types(request, files, child.io))
            with patch.object(sys, 'argv', argv(req, out, files)), modeled_write_only(out, []):
                adapter.main()
            result = child.io.read_json(out / 'evaluation.json')
            self.assertEqual(len(result['views']), 4)
            self.assertEqual(result['datasetCounts']['heldOut'], 4)
            with patch.dict(adapter.FROZEN_SOURCES, {'spatial_child.py': '0' * 64}), self.assertRaisesRegex(ValueError, 'Frozen spatial CPU source changed'):
                adapter.load_child()
            for arguments in ([], ['script', 'request', str(out), 'unpaired']):
                with self.assertRaisesRegex(ValueError, 'argument'):
                    adapter.run_child(child, arguments)
            with self.assertRaisesRegex(ValueError, 'Duplicate'):
                adapter.run_child(child, [str(ADAPTER), str(req), str(out), 'x', 'one', 'x', 'two'])
            with self.assertRaisesRegex(ValueError, 'Unsupported'):
                adapter.output_types({'action': 'gaussian-train'}, {}, child.io)
            target = root / 'facades'
            precreate(target, ['x.png', 'x.json'])
            writer = adapter.OutputWriter(target, {'x.png': 'image/png', 'x.json': 'application/json'})
            image = adapter.ImageFacade(child.Image, writer).fromarray(np.zeros((2, 2, 3), np.uint8))
            for kwargs in ({'format': 'JPEG'}, {'optimize': True}):
                with self.assertRaisesRegex(ValueError, 'serialization options'):
                    image.save(target / 'x.png', **kwargs)
            facade = adapter.IoFacade(child.io, writer)
            with self.assertRaisesRegex(ValueError, 'Non-finite'):
                facade.write_json(target / 'x.json', {'value': float('nan')})
            with self.assertRaisesRegex(ValueError, 'declared bound'):
                facade.write_json(target / 'x.json', {'value': 'too long'}, maximum=2)
            self.assertEqual(writer.committed, {})

    def test_real_kernel_write_only_whole_evaluation_denials_and_causal_mutants(self):
        for mode in ('old', 'new', 'readback-mutant', 'broad-read-mutant'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temporary:
                root = pathlib.Path(temporary)
                child = adapter.load_child()
                request, req, files = fixture(root, child)
                out = root / 'outputs'
                precreate(out, adapter.output_types(request, files, child.io))
                (root / 'prior-evidence').write_bytes(b'preserved prior evidence')
                (out / 'unrelated-output').write_bytes(b'unrelated output')
                (root / 'kernel-config.json').write_text(json.dumps({'request': request, 'requestPath': str(req), 'inputs': files, 'output': str(out)}))
                result = subprocess.run([sys.executable, '-B', str(pathlib.Path(__file__).resolve()), '--kernel', str(root), mode],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=12,
                    env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'OPENBLAS_NUM_THREADS': '1', 'OMP_NUM_THREADS': '1'})
                if mode == 'broad-read-mutant':
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(b'Expected permission refusal was not reached', result.stderr)
                    continue
                self.assertEqual(result.returncode, 0, result.stderr.decode())
                proof = json.loads(result.stdout)
                if mode == 'old': self.assertIn(proof['oldErrno'], (errno.EACCES, errno.EPERM))
                if mode == 'readback-mutant': self.assertTrue(proof['readbackDenied'])
                if mode == 'new':
                    self.assertEqual(len(proof['records']), 17)
                    self.assertEqual(len(proof['denials']), 6)
                    for name, row in proof['records'].items():
                        raw = (out / name).read_bytes()
                        self.assertEqual(row['sha256'], hashlib.sha256(raw).hexdigest())
                        self.assertEqual(row['byteLength'], len(raw))


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--kernel':
        kernel_probe(sys.argv[2], sys.argv[3])
    else:
        unittest.main()
