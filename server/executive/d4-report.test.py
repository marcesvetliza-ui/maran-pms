"""Arithmetic/decision regression, not calibration or Railway evidence."""
import importlib.util, unittest
from pathlib import Path
import numpy as np

spec = importlib.util.spec_from_file_location('report', Path(__file__).with_name('d4-report.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)


class Decisions(unittest.TestCase):
    def config(self):
        return dict(r.PROTOCOL, bootstrapReplicates=2000)

    def test_exact_margin_is_not_noninferior(self):
        a = np.ones((30, 3))*100
        x = r.compare(a, a*1.05, 66, 'planning', 'extract', self.config())
        self.assertFalse(x['noninferior'])
        self.assertAlmostEqual(x['deltaPercent'], 5)

    def test_known_effects_and_reproducibility(self):
        a = np.tile(np.array([100., 101., 102.]), (30, 1))
        for effect in [0, 2, 5, 10, 20]:
            x = r.compare(a, a*(1+effect/100), 66, 'planning', 'calibration', self.config())
            self.assertAlmostEqual(x['deltaPercent'], effect)
            self.assertEqual(x, r.compare(a, a*(1+effect/100), 66, 'planning', 'calibration', self.config()))
        self.assertTrue(r.compare(a, a, 66, 'planning', 'calibration', self.config())['calibrated'])

    def test_bad_or_partial_evidence_rejected(self):
        with self.assertRaises(ValueError):
            r.analyze(dict(rooms=66, kind='calibration', pairs=[], complete=True))
        with self.assertRaises(ValueError):
            r.compare(np.ones((31, 3)), np.ones((31, 3)), 66, 'planning', 'extract', self.config())
        for value in [0, float('nan'), -1]:
            with self.assertRaises(ValueError):
                r.stats([1, value])


if __name__ == '__main__':
    unittest.main()
