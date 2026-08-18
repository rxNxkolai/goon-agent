"""Connector framework package.

Connectors are an OPTIONAL fast-path. Vance can also operate Gmail, Calendar,
and Classroom through the browser (computer-use) without any connector. This
package wires the generic registry + credential store and registers the first
provider (Google, read-only).

Importing this package registers the built-in connectors with REGISTRY.
"""

from __future__ import annotations

from app.services.connectors.base import (
    CRED_STORE,
    REGISTRY,
    Connector,
    CredentialStore,
    ProviderStatus,
    Registry,
    StoredToken,
)
from app.services.connectors.google import GOOGLE_CONNECTOR

# Register built-in connectors on import (idempotent).
REGISTRY.register(GOOGLE_CONNECTOR)

# Providers that are planned but not yet available. Surfaced in the catalog as
# configured:false / reason:"available_soon" so the UI can show them honestly
# without implying they work today.
COMING_SOON = ("slack", "notion")

__all__ = [
    "CRED_STORE",
    "REGISTRY",
    "Connector",
    "CredentialStore",
    "ProviderStatus",
    "Registry",
    "StoredToken",
    "GOOGLE_CONNECTOR",
    "COMING_SOON",
]
