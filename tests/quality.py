# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Check raw coverage before merging and Sonar measures after a main-branch scan.

The Free plan cannot attach a custom quality gate. Never depend on the rounded
percentage alone, the built-in gate's small-change exception, or an analysis
from a different revision. The public measures API needs no scanner secret.
"""

import json
import os
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree

PROJECT = "Chinay-Domitrix_railmap"
RATINGS = ("reliability_rating", "security_rating", "sqale_rating")
COUNTS = ("violations", "duplicated_lines", "uncovered_lines", "uncovered_conditions")
METRICS = (
    *RATINGS,
    *COUNTS,
    "coverage",
    "branch_coverage",
    "duplicated_lines_density",
    "lines_to_cover",
    "conditions_to_cover",
)


def new_key(metric: str) -> str:
    """Sonar uses different names for the two maintainability ratings."""
    return "new_maintainability_rating" if metric == "sqale_rating" else "new_" + metric


def check_measures(values: dict[str, float]) -> list[str]:
    """Require exact targets even for a single new line. Missing data fails closed."""
    errors = []
    for new in (False, True):
        expected = {metric: 1 for metric in RATINGS}
        expected.update(dict.fromkeys(COUNTS, 0))
        expected.update(coverage=100, branch_coverage=100, duplicated_lines_density=0)
        if new and values.get("new_conditions_to_cover") == 0:
            # Straight-line changes have no condition percentage. The raw
            # count of uncovered conditions must still be present and zero.
            del expected["branch_coverage"]
        if new and values.get("new_lines_to_cover") == 0:
            # No percentage exists for a change such as a documentation edit.
            del expected["coverage"]
        if new and values.get("new_lines") == 0:
            del expected["duplicated_lines_density"]
        for metric, target in expected.items():
            key = new_key(metric) if new else metric
            actual = values.get(key)
            if actual != target:
                errors.append(f"{key} = {actual}, required {target}")
    return errors


def sonar_api(endpoint: str, **params):
    url = "https://sonarcloud.io/api/" + endpoint + "?" + urlencode(params)
    with urlopen(url, timeout=30) as response:
        return json.load(response)


def check_revision(sha: str) -> None:
    result = sonar_api("project_analyses/search", project=PROJECT, ps=1)
    if result["analyses"][0]["revision"] != sha:
        raise RuntimeError(
            "The latest Sonar analysis does not match the checked-out commit"
        )


def sonar_policy(sha: str) -> list[str]:
    """Bracket the reads so a newer scan cannot give this commit a passing result."""
    check_revision(sha)
    keys = [*METRICS, *map(new_key, METRICS), "new_lines"]
    result = sonar_api(
        "measures/component", component=PROJECT, metricKeys=",".join(keys)
    )
    values = {}
    for measure in result["component"]["measures"]:
        record = measure if "value" in measure else measure["periods"][0]
        values[measure["metric"]] = float(record["value"])
    print(json.dumps(values, indent=2, sort_keys=True))
    errors = check_measures(values)
    issues = sonar_api("issues/search", componentKeys=PROJECT, resolved="false", ps=1)
    count = issues["paging"]["total"]
    if count:
        errors.append(f"{count} unresolved Sonar issues")
    check_revision(sha)
    return errors


def coverage_policy() -> list[str]:
    """Check absolute misses, including branches. Overall 100% also covers new code."""
    errors = []
    files = set()
    counts = dict.fromkeys(("LF", "LH", "BRF", "BRH"), 0)
    for line in Path("coverage/lcov.info").read_text().splitlines():
        field, _, value = line.partition(":")
        if field == "SF":
            files.add(Path(value))
        if field in counts:
            counts[field] += int(value)
    xml = ElementTree.parse("coverage/python.xml")
    for entry in xml.iterfind(".//class"):
        files.add(Path("scripts") / entry.attrib["filename"])
    for config in ("playwright.config.ts", "vite.config.ts"):
        if Path(config) not in files:
            errors.append(f"Missing coverage for {config}")
    for folder in [Path("src"), Path("scripts")]:
        for path in folder.rglob("*"):
            if path.suffix in {".ts", ".tsx", ".mjs", ".py"} and path not in files:
                errors.append(f"Missing coverage for {path}")
    stats = xml.getroot().attrib
    for label, covered, total in (
        ("JavaScript/TypeScript lines", counts["LH"], counts["LF"]),
        ("JavaScript/TypeScript branches", counts["BRH"], counts["BRF"]),
        ("Python lines", int(stats["lines-covered"]), int(stats["lines-valid"])),
        (
            "Python branches",
            int(stats["branches-covered"]),
            int(stats["branches-valid"]),
        ),
    ):
        print(f"{label} covered {covered}/{total}")
        if total == 0 or covered != total:
            errors.append(f"{label} must have 100% coverage")
    return errors


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["sonar"]:
            failures = sonar_policy(os.environ["GITHUB_SHA"])
            # The analysis belongs to this revision even if a threshold failed.
            # Require the scanner's upload receipt before releasing the reports.
            if (
                "GITHUB_OUTPUT" in os.environ
                and Path(".scannerwork/report-task.txt").is_file()
            ):
                with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
                    print("processed=true", file=output)
        case ["coverage"]:
            failures = coverage_policy()
        case _:
            raise SystemExit("Usage: python3 tests/quality.py {coverage|sonar}")
    for failure in failures:
        print(f"::error::{failure}")
    sys.exit(bool(failures))
