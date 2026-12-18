"""tools/public_tree: the message of an export, the trailer it reads back, and whom it credits."""

import importlib.machinery
import importlib.util
from pathlib import Path
import unittest

TOOL = Path(__file__).resolve().parent.parent / "tools/public_tree/public_tree"
loader = importlib.machinery.SourceFileLoader("public_tree", str(TOOL))
spec = importlib.util.spec_from_loader("public_tree", loader)
public_tree = importlib.util.module_from_spec(spec)
loader.exec_module(public_tree)

A, B = "a" * 40, "b" * 40


class PublicTreeTests(unittest.TestCase):
    def test_a_message_names_its_source_and_reads_back(self):
        first = public_tree.message("0.5.0", "2026-12-11", A)
        self.assertEqual(first, f"Coldwave editor 0.5.0, 2026-12-11\n\nExported-from: {A}\n")
        self.assertEqual(public_tree.exported_from(first), A)
        later = public_tree.message("0.5.0", "2027-01-08", B, ["Co-authored-by: One <one@example.invalid>"])
        self.assertEqual(later.splitlines()[2:], [f"Exported-from: {B}", "Co-authored-by: One <one@example.invalid>"])
        self.assertEqual(public_tree.exported_from(later), B)

    def test_only_one_trailer_in_the_last_paragraph_counts(self):
        exported_from = public_tree.exported_from
        self.assertIsNone(exported_from(f"Exported-from: {A}\n"))  # A title, not a trailer.
        self.assertIsNone(exported_from(f"Title\n\nExported-from: {A}\n\nA later paragraph.\n"))
        self.assertIsNone(exported_from(f"Title\n\nExported-from: {A}\nExported-from: {B}\n"))
        self.assertIsNone(exported_from(f"Title\n\nExported-from: {A[:12]}\n"))
        self.assertIsNone(exported_from(f"Title\n\nexported-from: {A}\n"))
        self.assertEqual(exported_from(f"Title\n\nBody.\n\nCo-authored-by: X <x@example.invalid>\nExported-from: {A}\n"), A)

    def test_outside_contributors_are_credited_once_in_order_of_first_commit(self):
        authors = [("One", "one@example.invalid"), ("Maintainer", "Keeper@Example.invalid"),
                   ("Two", "two@example.invalid"), ("One again", "ONE@example.invalid"), ("Company", "company@example.invalid")]
        known = {"keeper@example.invalid", "company@example.invalid"}
        self.assertEqual(public_tree.coauthors(authors, known),
                         ["Co-authored-by: One <one@example.invalid>", "Co-authored-by: Two <two@example.invalid>"])
        self.assertEqual(public_tree.coauthors([], known), [])

    def test_the_maintainers_list_is_read_without_comments_and_its_absence_refuses(self):
        import tempfile
        with tempfile.TemporaryDirectory() as scratch:
            listed = Path(scratch, "maintainers")
            listed.write_text("# who maintains\nKeeper@Example.invalid  # a maintainer\n\nother@example.invalid\n")
            self.assertEqual(public_tree.maintainers(listed), {"keeper@example.invalid", "other@example.invalid"})
            with self.assertRaises(SystemExit):
                public_tree.maintainers(Path(scratch, "absent"))


if __name__ == "__main__":
    unittest.main()
