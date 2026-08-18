"""Test fixtures.

Tests run with the OpenClaw runtime hard-disabled (no real gateway spawn)
and dev-mode on (so the `dev-token` skip-login path is exercised). The
TestClient is NOT used as a context manager, so FastAPI startup/shutdown
events do not fire — tests assert the contract surface without booting the
supervisor.
"""

from __future__ import annotations

import os
import tempfile

os.environ.setdefault("VANCE_DISABLE_OPENCLAW", "1")
os.environ.setdefault("VANCE_DEV_MODE", "1")
# Never touch the real device-identity file during tests.
os.environ.setdefault(
    "VANCE_DEVICE_STORE",
    os.path.join(tempfile.gettempdir(), "vance-test-openclaw-device.json"),
)
# HERMETIC FEATURE FLAGS: the suite asserts DEFAULT (flag-off) behavior;
# a developer's vance-core/.env.local must never leak into it. config's
# load_dotenv uses override=False, so explicit values set here win. Tests
# that exercise flag-ON paths monkeypatch per-test as before.
for _flag in ("VANCE_PRIVACY_ROUTING_ENABLED", "VANCE_MEMORY_RECALL_ENABLED",
              "VANCE_ORCHESTRATOR_ENABLED", "VANCE_SCHEDULER_LIVE_ENABLED",
              "VANCE_TRIGGERS_LIVE_ENABLED",
              "VANCE_API_SERVER_ENABLED", "VANCE_PROVIDER_OLLAMA_ENABLED",
              "VANCE_AGENT_REACH_ENABLED"):
    os.environ[_flag] = "0"
os.environ.pop("VANCE_AGENT_REACH_BIN", None)
os.environ.pop("VANCE_BROWSER_PROVIDER", None)
# Voice provider defaults to 'local' for the suite; a dev's .env.local must not
# flip the default voice path to voicebox. Tests that exercise the voicebox path
# set VANCE_VOICE_PROVIDER per-test (and point the URL at an unused port).
os.environ["VANCE_VOICE_PROVIDER"] = "local"
os.environ.pop("VANCE_VOICEBOX_URL", None)

import pytest
from fastapi.testclient import TestClient

from app.main import app

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def client() -> TestClient:
    return TestClient(app)
