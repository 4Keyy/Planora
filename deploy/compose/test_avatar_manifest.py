"""Synthetic fixtures only. No Docker or production paths."""
import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from avatar_manifest import SIZES, compare, inventory


def populate(root, user="b"*32, omit="", data=(b"one", b"two", b"three")):
    sub = root / user / hashlib.sha256(b"".join(data)).hexdigest()[:16]
    sub.mkdir(parents=True)
    for name, value in zip(SIZES, data):
        if name != omit:
            (sub / name).write_bytes(value)
    return sub


class ManifestTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.source, self.target, self.manifest = base / "source", base / "restore", base / "private.json"
        populate(self.source)
        self.assertEqual(compare("record", self.source, self.manifest), 3)

    def verify(self):
        return compare("verify", self.target, self.manifest)

    def test_round_trip_and_empty_runtime_locks(self):
        populate(self.target)
        locks = self.target / ".locks"
        locks.mkdir()
        (locks / "bb.lock").touch()
        self.assertEqual(self.verify(), 3)

    def test_empty_restore(self):
        self.target.mkdir()
        self.assertRaises(ValueError, self.verify)

    def test_truncated_restore(self):
        populate(self.target, omit="128.webp")
        self.assertRaises(ValueError, self.verify)

    def test_unexpected_content(self):
        (populate(self.target) / "extra.html").write_bytes(b"fixture")
        self.assertRaises(ValueError, self.verify)

    def test_same_size_corruption(self):
        (populate(self.target) / "64.webp").write_bytes(b"ONE")
        self.assertRaises(ValueError, self.verify)

    def test_extra_valid_revision(self):
        populate(self.target)
        populate(self.target, data=(b"new", b"two", b"three"))
        self.assertRaises(ValueError, self.verify)

    def test_wrong_user(self):
        populate(self.target, user="a"*32)
        self.assertRaises(ValueError, self.verify)

    def test_legacy_images_require_an_explicit_opt_in_and_matching_bytes(self):
        for tree in (self.source, self.target):
            tree.mkdir(exist_ok=True)
            (tree / "prior photo.jpg").write_bytes(b"\xff\xd8\xffimage\xff\xd9")
            (tree / "small.png").write_bytes(b"\x89PNG\r\n\x1a\nimage")
        populate(self.target)
        self.assertRaises(ValueError, inventory, self.source)
        private = self.manifest.with_name("mixed.json")
        self.assertEqual(compare("record", self.source, private, include_legacy=True), 5)
        self.assertEqual(compare("verify", self.target, private, include_legacy=True), 5)
        (self.target / "small.png").write_bytes(b"\x89PNG\r\n\x1a\nother")
        with self.assertRaises(ValueError):
            compare("verify", self.target, private, include_legacy=True)

    def test_legacy_mode_refuses_unrelated_or_disguised_files(self):
        for filename, body in (("x.svg", b"<svg/>"), ("x.jpg", b"text"), ("x.png", b""),
                               (".hidden.jpg", b"\xff\xd8\xffhidden")):
            with self.subTest(filename=filename):
                file = self.source / filename
                file.write_bytes(body)
                with self.assertRaises(ValueError):
                    inventory(self.source, include_legacy=True)
                file.unlink()

    def test_link_rejected(self):
        with patch.object(Path, "is_symlink", return_value=True):
            self.assertRaises(ValueError, inventory, self.source)

    def test_refuse_overwrite_or_public_manifest(self):
        self.assertRaises(FileExistsError, compare, "record", self.source, self.manifest)
        self.assertRaises(ValueError, compare, "record", self.source, self.source / "private.json")


if __name__ == "__main__":
    unittest.main()
