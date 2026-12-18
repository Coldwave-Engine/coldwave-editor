"""A disposable upstream and company repository with the fork tools in it, for the tests that run them."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parent


class ForkFixture(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="coldwave fork test-")
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.upstream = self.base / "upstream"
        self.root = self.base / "fork"
        self.env = {
            **os.environ,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_AUTHOR_NAME": "Fork test",
            "GIT_AUTHOR_EMAIL": "fork-test@example.invalid",
            "GIT_COMMITTER_NAME": "Fork test",
            "GIT_COMMITTER_EMAIL": "fork-test@example.invalid",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        self.upstream.mkdir()
        self.git("init", "--initial-branch=main", cwd=self.upstream)
        self.write(
            "package.json",
            json.dumps({"name": "openidea", "version": "1.0.0", "scripts": {}}, indent=2) + "\n",
            self.upstream,
        )
        self.write(
            "src-tauri/tauri.conf.json",
            json.dumps(
                {
                    "productName": "OpenIDEA",
                    "version": "1.0.0",
                    "identifier": "ai.l0ng.openidea",
                    "app": {"windows": [{"title": "OpenIDEA"}]},
                    "bundle": {
                        "createUpdaterArtifacts": True,
                        "copyright": "Copyright 2026 OpenIDEA contributors",
                        "longDescription": "OpenIDEA is an IDE.",
                    },
                    "mainBinaryName": "openidea",
                    "plugins": {
                        "updater": {
                            "pubkey": "upstream-key",
                            "endpoints": ["https://github.com/l0ng-ai/openidea/releases/latest/download/latest.json"],
                        }
                    },
                },
                indent=2,
            ) + "\n",
            self.upstream,
        )
        self.write(
            "index.html",
            '<html><title>OpenIDEA</title><body>\n'
            '<svg class="splash-wordmark" role="img" aria-label="OpenIDEA"><path d="M0 0" /></svg>\n'
            '</body></html>\n',
            self.upstream,
        )
        self.write("README.md", "# OpenIDEA\n\nCopyright 2026 OpenIDEA contributors\n", self.upstream)
        self.write(
            "src/workbench/TitleBar.tsx",
            'export const title = "OpenIDEA";\n',
            self.upstream,
        )
        self.write("conflict.txt", "original\n", self.upstream)
        self.commit(self.upstream, "upstream base")
        self.git("clone", "--no-local", str(self.upstream), str(self.root), cwd=self.base)
        self.git("remote", "rename", "origin", "upstream")
        for name in ("fork.py", "fork_branding.py", "fork_visuals.py", "fork_numbers.py", "fork_import.py", "fork_install.py", "fork_drift.py", "fork_differs.py", "fork_ours.py", "fork_seams.py", "fork_words.py", "fork_json.py"):
            if name == "fork_visuals.py" and not (SCRIPTS / name).exists():
                continue
            target = self.root / "scripts" / name
            target.parent.mkdir(exist_ok=True)
            shutil.copyfile(SCRIPTS / name, target)
        if (SCRIPTS / "branding").exists():
            shutil.copytree(SCRIPTS / "branding", self.root / "scripts/branding")
        self.commit(self.root, "add fork maintenance tools")

    def write(self, relative, content, root=None):
        path = (root or self.root) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def git(self, *args, cwd=None, check=True):
        result = subprocess.run(
            ["git", *args], cwd=cwd or self.root, env=self.env,
            text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        if check and result.returncode:
            self.fail("git {} failed:\n{}\n{}".format(" ".join(args), result.stdout, result.stderr))
        return result.stdout.strip() if check else result

    def cli(self, *args, ok=True):
        result = subprocess.run(
            [sys.executable, str(self.root / "scripts/fork.py"), *args],
            cwd=self.root, env=self.env, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        if ok:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        return result

    def commit(self, root, message):
        self.git("add", "--all", cwd=root)
        self.git("-c", "commit.gpgSign=false", "commit", "-m", message, cwd=root)
        return self.git("rev-parse", "HEAD", cwd=root)

    def brand_and_commit(self):
        self.cli("rename")
        return self.commit(self.root, "brand Coldwave")

    def advance_upstream(self, relative="upstream.txt", content="upstream feature\n"):
        self.write(relative, content, self.upstream)
        return self.commit(self.upstream, "upstream feature")

    def assert_no_merge(self):
        self.assertNotEqual(self.git("rev-parse", "--verify", "MERGE_HEAD", check=False).returncode, 0)
