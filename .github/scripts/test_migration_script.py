"""Regression cases for Planora's generated migration artifacts. Standard library only."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from check_migration_script import verify, verify_row


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.ids = [f"2026010100000{i}_Step{i}" for i in range(3)]
        self.model = [{"id": name, "applied": None} for name in self.ids]
        for name in self.ids:
            for suffix in (".cs", ".Designer.cs"):
                (self.directory / (name + suffix)).touch()
        self.blocks = [
            f"""DO $EF$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM "__EFMigrationsHistory" WHERE "MigrationId" = '{name}') THEN
    INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
    VALUES ('{name}', '10.0.8');
    END IF;
END $EF$;
"""
            for name in self.ids
        ]
        self.sql = ("".join(self.blocks) + "COMMIT;\n").encode()

    def test_requires_exactly_one_row_per_context_before_generation(self):
        rows = ("auth", "category", "todo", "messaging", "collaboration", "realtime")
        for i, name in enumerate(rows):
            role = name.title()
            prefix = f"Services/{role}Api/Planora.{role}"
            row = dict(name=name, project=prefix + ".Infrastructure", startup=prefix + ".Api",
                       context=role + "DbContext")
            verify_row(i, 6, row)
            with self.subTest(role=name):
                self.assertRaises(ValueError, verify_row, i, 5, row)
                self.assertRaises(ValueError, verify_row, (i + 1) % 6, 6, row)
                for key in row:
                    self.assertRaises(ValueError, verify_row, i, 6, {**row, key: "wrong"})

    def test_accepts_complete_artifact(self):
        for data in (self.sql, b"\xef\xbb\xbf" + self.sql.replace(b"\n", b"\r\n")):
            self.assertEqual(verify(data, self.sql, self.model, self.directory), 3)

    def test_rejects_artifact_changes_with_same_ids(self):
        for data in (b"", b"/*" + self.sql + b"*/", self.sql[:-12],
                     self.sql.replace(b"BEGIN", b"", 1), self.sql + b"\xff"):
            with self.subTest(length=len(data)), self.assertRaises(ValueError):
                verify(data, self.sql, self.model, self.directory)

    def test_rejects_incomplete_history_even_if_both_renders_match(self):
        for data in (self.sql.replace(self.blocks[1].encode(), b""),
                     self.blocks[0].encode() + self.sql,
                     self.sql.replace(b"Step0", b"Other"),
                     ("".join(reversed(self.blocks)) + "COMMIT;\n").encode()):
            with self.subTest(length=len(data)), self.assertRaises(ValueError):
                verify(data, data, self.model, self.directory)

    def test_requires_matching_guards_even_when_both_renders_match(self):
        for i, block in enumerate(self.blocks):
            insert = block[block.index("    INSERT"):block.index("    END IF;")]
            for broken in (insert, block.replace("IF NOT EXISTS", "IF EXISTS"),
                           block.replace(self.ids[i], self.ids[i - 1], 1),
                           block.replace("END IF;", "")):
                data = self.sql.replace(block.encode(), broken.encode())
                with self.subTest(index=i, block=broken), self.assertRaises(ValueError):
                    verify(data, data, self.model, self.directory)

    def test_rejects_migration_source_missing_from_both_ef_and_designers(self):
        (self.directory / "AuthDbContextModelSnapshot.cs").touch()
        self.assertEqual(verify(self.sql, self.sql, self.model, self.directory), 3)
        (self.directory / "20260101000003_Uncompiled.cs").touch()
        with self.assertRaises(ValueError):
            verify(self.sql, self.sql, self.model, self.directory)

    def test_rejects_missing_or_inconsistent_metadata(self):
        for model in ([], self.model[1:], self.model[::-1], self.model * 2, [{}]):
            with self.subTest(size=len(model)), self.assertRaises(ValueError):
                verify(self.sql, self.sql, model, self.directory)
        (self.directory / "20260101000003_Extra.Designer.cs").touch()
        with self.assertRaises(ValueError):
            verify(self.sql, self.sql, self.model, self.directory)


if __name__ == "__main__":
    unittest.main()
