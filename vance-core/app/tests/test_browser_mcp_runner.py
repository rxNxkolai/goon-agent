"""browser_mcp_runner tests — honest unavailable path, no real browser spawn."""

from __future__ import annotations

from app.services import browser_mcp_runner as r


def test_run_smoke_uvx_missing_is_honest(monkeypatch):
    monkeypatch.setattr(r.shutil, "which", lambda _name: None)
    out = r.run_smoke("https://example.com", allowed_domains=["example.com"],
                      timeout_s=5.0)
    assert out["executed"] is False
    assert out["status"] == "unavailable"
    assert out["reason"] == "uvx_not_found"


def test_run_smoke_timeout_is_honest(monkeypatch):
    # Force a fake uvx, but make the worker hang so the join() times out.
    monkeypatch.setattr(r.shutil, "which", lambda _name: "uvx")
    import time as _t

    def _slow_exchange(*a, **k):
        _t.sleep(2.0)
        return {"status": "executed", "executed": True, "actions": []}

    monkeypatch.setattr(r, "_exchange", _slow_exchange)
    out = r.run_smoke("https://example.com", allowed_domains=["example.com"],
                      timeout_s=0.2)
    assert out["executed"] is False
    assert out["status"] == "timeout"
    assert out["reason"] == "browser_smoke_timeout"


def test_run_smoke_timeout_kills_child(monkeypatch):
    # P1: on timeout the runner must EXPLICITLY kill the spawned child tree
    # (not rely on OS reaping at process exit). The worker shares its proc
    # handle via `holder`; run_smoke kills it on the join() timeout.
    monkeypatch.setattr(r.shutil, "which", lambda _name: "uvx")
    killed = {"proc": None}
    monkeypatch.setattr(r, "_kill_tree", lambda p: killed.__setitem__("proc", p))

    fake_proc = object()
    import time as _t

    def _slow_exchange(url, *, allowed_domains, cmd, env, holder, **_kw):
        holder["proc"] = fake_proc          # child is "spawned" and shared
        _t.sleep(2.0)                        # then hangs past the deadline
        return {"status": "executed", "executed": True, "actions": []}

    monkeypatch.setattr(r, "_exchange", _slow_exchange)
    out = r.run_smoke("https://example.com", allowed_domains=["example.com"],
                      timeout_s=0.2)
    assert out["executed"] is False
    assert out["status"] == "timeout"
    assert killed["proc"] is fake_proc       # child explicitly killed mid-run


def test_run_smoke_error_is_honest(monkeypatch):
    monkeypatch.setattr(r.shutil, "which", lambda _name: "uvx")

    def _boom(*a, **k):
        raise RuntimeError("mcp child closed stdout (EOF)")

    monkeypatch.setattr(r, "_exchange", _boom)
    out = r.run_smoke("https://example.com", allowed_domains=["example.com"],
                      timeout_s=5.0)
    assert out["executed"] is False
    assert out["status"] == "error"
    assert "EOF" in out["detail"]


class _FakeStdIn:
    def write(self, _b): pass
    def flush(self): pass
    def close(self): pass


class _FakeStdOutEOF:
    def readline(self): return b""   # immediate EOF → read_result raises


class _FakeProc:
    def __init__(self):
        self.pid = 4242
        self.stdin = _FakeStdIn()
        self.stdout = _FakeStdOutEOF()

    def poll(self):
        return None  # "alive" so _kill_tree would attempt a kill


def test_run_smoke_error_path_tears_down_child(monkeypatch):
    # No orphans on error: even when the child dies mid-protocol, _exchange's
    # finally must kill the spawned process tree.
    monkeypatch.setattr(r.shutil, "which", lambda _name: "uvx")
    fake = _FakeProc()
    monkeypatch.setattr(r.subprocess, "Popen", lambda *a, **k: fake)
    killed = {"proc": None}
    monkeypatch.setattr(r, "_kill_tree", lambda p: killed.__setitem__("proc", p))

    out = r.run_smoke("https://example.com", allowed_domains=["example.com"],
                      timeout_s=5.0)
    assert out["executed"] is False
    assert out["status"] == "error"
    assert killed["proc"] is fake   # child explicitly torn down (no orphan)
