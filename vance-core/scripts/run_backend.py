"""Vance Core backend launcher with port fallback + dual discovery write.

Mirrors ghost-core's launcher but FIXES the backend.json discovery
mismatch: the chosen URL is written to BOTH
``$GHOST_CONFIG_DIR/backend.json`` (Electron/preflight) AND
``vance-core/.runtime/backend.json`` (bare dev terminal) so port
fallback is actually consumable by the frontend.

Preferred port 5055 (frontend hardcodes it). On WinError 10013
(Hyper-V/AV reservation — see scripts/fix-port-5055.ps1 for the
deterministic netsh fix) it falls back 5056..5059 then ephemeral.

    python scripts/run_backend.py
    python scripts/run_backend.py --reload
    python scripts/run_backend.py --port 5099
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import time
from pathlib import Path

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 5055
FALLBACK_PORTS = (5056, 5057, 5058, 5059)
_REPO = Path(__file__).resolve().parent.parent  # vance-core/


def _runtime_dirs() -> list[Path]:
    dirs: list[Path] = []
    env_dir = os.environ.get("GHOST_CONFIG_DIR")
    if env_dir:
        dirs.append(Path(env_dir))
    dirs.append(_REPO / ".runtime")
    return dirs


def _probe_port(host: str, port: int) -> bool:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        sock.close()


def _pick_port(host: str, preferred: int) -> tuple[int, bool]:
    if _probe_port(host, preferred):
        return preferred, False
    for port in FALLBACK_PORTS:
        if _probe_port(host, port):
            return port, True
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind((host, 0))
        return sock.getsockname()[1], True
    finally:
        sock.close()


def _write_backend_json(host: str, port: int, preferred: int, fallback: bool) -> list[Path]:
    payload = {
        "url": f"http://{host}:{port}",
        "host": host,
        "port": port,
        "preferred_port": preferred,
        "fallback": fallback,
        "service": "vance-core",
        "pid": os.getpid(),
        "ts": int(time.time()),
    }
    written: list[Path] = []
    for d in _runtime_dirs():
        try:
            d.mkdir(parents=True, exist_ok=True)
            p = d / "backend.json"
            p.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            written.append(p)
        except OSError:
            continue
    return written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Vance Core backend launcher")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--reload", action="store_true")
    parser.add_argument("--no-write-config", action="store_true")
    args = parser.parse_args(argv)

    port, fallback = _pick_port(args.host, args.port)
    if fallback:
        print(
            f"[run_backend] preferred {args.port} unavailable "
            f"(WinError 10013 / Hyper-V reservation) — using {port}",
            flush=True,
        )
    else:
        print(f"[run_backend] binding {args.host}:{port}", flush=True)

    if not args.no_write_config:
        for out in _write_backend_json(args.host, port, args.port, fallback):
            print(f"[run_backend] wrote {out}", flush=True)

    import uvicorn

    uvicorn.run("app.main:app", host=args.host, port=port, reload=args.reload, log_level="info")
    return 0


if __name__ == "__main__":
    if str(_REPO) not in sys.path:
        sys.path.insert(0, str(_REPO))
    os.chdir(_REPO)
    sys.exit(main())
