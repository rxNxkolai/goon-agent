"""USER.md + PERSONA.md profile/persona files — char-bounded, hot-read, safe."""

from __future__ import annotations

import pytest

from app.services.profile import ProfileStore

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def store(tmp_path):
    return ProfileStore(tmp_path / "profile")


def test_defaults_when_missing(store):
    assert "User Profile" in store.read("user")
    assert "Vance Persona" in store.read("persona")
    assert store.exists("user") is False  # default returned, not written


def test_write_then_hot_read(store):
    store.write("user", "# Me\n- Name: Nikolai\n")
    assert "Nikolai" in store.read("user")
    assert store.exists("user") is True


def test_char_bound(store):
    res = store.write("persona", "x" * 99999)
    assert res["ok"] is True and res["chars"] <= 4000
    assert len(store.read("persona")) <= 4000


def test_status_has_no_content(store):
    store.write("user", "SECRET-NICKNAME-12345")
    st = store.status()
    import json
    assert "SECRET-NICKNAME" not in json.dumps(st)   # content never in diagnostics
    assert st["user"]["chars"] > 0 and st["hot_reload"] is True


def test_unknown_kind_is_safe(store):
    assert store.read("bogus") == ""
    assert store.write("bogus", "x")["ok"] is False


# ── endpoints ────────────────────────────────────────────────────────────────

def test_get_and_put_profile(client):
    body = client.get("/api/v3/profile", headers=DEV).json()
    assert "user_md" in body and "persona_md" in body
    r = client.put("/api/v3/profile", json={"user_md": "# Me\n- Name: Test\n"}, headers=DEV)
    assert r.status_code == 200 and r.json()["ok"] is True
    assert "Test" in client.get("/api/v3/profile", headers=DEV).json()["user_md"]


def test_put_requires_a_field(client):
    assert client.put("/api/v3/profile", json={}, headers=DEV).status_code == 400


def test_diagnostics_include_profile(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert rt["profile"]["hot_reload"] is True
