"""Workforce EXECUTOR tests, the honest execution path.

These never hit a network or a real model: the single model seam
`workforce_executor._run_model` is patched to either return a real string
(simulating a genuine completion) or raise ModelUnavailable (simulating no
reachable model). Both the workforce store and the workspace output dir are
redirected to temp paths so the real ones are never touched.

Invariants proven here:
  * a role's output equals the text the (mocked) model returned, and the role is
    marked done only after that real response;
  * /run returns ran=True with the model label when a model ran;
  * /run returns ran=False with reason="no_model_available" when no model is
    reachable, AND no role is marked done in that case;
  * file deliverables are written ONLY inside the team workspace dir.
"""

from __future__ import annotations

import importlib
import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def wf_env(monkeypatch):
    """Fresh workforce store + temp workspace out dir, both temp. Reloads the
    workforce + executor modules so they bind to the temp store."""
    store = os.path.join(tempfile.gettempdir(),
                         f"vance-wfx-store-{os.getpid()}-{id(object())}.json")
    outdir = os.path.join(tempfile.gettempdir(),
                          f"vance-wfx-out-{os.getpid()}-{id(object())}")
    monkeypatch.setenv("VANCE_WORKFORCE_STORE", store)
    monkeypatch.setenv("VANCE_WORKFORCE_OUT", outdir)
    from app.services import workforce as wf_mod
    importlib.reload(wf_mod)
    from app.services import workforce_executor as ex_mod
    importlib.reload(ex_mod)
    yield wf_mod, ex_mod, outdir
    try:
        os.remove(store)
    except OSError:
        pass


def _force_model_available(monkeypatch, ex_mod, available: bool):
    """Force the executor's pre-flight model probe to a known answer so the test
    controls availability without any real key or daemon."""
    label = "test/mock-model" if available else None
    monkeypatch.setattr(ex_mod, "model_available",
                        lambda: (available, label))


def test_run_records_real_output_and_marks_done(wf_env, monkeypatch):
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)

    calls: list[str] = []

    def fake_run_model(prompt: str, system: str):
        calls.append(prompt)
        return ("REAL MODEL TEXT for this role", "test/mock-model")

    monkeypatch.setattr(ex_mod, "_run_model", fake_run_model)

    team = wf_mod.WORKFORCE.create(objective="plan and draft a study guide")
    result = ex_mod.EXECUTOR.run(team.id)

    assert result["ran"] is True
    assert result["model"] == "test/mock-model"
    fresh = wf_mod.WORKFORCE.get(team.id)
    # (b) every role's output equals the real returned string,
    # (a)+(real) every role is done only after the real model response.
    assert calls, "model was actually called"
    for r in fresh.roles:
        assert r.status == "done"
        assert r.output == "REAL MODEL TEXT for this role"
    assert fresh.status == "done"


def test_run_without_model_is_honest(wf_env, monkeypatch):
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, False)

    # The model seam must raise if it is ever called — it must NOT be reached
    # because the pre-flight probe already says no model is available.
    def boom(prompt, system):
        raise AssertionError("model must not be called when none is available")

    monkeypatch.setattr(ex_mod, "_run_model", boom)

    team = wf_mod.WORKFORCE.create(objective="research the market and write up")
    result = ex_mod.EXECUTOR.run(team.id)

    # (d) ran=False with the honest reason.
    assert result["ran"] is False
    assert result["reason"] == "no_model_available"
    assert "model" not in result
    # (e) NO role is marked done; they stay needs_model.
    fresh = wf_mod.WORKFORCE.get(team.id)
    assert all(r.status != "done" for r in fresh.roles)
    assert all(r.status == "needs_model" for r in fresh.roles)
    assert all((r.output or "") == "" for r in fresh.roles)


def test_run_when_model_drops_midway_never_fakes_done(wf_env, monkeypatch):
    """If the model raises mid-run, the failing role is NOT marked done."""
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)

    seen: list[str] = []

    def flaky(prompt, system):
        # Succeed on the first role, then drop.
        if not seen:
            seen.append("ok")
            return ("first role real output", "test/mock-model")
        raise ex_mod.ModelUnavailable("dropped")

    monkeypatch.setattr(ex_mod, "_run_model", flaky)

    team = wf_mod.WORKFORCE.create(objective="plan and draft a study guide")
    result = ex_mod.EXECUTOR.run(team.id)

    fresh = wf_mod.WORKFORCE.get(team.id)
    done = [r for r in fresh.roles if r.status == "done"]
    not_done = [r for r in fresh.roles if r.status != "done"]
    # The first role really ran -> done with its real output.
    assert any(r.output == "first role real output" for r in done)
    # At least one later role is not done and carries no fabricated output.
    assert not_done
    assert all((r.output or "") == "" for r in not_done)
    # ran is still True (one role genuinely produced output).
    assert result["ran"] is True


def test_deliverable_written_inside_workspace_only(wf_env, monkeypatch):
    wf_mod, ex_mod, outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)
    monkeypatch.setattr(ex_mod, "_run_model",
                        lambda p, s: ("writer deliverable body", "test/mock-model"))

    team = wf_mod.WORKFORCE.create(objective="draft a study guide")
    ex_mod.EXECUTOR.run(team.id)

    fresh = wf_mod.WORKFORCE.get(team.id)
    assert fresh.deliverables, "a real file deliverable was recorded"
    ws = ex_mod.workspace_dir(team.id).resolve()
    for d in fresh.deliverables:
        p = os.path.realpath(d["path"])
        # The file lives strictly inside the team workspace dir.
        assert os.path.commonpath([p, str(ws)]) == str(ws)
        assert os.path.isfile(p)
    # And the workspace is inside the configured temp out root (never elsewhere).
    assert os.path.realpath(outdir) in os.path.realpath(str(ws))


def test_confined_path_neutralizes_traversal(wf_env):
    """A traversal filename can NEVER resolve outside the team workspace dir:
    the name is sanitized and the resolved path is verified to stay inside."""
    _wf_mod, ex_mod, _outdir = wf_env
    root = ex_mod.workspace_dir("team_x").resolve()
    resolved = ex_mod._confined_path("team_x", "../../etc/passwd").resolve()
    # The resolved path is a direct child of the workspace root, not /etc/passwd.
    assert resolved.parent == root
    assert os.path.commonpath([str(resolved), str(root)]) == str(root)

    # A teamid crafted with traversal is also slugged so it cannot escape root.
    evil = ex_mod.workspace_dir("../../../../tmp/evil").resolve()
    out_root = ex_mod._out_root().resolve()
    assert evil.parent == out_root


def test_output_returns_real_role_text_and_content(wf_env, monkeypatch):
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)
    monkeypatch.setattr(ex_mod, "_run_model",
                        lambda p, s: ("ROLE OUTPUT TEXT", "test/mock-model"))

    team = wf_mod.WORKFORCE.create(objective="plan and draft a study guide")
    ex_mod.EXECUTOR.run(team.id)

    out = ex_mod.EXECUTOR.output(team.id)
    assert out is not None
    assert all(r["output"] == "ROLE OUTPUT TEXT" for r in out["roles"])
    assert out["deliverables"]
    assert out["deliverables"][0]["content"]  # read back from the real file
    assert ex_mod.EXECUTOR.output("team_missing") is None


# --- route-level (HTTP surface) ---------------------------------------------

def test_run_and_output_routes(client, monkeypatch, wf_env):
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)
    monkeypatch.setattr(ex_mod, "_run_model",
                        lambda p, s: ("HTTP ROUTE REAL OUTPUT", "test/mock-model"))

    created = client.post("/api/v3/workforce",
                          json={"objective": "plan and draft a study guide"},
                          headers=DEV)
    assert created.status_code == 200
    tid = created.json()["team"]["id"]

    run = client.post(f"/api/v3/workforce/{tid}/run", headers=DEV)
    assert run.status_code == 200
    body = run.json()
    assert body["ran"] is True
    assert body["model"] == "test/mock-model"
    assert all(r["status"] == "done" for r in body["team"]["roles"])
    assert all(r["output"] == "HTTP ROUTE REAL OUTPUT" for r in body["team"]["roles"])

    out = client.get(f"/api/v3/workforce/{tid}/output", headers=DEV).json()
    assert all(r["output"] == "HTTP ROUTE REAL OUTPUT" for r in out["roles"])

    # Unknown team -> 404 on both new routes.
    assert client.post("/api/v3/workforce/team_missing/run",
                       headers=DEV).status_code == 404
    assert client.get("/api/v3/workforce/team_missing/output",
                      headers=DEV).status_code == 404
    # Unauth rejected.
    assert client.post(f"/api/v3/workforce/{tid}/run").status_code in (401, 403)


def test_run_route_honest_when_no_model(client, monkeypatch, wf_env):
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, False)

    created = client.post("/api/v3/workforce",
                          json={"objective": "draft something useful"},
                          headers=DEV)
    tid = created.json()["team"]["id"]

    run = client.post(f"/api/v3/workforce/{tid}/run", headers=DEV).json()
    assert run["ran"] is False
    assert run["reason"] == "no_model_available"
    assert all(r["status"] != "done" for r in run["team"]["roles"])


def test_deliverable_assembles_self_contained_html(wf_env, monkeypatch):
    """When the model emits html+css+js code blocks, the executor assembles ONE
    self-contained index.html: external <link>/<script src> refs are inlined."""
    wf_mod, ex_mod, _outdir = wf_env
    _force_model_available(monkeypatch, ex_mod, True)
    resp = (
        "Here is the build.\n"
        "```html\n"
        "<!DOCTYPE html><html><head><title>T</title>"
        "<link rel=\"stylesheet\" href=\"style.css\"></head>"
        "<body><canvas id=\"c\"></canvas>"
        "<script src=\"game.js\"></script></body></html>\n"
        "```\n"
        "```css\n"
        "canvas { border: 1px solid black; }\n"
        "```\n"
        "```javascript\n"
        "var marker = 'INLINE_JS_OK';\n"
        "```\n"
    )
    monkeypatch.setattr(ex_mod, "_run_model", lambda p, s: (resp, "test/mock-model"))

    team = wf_mod.WORKFORCE.create(objective="build a playable html snake game")
    ex_mod.EXECUTOR.run(team.id)

    fresh = wf_mod.WORKFORCE.get(team.id)
    names = [d["name"] for d in fresh.deliverables]
    assert "index.html" in names
    assert names[0] == "index.html"      # runnable artifact listed first
    assert "deliverable.md" in names     # full writeup kept
    html_path = next(d["path"] for d in fresh.deliverables if d["name"] == "index.html")
    html = open(html_path, encoding="utf-8").read().lower()
    assert "<style>" in html and "canvas { border" in html   # css inlined
    assert "inline_js_ok" in html                            # js inlined
    assert "<link" not in html                               # external css ref removed
    assert "script src" not in html                          # external js ref removed
