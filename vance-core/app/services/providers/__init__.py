"""Concrete model-provider adapters (P6.3+).

Each adapter implements the `ModelProvider` protocol from
`app.services.model_provider`. Adapters are OFF by default and never make a
network call unless explicitly enabled via their own flag. Enabling an adapter
activates its reachability probe + `complete()`, but does NOT by itself route
execution traffic to it — routing wiring is a separate, later slice.
"""
