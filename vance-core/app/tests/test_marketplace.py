"""Hermetic tests for the Agent Skills Marketplace (no network)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest

from app.routes import marketplace as mp


def test_catalog_loads_with_required_fields():
    cat = mp.load_catalog()
    assert cat.get("items"), "catalog should ship seed items"
    for it in cat["items"]:
        # Credit + source link are the whole point of the marketplace.
        for field in ("id", "name", "summary", "author", "repo_url", "kind", "category"):
            assert it.get(field), f"{it.get('id')} missing {field}"
        assert it["repo_url"].startswith("https://github.com/")


def test_entry_lookup():
    cat = mp.load_catalog()
    first = cat["items"][0]["id"]
    assert mp._entry(cat, first) is not None
    assert mp._entry(cat, "does-not-exist") is None


def test_safe_extract_blocks_zip_slip(tmp_path: Path):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("evil/../../escape.txt", "pwned")
    buf.seek(0)
    with zipfile.ZipFile(buf) as zf:
        with pytest.raises(ValueError):
            mp._safe_extract(zf, tmp_path / "dest")
    assert not (tmp_path / "escape.txt").exists()


def test_safe_extract_normal_returns_top_dir(tmp_path: Path):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("owner-repo-abc123/SKILL.md", "---\nname: x\n---\nbody")
        zf.writestr("owner-repo-abc123/scripts/run.py", "print('hi')")
    buf.seek(0)
    with zipfile.ZipFile(buf) as zf:
        top = mp._safe_extract(zf, tmp_path / "dest")
    assert top.name == "owner-repo-abc123"
    assert (top / "SKILL.md").exists()


def test_discover_packs_finds_markers_and_skips_noise(tmp_path: Path):
    (tmp_path / "skills" / "alpha").mkdir(parents=True)
    (tmp_path / "skills" / "alpha" / "SKILL.md").write_text("x", encoding="utf-8")
    (tmp_path / "skills" / "beta").mkdir(parents=True)
    (tmp_path / "skills" / "beta" / "SKILL.md").write_text("y", encoding="utf-8")
    # Noise that must be ignored.
    (tmp_path / "node_modules" / "pkg").mkdir(parents=True)
    (tmp_path / "node_modules" / "pkg" / "SKILL.md").write_text("z", encoding="utf-8")

    found = {p.name for p in mp._discover_packs(tmp_path)}
    assert found == {"alpha", "beta"}


def test_install_validates_ref_format():
    res = mp._do_install({"id": "x", "install_ref": "not a ref; rm -rf"})
    assert res["ok"] is False
    assert res["reason"] == "bad_install_ref"
