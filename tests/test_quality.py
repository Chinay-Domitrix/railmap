# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""The policy must not silently relax when coverage is missing or rounded."""

import unittest

from quality import check_measures


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.measures: dict[str, float] = {
            "security_rating": 1,
            "reliability_rating": 1,
            "sqale_rating": 1,
            "violations": 0,
            "coverage": 100,
            "uncovered_lines": 0,
            "uncovered_conditions": 0,
            "duplicated_lines": 0,
            "duplicated_lines_density": 0,
            "lines_to_cover": 3000,
            "new_lines": 1,
        }
        for name, value in list(self.measures.items()):
            if name != "new_lines":
                self.measures["new_" + name] = value
        self.measures["new_maintainability_rating"] = self.measures.pop(
            "new_sqale_rating"
        )
        self.measures["new_lines_to_cover"] = 1

    def test_targets_apply_to_overall_code_and_one_line_changes(self):
        self.assertEqual(check_measures(self.measures), [])
        for name in self.measures:
            if name.endswith("lines_to_cover") or name == "new_lines":
                continue
            with self.subTest(metric=name):
                bad = self.measures.copy()
                bad[name] = 99.99 if name.endswith("coverage") else bad[name] + 1
                self.assertTrue(check_measures(bad))
                del bad[name]
                self.assertTrue(check_measures(bad))

    def test_one_missed_line_fails_despite_rounded_100_percent(self):
        self.measures.update(
            new_lines=10000, new_lines_to_cover=10000, lines_to_cover=20000
        )
        for scope in ("", "new_"):
            with self.subTest(scope=scope):
                metric = scope + "uncovered_lines"
                rounded = {**self.measures, metric: 1}
                self.assertEqual(rounded[scope + "coverage"], 100)
                self.assertEqual(check_measures(rounded), [f"{metric} = 1, required 0"])

    def test_no_new_executable_lines_still_requires_overall_coverage(self):
        self.measures.update(new_lines=0, new_lines_to_cover=0)
        del self.measures["new_coverage"], self.measures["new_duplicated_lines_density"]
        self.assertEqual(check_measures(self.measures), [])
        del self.measures["coverage"]
        self.assertTrue(check_measures(self.measures))
