"""Explicit opt-in, CPU-only validation of the retained native checkpoint.

Run only in the isolated DGX CPU fence with the archive granted read-only.
No fallback pickle, tensor conversion, renderer import or CUDA initialization.
"""
import os
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import research_scene as scene


class RetainedCheckpoint(unittest.TestCase):
    def test_exact_safe_native_checkpoint_full_sh3(self):
        self.assertEqual(os.environ.get('FORENSICS_RESEARCH_CHECKPOINT_CPU'), '1', 'Explicit isolated CPU checkpoint inspection is required')
        import torch
        config = scene.archive_configuration(scene.file_record(scene.ARCHIVE / 'runs/lego-30k/config.json', 65536, scene.CONFIG_SHA))
        record = scene.file_record(scene.ARCHIVE / 'runs/lego-30k/ckpt-030000.pt', 80 * 1024 ** 2, scene.CHECKPOINT_SHA, scene.CHECKPOINT_BYTES)
        with patch.object(torch.cuda, '_lazy_init', side_effect=AssertionError('CPU checkpoint inspection must not initialize CUDA')):
            splats = scene.load_checkpoint(record, config, torch)
        self.assertEqual({k: tuple(t.shape) for k, t in splats.items()}, scene.SHAPES)
        self.assertEqual(sum(t.numel() for t in splats.values()), scene.GAUSSIANS * 59)
        self.assertEqual(splats['shN'].shape[1], 15)
        self.assertTrue(all(t.device.type == 'cpu' and t.dtype == torch.float32 for t in splats.values()))
        with self.assertRaisesRegex(scene.Refusal, 'structure'):
            scene.validate_checkpoint({'step': 30000, 'splats': splats, 'config': config, 'unexpected': {}}, torch, config)
        bad = dict(splats); bad['shN'] = splats['shN'][:, :1]
        with self.assertRaisesRegex(scene.Refusal, 'shape'):
            scene.validate_checkpoint({'step': 30000, 'splats': bad, 'config': config}, torch, config)
        self.assertEqual(scene.file_record(record['path'], 80 * 1024 ** 2), record)


if __name__ == '__main__': unittest.main(verbosity=2)
