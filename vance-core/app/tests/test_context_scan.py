"""Tests for context scanning service + routes (capability T2e).

Covers:
  - SYSTEM_DENY enforced: .ssh / .env paths are skipped
  - Secret detection: file containing AKIA... key is skipped by pre_index_check
  - Incremental: second scan skips unchanged file (same sha256/mtime)
  - Folders mode: only included_paths are walked
  - Full mode without confirm returns needs_consent
  - Memory store write is mocked (no real DB needed)
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

import app.services.context_scan as cs


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _write(tmp_path: Path, name: str, content: str) -> Path:
    p = tmp_path / name
    p.write_text(content, encoding="utf-8")
    return p


# ---------------------------------------------------------------------------
# 1. SYSTEM_DENY is enforced
# ---------------------------------------------------------------------------

class TestDenyList:
    def test_ssh_dir_is_denied(self):
        ssh = Path.home() / ".ssh" / "id_rsa"
        assert cs._is_denied(ssh, cs.SYSTEM_DENY) is True

    def test_env_file_denied_by_glob(self, tmp_path):
        env_file = tmp_path / ".env"
        env_file.write_text("SECRET=x", encoding="utf-8")
        assert cs._is_denied(env_file, cs.SYSTEM_DENY) is True

    def test_env_local_denied(self, tmp_path):
        env_file = tmp_path / ".env.local"
        env_file.write_text("KEY=val", encoding="utf-8")
        assert cs._is_denied(env_file, cs.SYSTEM_DENY) is True

    def test_pem_extension_denied(self, tmp_path):
        pem = tmp_path / "server.pem"
        pem.write_text("-----BEGIN CERTIFICATE-----", encoding="utf-8")
        assert cs._is_denied(pem, cs.SYSTEM_DENY) is True

    def test_key_extension_denied(self, tmp_path):
        key_file = tmp_path / "private.key"
        key_file.write_text("-----BEGIN PRIVATE KEY-----", encoding="utf-8")
        assert cs._is_denied(key_file, cs.SYSTEM_DENY) is True

    def test_normal_py_file_not_denied(self, tmp_path):
        src = tmp_path / "hello.py"
        src.write_text("print('hi')", encoding="utf-8")
        assert cs._is_denied(src, cs.SYSTEM_DENY) is False

    def test_user_addition_adds_on_top(self, tmp_path):
        extra = tmp_path / "notes.txt"
        extra.write_text("personal notes", encoding="utf-8")
        custom_deny = cs.effective_deny_list([str(tmp_path / "notes.txt")])
        assert cs._is_denied(extra, custom_deny) is True

    def test_user_cannot_remove_system_deny(self):
        """SYSTEM_DENY entries must always be present regardless of user input."""
        effective = cs.effective_deny_list(user_additions=[])
        for entry in cs.SYSTEM_DENY:
            assert entry in effective

    def test_scan_skips_planted_env_file(self, tmp_path, monkeypatch):
        """Integration: scan over a folder with .env planted -- it is denied."""
        good = _write(tmp_path, "readme.md", "# Hello world")
        evil = _write(tmp_path, ".env", "SECRET=hunter2")

        store_mock = MagicMock()
        store_mock.add.return_value = "mem_abc"

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH",
                       tmp_path / "manifest.json"):
                scope = cs.ScanScope(mode="folders",
                                     included_paths=[str(tmp_path)])
                result = cs.scan(scope)

        assert result["skipped_denied"] >= 1
        # good file should be indexed
        assert result["indexed"] >= 1
        # store.add should NOT have been called with the .env content
        for call in store_mock.add.call_args_list:
            content_arg = call.args[0] if call.args else call.kwargs.get("content", "")
            assert "hunter2" not in content_arg

    def test_scan_skips_planted_ssh_dir(self, tmp_path, monkeypatch):
        """An .ssh dir inside tmp that is listed in deny_additions is skipped.
        (SYSTEM_DENY covers Path.home()/.ssh; user deny_additions cover other dirs.)
        The key file also has a private-key header so skipped_secret catches it too.
        """
        ssh_dir = tmp_path / ".ssh"
        ssh_dir.mkdir()
        (ssh_dir / "id_rsa").write_text("-----BEGIN OPENSSH PRIVATE KEY-----",
                                         encoding="utf-8")
        _write(tmp_path, "main.py", "print('ok')")

        store_mock = MagicMock()
        store_mock.add.return_value = "mem_xyz"

        # Add the tmp .ssh dir as a user deny addition.
        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH",
                       tmp_path / "manifest.json"):
                scope = cs.ScanScope(mode="folders",
                                     included_paths=[str(tmp_path)],
                                     deny_additions=[str(ssh_dir)])
                result = cs.scan(scope)

        # Either denied or skipped as secret (the private-key header triggers both).
        assert result["skipped_denied"] + result["skipped_secret"] >= 1
        # main.py should be indexed.
        assert result["indexed"] >= 1


# ---------------------------------------------------------------------------
# 2. Secret file detection via pre_index_check
# ---------------------------------------------------------------------------

class TestPreIndexCheck:
    def test_aws_key_is_skipped(self):
        content = "# config\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\n"
        assert cs.pre_index_check(content, "config.py") == cs.SKIP

    def test_github_pat_is_skipped(self):
        content = "token = 'ghp_" + "A" * 36 + "'\n"
        assert cs.pre_index_check(content, "secrets.py") == cs.SKIP

    def test_private_key_header_is_skipped(self):
        content = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow...\n"
        assert cs.pre_index_check(content, "server.key") == cs.SKIP

    def test_openai_key_is_skipped(self):
        content = "OPENAI_API_KEY=sk-" + "x" * 40
        assert cs.pre_index_check(content, ".env") == cs.SKIP

    def test_clean_code_is_indexed(self):
        content = "def hello():\n    return 'Hello, world!'\n"
        assert cs.pre_index_check(content, "hello.py") == cs.INDEX

    def test_scan_skips_secret_file(self, tmp_path):
        """Integration: a planted file with an AWS key is skipped in scan."""
        secret_file = _write(tmp_path, "creds.py",
                              "AWS_KEY = 'AKIAIOSFODNN7EXAMPLE'\n")
        clean_file = _write(tmp_path, "app.py", "def main(): pass\n")

        store_mock = MagicMock()
        store_mock.add.return_value = "mem_001"

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH",
                       tmp_path / "manifest.json"):
                scope = cs.ScanScope(mode="folders",
                                     included_paths=[str(tmp_path)])
                result = cs.scan(scope)

        assert result["skipped_secret"] >= 1
        # clean file is indexed
        assert result["indexed"] >= 1
        # the AWS key value must never reach the store
        for call in store_mock.add.call_args_list:
            content_arg = call.args[0] if call.args else call.kwargs.get("content", "")
            assert "AKIAIOSFODNN7EXAMPLE" not in content_arg


# ---------------------------------------------------------------------------
# 3. Incremental: second scan skips unchanged files
# ---------------------------------------------------------------------------

class TestIncremental:
    def test_unchanged_file_skipped_on_rescan(self, tmp_path):
        good = _write(tmp_path, "utils.py", "x = 1\n")
        manifest_path = tmp_path / "manifest.json"

        store_mock = MagicMock()
        store_mock.add.return_value = "mem_inc"

        kwargs = dict(
            scope=cs.ScanScope(mode="folders", included_paths=[str(tmp_path)]),
        )

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                r1 = cs.scan(**kwargs)

        assert r1["indexed"] == 1
        assert r1["skipped_unchanged"] == 0

        # Second scan: file unchanged.
        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                r2 = cs.scan(**kwargs)

        assert r2["skipped_unchanged"] == 1
        assert r2["indexed"] == 0

    def test_modified_file_reindexed(self, tmp_path):
        p = _write(tmp_path, "data.txt", "version 1\n")
        manifest_path = tmp_path / "manifest.json"

        store_mock = MagicMock()
        store_mock.add.return_value = "mem_v"

        scope = cs.ScanScope(mode="folders", included_paths=[str(tmp_path)])

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                cs.scan(scope)

        # Modify the file (different content -> different sha256).
        time.sleep(0.01)
        p.write_text("version 2\n", encoding="utf-8")
        # Touch mtime explicitly to ensure it differs.
        p.touch()

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                r2 = cs.scan(scope)

        assert r2["indexed"] == 1
        assert r2["skipped_unchanged"] == 0


# ---------------------------------------------------------------------------
# 4. Folders mode: only included_paths are walked
# ---------------------------------------------------------------------------

class TestFoldersMode:
    def test_excluded_dir_not_scanned(self, tmp_path):
        allowed = tmp_path / "allowed"
        excluded = tmp_path / "excluded"
        allowed.mkdir()
        excluded.mkdir()
        _write(allowed, "ok.py", "pass")
        _write(excluded, "secret.py", "super_secret = 42")

        manifest_path = tmp_path / "manifest.json"
        store_mock = MagicMock()
        store_mock.add.return_value = "mem_flt"

        scope = cs.ScanScope(mode="folders", included_paths=[str(allowed)])

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                result = cs.scan(scope)

        assert result["indexed"] == 1
        assert result["scanned"] == 1  # only ok.py

    def test_manual_mode_walks_explicit_paths(self, tmp_path):
        f1 = _write(tmp_path, "f1.py", "a = 1")
        f2 = _write(tmp_path, "f2.py", "b = 2")

        manifest_path = tmp_path / "manifest.json"
        store_mock = MagicMock()
        store_mock.add.return_value = "mem_man"

        # Manual mode: include only f1.
        scope = cs.ScanScope(mode="manual", included_paths=[str(f1.parent)])

        with patch("app.services.context_scan._get_memory_store", return_value=store_mock):
            with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                result = cs.scan(scope)

        assert result["indexed"] >= 1


# ---------------------------------------------------------------------------
# 5. Full mode without confirm returns needs_consent
# ---------------------------------------------------------------------------

class TestFullModeConsent:
    def test_full_mode_without_confirm_returns_needs_consent(self):
        scope = cs.ScanScope(mode="full")
        result = cs.scan(scope, confirm=False)
        assert result.get("needs_consent") is True
        assert "message" in result

    def test_full_mode_with_confirm_does_not_return_needs_consent(self, tmp_path):
        # We restrict the walk to tmp_path by monkeypatching home.
        store_mock = MagicMock()
        store_mock.add.return_value = "mem_full"
        _write(tmp_path, "note.md", "hello")

        scope = cs.ScanScope(mode="full")
        manifest_path = tmp_path / "manifest.json"

        with patch("app.services.context_scan.Path.home", return_value=tmp_path):
            with patch("app.services.context_scan._get_memory_store",
                       return_value=store_mock):
                with patch("app.services.context_scan._MANIFEST_PATH", manifest_path):
                    result = cs.scan(scope, confirm=True)

        assert "needs_consent" not in result
        assert result["mode"] == "full"


# ---------------------------------------------------------------------------
# 6. ScanScope validation
# ---------------------------------------------------------------------------

class TestScanScope:
    def test_invalid_mode_raises(self):
        with pytest.raises(ValueError):
            cs.ScanScope(mode="unknown")

    def test_invalid_extract_mode_raises(self):
        with pytest.raises(ValueError):
            cs.ScanScope(extract_mode="unknown")

    def test_default_scope(self):
        s = cs.ScanScope()
        assert s.mode == "folders"
        assert s.max_file_size_kb == 500
        assert s.extract_mode == "full"


# ---------------------------------------------------------------------------
# 7. Routes import smoke-test (no HTTP needed)
# ---------------------------------------------------------------------------

def test_routes_importable():
    import app.routes.context_scan as rc
    assert hasattr(rc, "router")
    assert rc.router.prefix == "/api/v3/context"


# ---------------------------------------------------------------------------
# 8. effective_deny_list never drops SYSTEM_DENY
# ---------------------------------------------------------------------------

def test_effective_deny_always_includes_system_deny():
    for entry in cs.SYSTEM_DENY:
        assert entry in cs.effective_deny_list()
    assert len(cs.effective_deny_list(["extra"])) == len(cs.SYSTEM_DENY) + 1
