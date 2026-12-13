"""CPU-only provisioning guards. All writes use disposable fixtures; no tools/GPU."""
import hashlib
import importlib.util
import io
import json
import os
import pathlib
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).parents[1]
SPEC = importlib.util.spec_from_file_location('spatial_provision_test_owner', ROOT / 'provision_spatial.py')
OWNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(OWNER)


class SpatialProvisioning(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)

    def witness(self):
        env = self.root / 'env'
        env.mkdir()
        (env / 'same-version.so').write_bytes(b'exact library')
        path = self.root / 'installed.json'
        OWNER.save(path, {'schema': 'forensics-spatial-installed/v1', 'lockSha256': 'a' * 64,
                          'files': OWNER.installed_files(env)})
        return env, path

    def test_complete_installed_witness_detects_same_version_byte_and_added_file_drift(self):
        env, manifest = self.witness()
        OWNER.verify_installed(env, manifest, 'a' * 64)
        (env / 'same-version.so').write_bytes(b'forged library')
        with self.assertRaisesRegex(RuntimeError, 'refusing to repin'):
            OWNER.verify_installed(env, manifest, 'a' * 64)
        (env / 'same-version.so').write_bytes(b'exact library')
        (env / 'injected.py').write_text('print("untrusted")')
        with self.assertRaises(RuntimeError):
            OWNER.verify_installed(env, manifest, 'a' * 64)

    def test_unwitnessed_prefix_and_changed_lock_refuse(self):
        env, manifest = self.witness()
        with self.assertRaises(RuntimeError):
            OWNER.verify_installed(env, manifest, 'b' * 64)
        manifest.unlink()
        with self.assertRaisesRegex(RuntimeError, 'lacks'):
            OWNER.verify_installed(env, manifest, 'a' * 64)

    def test_symlink_escape_refuses_and_internal_link_is_bound(self):
        env, manifest = self.witness()
        (self.root / 'outside').write_bytes(b'not allowed')
        (env / 'escape').symlink_to(self.root / 'outside')
        with self.assertRaisesRegex(RuntimeError, 'leaves prefix'):
            OWNER.installed_files(env)
        (env / 'escape').unlink()
        (env / 'alias').symlink_to('same-version.so')
        rows = OWNER.installed_files(env)
        self.assertEqual(next(r for r in rows if r['name'] == 'alias')['symlink'], 'same-version.so')

    def test_ancestors_cannot_redirect_private_prefix(self):
        (self.root / 'actual').mkdir()
        (self.root / 'alias').symlink_to(self.root / 'actual', target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError, 'symlink'):
            OWNER.directory(self.root / 'alias/child')

    def test_hashing_fifo_refuses_without_open_block(self):
        fifo = self.root / 'fifo'
        os.mkfifo(fifo)
        with self.assertRaisesRegex(RuntimeError, 'Non-regular'):
            OWNER.record(fifo)

    def test_download_hash_and_length_are_authority_not_http_success(self):
        data = b'pinned artifact'
        pin = {'url': 'https://example.invalid/pinned.whl', 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}
        for payload, expected in [(data, True), (b'forged artifact', False), (data + b'excess', False)]:
            target = self.root / ('artifact-' + str(len(list(self.root.iterdir()))))
            with patch.object(OWNER.urllib.request, 'urlopen', return_value=io.BytesIO(payload)):
                if expected:
                    OWNER.fetch(pin, target)
                    self.assertEqual(target.read_bytes(), data)
                else:
                    with self.assertRaises(RuntimeError):
                        OWNER.fetch(pin, target)
                    self.assertFalse(target.exists())

    def test_cached_download_is_rehashed_and_never_silently_replaced(self):
        target = self.root / 'archive'
        target.write_bytes(b'changed')
        with patch.object(OWNER.urllib.request, 'urlopen', side_effect=AssertionError('network forbidden')):
            with self.assertRaisesRegex(RuntimeError, 'Existing archive'):
                OWNER.fetch({'url': 'https://example.invalid/a', 'sha256': 'a' * 64, 'byteLength': 7}, target)
        self.assertEqual(target.read_bytes(), b'changed')

    def test_tar_paths_links_and_duplicate_entries_fail_before_escape(self):
        for name, symlink in [('root/../../escape', False), ('/absolute', False), ('root/link', True)]:
            archive = self.root / ('archive-' + str(len(list(self.root.iterdir()))) + '.tar')
            with tarfile.open(archive, 'w') as tar:
                info = tarfile.TarInfo(name)
                if symlink:
                    info.type = tarfile.SYMTYPE
                    info.linkname = '/etc/passwd'
                    tar.addfile(info)
                else:
                    info.size = 1
                    tar.addfile(info, io.BytesIO(b'x'))
            with self.assertRaises(RuntimeError):
                OWNER.unpack(archive, self.root / ('output-' + archive.stem))

    def test_lock_freezes_arm64_closure_without_example_or_model_dependencies(self):
        lock = json.loads((ROOT / 'spatial-tool-lock.json').read_text())
        self.assertEqual(lock['gsplatCommit'], '512d366b67073d77ca099ede742683c165dfc23b')
        wheels = {x['name']: x for x in lock['wheels']}
        self.assertEqual(wheels['torch']['version'], '2.11.0+cu130')
        self.assertNotIn('torchvision', wheels)
        self.assertNotIn('lpips', wheels)
        for pin in [*lock['sources'], *lock['wheels']]:
            self.assertRegex(pin['sha256'], r'^[a-f0-9]{64}$')
            self.assertGreater(pin['byteLength'], 0)
            self.assertNotIn('x86_64', pin['filename'])
            self.assertTrue(pin['url'].startswith('https://'))

    def test_runtime_grants_keep_aot_libraries_but_exclude_compiler_assets(self):
        for name in ['gsplat/csrc.so', 'torch/lib/libtorch_cuda.so', 'numpy/_core/_multiarray_umath.so',
                     'nvidia/cu13/lib/libcudart.so.13', 'PIL/Image.py', 'torch-2.11.0.dist-info/METADATA',
                     'torch/_dynamo/eval_frame.py', 'torch/optim/adam.py', 'nvidia/nvshmem/lib/libnvshmem_host.so.3',
                     'setuptools/command/build_ext.py', '_distutils_hack/__init__.py', 'pkg_resources/__init__.py']:
            self.assertTrue(OWNER.is_runtime_file(name), name)
        for name in ['ninja/__init__.py', 'ninja/data/bin/ninja', 'pip/__init__.py',
                     'triton/backends/nvidia/bin/ptxas',
                     'torch/include/ATen/core.h', 'gsplat/cuda/csrc/Adam.cu',
                     'nvidia/cu13/lib/libcudart_static.a',
                     'stdlib/config-3.12-aarch64-linux-gnu/python.o',
                     'stdlib/config-3.12-aarch64-linux-gnu/libpython3.12.a',
                     'nvidia/nvshmem/lib/nvshmem_transport_libfabric.so.3',
                     'nvidia/nvshmem/lib/nvshmem_bootstrap_mpi.so.3']:
            self.assertFalse(OWNER.is_runtime_file(name), name)

    def test_dynamic_driver_resolution_requires_one_actual_arm64_binary(self):
        import types
        path = self.root / 'libcuda.so.123'
        header = bytearray(20)
        header[:6] = b'\x7fELF\x02\x01'
        header[18:20] = (183).to_bytes(2, 'little')
        path.write_bytes(header)
        output = types.SimpleNamespace(stdout=' libcuda.so.1 (libc6,AArch64) => ' + str(path) + '\n')
        with patch.object(OWNER.subprocess, 'run', return_value=output):
            self.assertEqual(OWNER.driver_library(), OWNER.record(path))
            path.write_bytes(b'not an ARM64 driver')
            with self.assertRaisesRegex(RuntimeError, 'AArch64'):
                OWNER.driver_library()
        with patch.object(OWNER.subprocess, 'run', return_value=types.SimpleNamespace(stdout='')):
            with self.assertRaisesRegex(RuntimeError, 'Exactly one'):
                OWNER.driver_library()

    def test_disabled_cache_requires_stable_owner_directory_and_no_existing_entries(self):
        row = OWNER.runtime_cache_directory(self.root)
        self.assertTrue(row['empty'])
        self.assertEqual(row['mode'], 0o700)
        self.assertEqual(OWNER.runtime_cache_directory(self.root), row)
        (pathlib.Path(row['path']) / 'injected').write_text('untrusted cache')
        with self.assertRaisesRegex(RuntimeError, 'remain empty'):
            OWNER.runtime_cache_directory(self.root)

    def test_reference_module_recipe_reaches_builder_environment_and_refuses_expansion(self):
        spec = OWNER.build_spec(self.root, ['registered-cpu-command'])
        self.assertEqual(spec['environment']['BUILD_3DGS'], '1')
        for key in ('BUILD_3DGUT', 'BUILD_2DGS', 'BUILD_ADAM', 'BUILD_RELOC', 'BUILD_LOSSES', 'BUILD_CAMERA_WRAPPERS'):
            self.assertEqual(spec['environment'][key], '0')
        self.assertEqual(spec['environment']['FAST_MATH'], '0')
        self.assertEqual(spec['environment']['TORCH_CUDA_ARCH_LIST'], '12.1')
        altered = json.loads(OWNER.LOCK.read_text())
        altered['buildRecipe']['environment']['BUILD_3DGUT'] = '1'
        path = self.root / 'changed-lock.json'
        path.write_text(json.dumps(altered))
        with patch.object(OWNER, 'LOCK', path):
            with self.assertRaisesRegex(RuntimeError, 'build recipe'):
                OWNER.build_spec(self.root, ['registered-cpu-command'])

    def test_build_toolchain_inventory_binds_headers_and_symlinks_separately_from_runtime(self):
        headers = self.root / 'public-headers'
        headers.mkdir()
        header = headers / 'same-version.h'
        header.write_bytes(b'original declarations')
        (headers / 'alias.h').symlink_to('same-version.h')
        spec = {'readTrees': [str(headers)], 'readFiles': [], 'executables': []}
        with patch.object(OWNER, 'build_spec', return_value=spec):
            before = OWNER.build_toolchain_files(self.root)
            self.assertEqual(len(before['files']), 1)
            self.assertEqual(before['symlinks'][0]['target'], 'same-version.h')
            header.write_bytes(b'changed declarations')
            self.assertNotEqual(OWNER.build_toolchain_files(self.root), before)


if __name__ == '__main__':
    unittest.main()
