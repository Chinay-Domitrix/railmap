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
            "branch_coverage": 100,
            "conditions_to_cover": 1500,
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
            if name.endswith("_to_cover") or name == "new_lines":
                continue
            with self.subTest(metric=name):
                bad = self.measures.copy()
                bad[name] = 99.99 if name.endswith("coverage") else bad[name] + 1
                self.assertTrue(check_measures(bad))
                del bad[name]
                self.assertTrue(check_measures(bad))

    def test_one_miss_fails_despite_rounded_100_percent(self):
        self.measures.update(
            new_lines=10000, new_lines_to_cover=10000, lines_to_cover=20000
        )
        for scope in ("", "new_"):
            for count in ("uncovered_lines", "uncovered_conditions"):
                with self.subTest(scope=scope, count=count):
                    metric = scope + count
                    rounded = {**self.measures, metric: 1}
                    self.assertEqual(rounded[scope + "coverage"], 100)
                    self.assertEqual(rounded[scope + "branch_coverage"], 100)
                    self.assertEqual(
                        check_measures(rounded), [f"{metric} = 1, required 0"]
                    )

    def test_straight_line_code_has_no_new_branch_percentage(self):
        self.measures.update(new_conditions_to_cover=0)
        del self.measures["new_branch_coverage"]
        self.assertEqual(check_measures(self.measures), [])
        del self.measures["new_uncovered_conditions"]
        self.assertTrue(check_measures(self.measures))

    def test_no_new_executable_lines_still_requires_overall_coverage(self):
        self.measures.update(
            new_lines=0, new_lines_to_cover=0, new_conditions_to_cover=0
        )
        for metric in ("coverage", "branch_coverage", "duplicated_lines_density"):
            del self.measures["new_" + metric]
        self.assertEqual(check_measures(self.measures), [])
        del self.measures["coverage"]
        self.assertTrue(check_measures(self.measures))
