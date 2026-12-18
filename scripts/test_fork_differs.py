"""Upstream's files that differ here with no seam: the list, its causes, the document, and the check itself."""
import collections
from pathlib import Path
import re
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))

import fork_differs
import fork_ours
import fork_seams

# The files listed, by cause. A file leaves the list with a seam row or with upstream's text, and its
# cause's number goes down. A file whose cause is found to be another moves to it, so one number may
# rise by what another falls; the sum (TOTAL) never rises. Nothing is added to make the check pass: a
# file that newly differs gets a seam row.
LISTED = {
    "data-tool": 52,
    "plugin-documents": 33,
    "loaded-on-first-use": 31,
    "crew-preview-host": 27,
    "fixes": 26,
    "editor-core": 17,
    "composer": 9,
    "notebook": 7,
    "carried-look": 7,
    "removed": 17,
}

TOTAL = 226


def rows_of(section):
    return [tuple(cell.replace("\\|", "|") for cell in row) for row in re.findall(r"^\| (.*?) \| (.*?) \| (.*) \| (.*) \|$", section, re.M)]


class TheList(unittest.TestCase):
    def setUp(self):
        self.listed = fork_differs.listed(ROOT)

    def test_every_line_names_a_file_of_upstreams_with_a_known_cause_in_order(self):
        theirs = fork_ours.upstream(ROOT)
        self.assertEqual([path for path in self.listed if path not in theirs], [])
        self.assertEqual(sorted(set(self.listed.values()) - {cause[0] for cause in fork_differs.CAUSES}), [])
        self.assertEqual(list(self.listed), sorted(self.listed))

    def test_the_numbers_by_cause_are_the_pinned_ones(self):
        self.assertEqual(dict(collections.Counter(self.listed.values())), LISTED, "LISTED follows the list in the same commit.")
        self.assertEqual(sum(LISTED.values()), TOTAL, "The sum only goes down, and TOTAL with it.")

    def test_nothing_listed_has_a_record_of_another_kind(self):
        self.assertEqual([path for path in self.listed if fork_differs.recorded(path)], [])

    def test_the_document_has_the_causes_with_their_numbers(self):
        text = (ROOT / "docs/fork/seams.md").read_text()
        section = text[text.index("## Upstream's files that differ here with no seam") : text.index("## Seams waiting for the upstream sync")]
        want = [(title, str(LISTED[key]), whose, reach) for key, title, whose, reach in fork_differs.CAUSES if key in LISTED]
        self.assertEqual(rows_of(section)[2:], want)
        self.assertIn(f"{sum(LISTED.values())} of upstream's files", " ".join(section.split()))


class TheSeamTableAndItsDocument(unittest.TestCase):
    def test_they_hold_the_same_rows_word_for_word(self):
        # Until 25 Nov 2026 the document had two rows the table lacked, so the import tool did not stop at those files.
        text = (ROOT / "docs/fork/seams.md").read_text()
        table = text[: text.index("## Upstream's files that differ here with no seam")]
        written = [tuple(cell.replace("\\|", "|") for cell in row) for row in re.findall(r"^\| `([^`]+)` \| (.*?) \| (.*) \| `(.*)` \|$", table, re.M)]
        self.assertEqual(sorted(set(written) - set(fork_seams.SHARED_CONTRACTS)), [], "rows of docs/fork/seams.md that scripts/fork_seams.py lacks")
        self.assertEqual(sorted(set(fork_seams.SHARED_CONTRACTS) - set(written)), [], "rows of scripts/fork_seams.py that docs/fork/seams.md lacks")
        self.assertEqual(len(written), len(fork_seams.SHARED_CONTRACTS))


class TheCheck(unittest.TestCase):
    def test_the_listed_files_are_the_files_that_differ_with_no_record(self):
        said = fork_differs.check(ROOT)
        if said is None:
            self.skipTest("Not checked: upstream's baseline commit is not in this repository.")
        self.assertEqual(said, [])


if __name__ == "__main__":
    unittest.main()
