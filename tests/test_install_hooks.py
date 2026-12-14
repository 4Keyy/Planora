"""Exercise the opt-in installer exclusively in disposable Git repositories."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


INSTALLER = Path(__file__).resolve().parents[1] / "scripts" / "install-hooks.sh"
GIT = shutil.which("git")
BASH = (Path(GIT).parents[1] / "bin" / "bash.exe") if os.name == "nt" and GIT else shutil.which("bash")


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_GLOBAL=str(root / "empty"), GIT_CONFIG_NOSYSTEM="1")
        self.clone = root / "own checkout"
        self.other = root / "other checkout"
        for repo in [self.clone, self.other]:
            subprocess.run([GIT, "init", "--quiet", str(repo)], env=self.env, check=True)
            hooks = repo / ".githooks"
            hooks.mkdir()
            hook = hooks / "pre-commit"
            hook.write_text("#!/bin/sh\nexit 1\n")
            hook.chmod(0o755)
        (self.clone / "scripts").mkdir()
        self.script = self.clone / "scripts" / INSTALLER.name
        shutil.copyfile(INSTALLER, self.script)

    def install(self, cwd):
        return subprocess.run([BASH, self.script.as_posix()], cwd=cwd, env=self.env, capture_output=True).returncode

    def config(self, repo, *values):
        return subprocess.run(
            [GIT, "config", "--local", "core.hooksPath", *values], cwd=repo, env=self.env,
            capture_output=True, text=True,
        ).stdout.strip()

    def test_install_and_repeat(self):
        for _ in range(2):
            self.assertEqual(self.install(self.script.parent), 0)
            self.assertEqual(self.config(self.clone), ".githooks")

    def test_preserve_existing_path(self):
        self.config(self.clone, "my hooks")
        self.assertNotEqual(self.install(self.clone), 0)
        self.assertEqual(self.config(self.clone), "my hooks")

    def test_refuse_other_checkout(self):
        self.assertNotEqual(self.install(self.other), 0)
        self.assertEqual(self.config(self.other), "")
        self.assertEqual(self.config(self.clone), "")

    def test_require_hook(self):
        (self.clone / ".githooks" / "pre-commit").unlink()
        self.assertNotEqual(self.install(self.clone), 0)
        self.assertEqual(self.config(self.clone), "")


if __name__ == "__main__":
    unittest.main()
