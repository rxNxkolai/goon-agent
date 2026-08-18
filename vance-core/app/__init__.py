"""Vance Core — Vance-owned backend over an OpenClaw-capable runtime.

Replaces ghost-core. Owns: frontend API contract, task engine, streaming,
risk/approval/payment safety, token optimization, agent registry, diagnostics.
OpenClaw (vendored, pinned) is the supervised execution substrate.
"""

__version__ = "0.2.0"  # kept == ghost-core for /health frontend/tooling compat
