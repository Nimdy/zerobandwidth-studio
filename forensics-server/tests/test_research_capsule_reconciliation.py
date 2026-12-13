"""Exact owner-reviewed OLD/TARGET pairs; no native execution or pin refresh."""
import copy
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import research_scene as scene
import research_scene_cli as cli


class ReviewedReconciliation(unittest.TestCase):
    def candidates(self):
        before = {}; after = {}
        for name, pair in cli.REVIEWED_CANDIDATE_PAIRS.items():
            before[name] = {'name': name, 'sha256': pair[0][0], 'byteLength': pair[0][1]}
            after[name] = {'name': name, 'sha256': pair[1][0], 'byteLength': pair[1][1]}
        for path in sorted((pathlib.Path(scene.__file__).parent / 'candidate').glob('*.py')):
            if path.name in before: continue
            row = {'name': path.name, **{k: v for k, v in scene.file_record(path, 1024 * 1024).items() if k != 'path'}}
            before[path.name] = row; after[path.name] = copy.deepcopy(row)
        return before, after

    def test_only_exact_reviewed_cache_path_old_and_current_identity_pair(self):
        old, current = cli.REVIEWED_CACHE_PAIR
        record = {'path': '/etc/ld.so.cache', 'sha256': old[0], 'byteLength': old[1]}
        self.assertEqual(cli.reviewed_cache_record(record, current),
                         {'path': '/etc/ld.so.cache', 'sha256': current[0], 'byteLength': current[1]})
        cases = [(dict(record, path='/tmp/ld.so.cache'), current), (dict(record, sha256='f' * 64), current),
                 (dict(record, byteLength=old[1] + 1), current), (record, ('f' * 64, current[1])),
                 (record, (current[0], current[1] + 1)), (record, old)]
        for source, observed in cases:
            with self.subTest(source=source, observed=observed), self.assertRaises(scene.Refusal):
                cli.reviewed_cache_record(source, observed)

    def test_all_four_authenticated_transitions_and_other_twenty_two_identical(self):
        before, after = self.candidates()
        self.assertEqual(len(before), 26); self.assertEqual(len(cli.REVIEWED_CANDIDATE_PAIRS), 4)
        cli.verify_reviewed_candidate_transition(before, after)
        self.assertEqual(cli.REVIEWED_CANDIDATE_PAIRS['analyzer_cpu.py'][1],
            ('75686b04cd9136c4e1e45b2d70f0c88a837d01065cb6861faddd45b1c97bfa0f', 35936))
        self.assertEqual(cli.REVIEWED_FEATURE_COMMIT, '3f65d70fc9c6279872d21280feda0497a0a298ff')

    def test_every_old_and_target_digest_and_size_is_enforced(self):
        for name in cli.REVIEWED_CANDIDATE_PAIRS:
            for side in ('before', 'after'):
                for key, value in (('sha256', 'f' * 64), ('byteLength', 1)):
                    before, after = self.candidates()
                    (before if side == 'before' else after)[name][key] = value
                    with self.subTest(name=name, side=side, key=key), self.assertRaises(scene.Refusal):
                        cli.verify_reviewed_candidate_transition(before, after)

    def test_no_security_module_addition_removal_or_unreviewed_change(self):
        for mutate in ('addition', 'removal', 'security-source'):
            before, after = self.candidates()
            if mutate == 'addition': after['arbitrary.py'] = {'name': 'arbitrary.py', 'sha256': 'a' * 64, 'byteLength': 1}
            elif mutate == 'removal': del after['candidate_filter.py']
            else: after['candidate_filter.py']['sha256'] = 'f' * 64
            with self.subTest(mutate=mutate), self.assertRaises(scene.Refusal):
                cli.verify_reviewed_candidate_transition(before, after)

    def test_reviewed_mode_refuses_wrong_baseline_before_any_output(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            baseline = pathlib.Path(tmp) / 'unregistered.json'; baseline.write_text('{}')
            output = pathlib.Path(tmp) / 'never-created.json'
            with self.assertRaisesRegex(scene.Refusal, 'exact preserved bootstrap'):
                cli.prepare_capsule(baseline, output, reviewed_lego_activation=True)
            self.assertFalse(output.exists())


if __name__ == '__main__': unittest.main(verbosity=2)
