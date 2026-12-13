"""Source-bound offline contract regression; no media decode or native launch.

The historical independent three-frame oracle remains unchanged. Only the
exact retained 600-second method source owns its revised coverage limitation.
Actual source-inclusive export checks are retained separately as private proof.
"""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('video_navigation_historical_oracle', HERE / 'test_video_navigation_verifier.py')
ORACLE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ORACLE)
METHOD_SHA = '0cf804c8d05f1ebe56fb03c3a4f769840ebfd5a3047fce99d26c7889a395ddd0'
LIMITATION = 'Observed last-minus-first PTS span is at most600 seconds; it excludes an independently established final exposure duration. Declared duration/frame count/rates remain declarations.'


def source_bound_fixture(method_sha=METHOD_SHA, current_limitation=True):
    f = ORACLE.Fixture()
    f.report = copy.deepcopy(f.report)
    f.report['methodSourceSha256'] = method_sha
    if current_limitation:
        f.report['limitations'][7] = LIMITATION
    config = json.loads(f.get('navigation-input.json'))
    config['methodSourceSha256'] = method_sha
    f.set('navigation-input.json', ORACLE.encoded(config, False))
    f.receipt['execution']['service']['commands'][3]['scriptSha256'] = method_sha
    f.set_report(f.report)
    return f


class VideoNavigationSourceContract(unittest.TestCase):
    def test_exact_retained_method_accepts_its_frozen_600_second_limitation(self):
        source_bound_fixture().validate()

    def test_current_sentence_is_not_a_generic_alternative_for_other_sources(self):
        with self.assertRaisesRegex(ValueError, 'resource/scientific contract'):
            source_bound_fixture('4' * 64).validate()

    def test_exact_retained_method_rejects_historical_or_tampered_limitations(self):
        with self.assertRaisesRegex(ValueError, 'resource/scientific contract'):
            source_bound_fixture(current_limitation=False).validate()
        f = source_bound_fixture()
        f.report['limitations'][7] = LIMITATION.replace('at most600 seconds', 'unbounded')
        f.set_report(f.report)
        with self.assertRaisesRegex(ValueError, 'resource/scientific contract'):
            f.validate()

    def test_historical_contract_stays_readable_and_caps_remain_exact(self):
        ORACLE.Fixture().validate()
        for name, value in (('maxObservedSpanSeconds', 601), ('maxFrames', 16385)):
            with self.subTest(cap=name):
                f = source_bound_fixture()
                f.report['limits'][name] = value
                f.set_report(f.report)
                with self.assertRaisesRegex(ValueError, 'resource/scientific contract'):
                    f.validate()


if __name__ == '__main__':
    unittest.main()
