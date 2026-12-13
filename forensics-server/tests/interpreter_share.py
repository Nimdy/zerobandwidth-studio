"""Runs one interpreter's share of forensics-server/tests (#51).

Each module runs under the interpreter production runs its code with. The
service runs on system python3 with the standard library only. Geometry and
spatial-CPU science runs in the frozen F4 geometry environment
(geometry-tool-lock.json: NumPy, Pillow, pycolmap), and so do the modules that
need it to import or to run a NumPy test instead of skipping it.
science-interpreter.json lists those modules; every other test_*.py module is
the service share. A listed module that does not exist is
refused, so the shares always cover every module exactly once.

The science modules that import pycolmap itself (geometry-interpreter.json, a
subset of science-interpreter.json) form the geometry share. pycolmap 3.13.0 is
pinned for linux-aarch64 only, so the geometry share runs in the mandatory
Spark qualification lane (tests/spark/, npm run test:spark), and the science
share, which needs NumPy and Pillow only, runs in the portable npm test on any
machine (2026-12-12).

The service modules that run the installed Forensics tool capsule (capsule-modules.json:
the pinned ExifTool and FFmpeg, written by provision.py) form the capsule share. It runs on
the service interpreter in the Spark qualification lane (2026-12-13), because the public CI
has no Forensics runtime; the rest of the service share runs in the portable npm test.

The frozen F5 research lane runs apart from the supported product (owner F5
disposition, 2026-11-23). research-modules.json lists the modules that assert
frozen F5 campaign state or need a research environment. They form the
research-service and research-science shares, on the same two interpreters,
and run from tests/research/ (npm run test:research), which compares every
result with tests/research/EXPECTED_FAILURES.json. The service, capsule, science and
geometry shares are the supported product's. The six shares cover every
module once.

  python3 -B interpreter_share.py service
  python3 -B interpreter_share.py capsule
  "$FORENSICS_TEST_PYTHON" -B interpreter_share.py science
  "$FORENSICS_TEST_PYTHON" -B interpreter_share.py geometry
  python3 -B interpreter_share.py research-service [--results PATH]
  "$FORENSICS_TEST_PYTHON" -B interpreter_share.py research-science [--results PATH]
  python3 -B interpreter_share.py --list     (JSON: all, service, capsule, science, geometry, research-service, research-science)

--results PATH also writes every test's and subtest's outcome as JSON
(forensics-test-share-results/v1); the printed report and exit status are unchanged.
"""
import importlib.util
import json
import os
import pathlib
import sys
import traceback
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCIENCE_PACKAGES = ('numpy', 'PIL')  # what the science share imports
GEOMETRY_PACKAGES = SCIENCE_PACKAGES + ('pycolmap',)  # what the geometry share imports
SHARES = ('service', 'capsule', 'science', 'geometry', 'research-service', 'research-science')
SCIENCE_SHARES = ('science', 'geometry', 'research-science')


def listed(file):
    names = json.loads((HERE / file).read_text())['modules']
    stale = sorted(set(names) - {path.stem for path in HERE.glob('test_*.py')})
    if stale or len(set(names)) != len(names):
        raise SystemExit(f'{file} names modules that do not exist or repeats one: {stale}')
    return names


def shares():
    every = sorted(path.stem for path in HERE.glob('test_*.py'))
    science = listed('science-interpreter.json')
    geometry = listed('geometry-interpreter.json')
    research = listed('research-modules.json')
    capsule = listed('capsule-modules.json')
    crossed = sorted(set(capsule) & set(science))
    if crossed:
        raise SystemExit(f'capsule-modules.json names science modules; the capsule share runs on the service interpreter: {crossed}')
    outside = sorted(set(geometry) - set(science))
    if outside:
        raise SystemExit(f'geometry-interpreter.json names modules that are not in science-interpreter.json: {outside}')
    return {
        'all': every,
        'service': [name for name in every if name not in science and name not in research and name not in capsule],
        'capsule': sorted(name for name in capsule if name not in research),
        'science': sorted(name for name in science if name not in research and name not in geometry),
        'geometry': sorted(name for name in geometry if name not in research),
        'research-service': [name for name in every if name in research and name not in science],
        'research-science': sorted(name for name in science if name in research),
    }


def detail(err):
    """The line that says why: the exception line, or an import failure's own last line, at most ~300 characters."""
    lines = ''.join(traceback.format_exception_only(err[0], err[1])).strip().splitlines()
    line = lines[0] if lines else ''
    if 'Traceback' in str(err[1]):
        inner = [text.strip() for text in str(err[1]).strip().splitlines() if text.strip()]
        line = inner[-1] if inner else line
    return line if len(line) <= 300 else line[:200] + ' … ' + line[-100:]


class RecordingResult(unittest.TextTestResult):
    """TextTestResult that also keeps one outcome per test and subtest for --results."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.outcomes = []

    def _keep(self, test, outcome, why=None):
        row = {'id': test.id(), 'outcome': outcome}
        if why:
            row['detail'] = why
        self.outcomes.append(row)

    def addSuccess(self, test):
        super().addSuccess(test)
        self._keep(test, 'success')

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self._keep(test, 'FAIL', detail(err))

    def addError(self, test, err):
        super().addError(test, err)
        self._keep(test, 'ERROR', detail(err))

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self._keep(test, 'skip', str(reason))

    def addExpectedFailure(self, test, err):
        super().addExpectedFailure(test, err)
        self._keep(test, 'expectedFailure', detail(err))

    def addUnexpectedSuccess(self, test):
        super().addUnexpectedSuccess(test)
        self._keep(test, 'unexpectedSuccess')

    def addSubTest(self, test, subtest, err):
        super().addSubTest(test, subtest, err)
        if err is None:
            self._keep(subtest, 'success')
        else:
            self._keep(subtest, 'FAIL' if issubclass(err[0], test.failureException) else 'ERROR', detail(err))


def write_results(path, share, result):
    document = {'schema': 'forensics-test-share-results/v1', 'share': share, 'python': sys.executable,
                'testsRun': result.testsRun, 'tests': result.outcomes}
    target = pathlib.Path(path)
    partial = target.with_name(target.name + '.partial')
    partial.write_text(json.dumps(document, indent=1, sort_keys=True) + '\n')
    os.replace(partial, target)


def main(argv):
    if argv == ['--list']:
        print(json.dumps(shares()))
        return 0
    results = None
    if len(argv) == 3 and argv[1] == '--results':
        results = argv[2]
        argv = argv[:1]
    if len(argv) != 1 or argv[0] not in SHARES:
        raise SystemExit(__doc__)
    if argv[0] in SCIENCE_SHARES:
        needed = GEOMETRY_PACKAGES if argv[0] == 'geometry' else SCIENCE_PACKAGES
        missing = [name for name in needed if importlib.util.find_spec(name) is None]
        if missing:
            raise SystemExit(f'The {argv[0]} share needs the frozen geometry environment; {sys.executable} lacks {missing}. '
                             'Set FORENSICS_TEST_PYTHON (on the Spark: python3 scripts/forensics-test-env.py verify --print-python).')
    loader, suite = unittest.TestLoader(), unittest.TestSuite()
    for name in shares()[argv[0]]:
        # Discovery of one module at a time keeps unittest's own sys.path and import behaviour.
        suite.addTests(loader.discover(str(HERE), pattern=f'{name}.py', top_level_dir=str(HERE)))
    result = unittest.TextTestRunner(verbosity=2, resultclass=RecordingResult).run(suite)
    if results:
        write_results(results, argv[0], result)
    return 0 if result.wasSuccessful() and result.testsRun > 0 else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
