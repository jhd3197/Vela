# Hub compatibility fixtures

`chat-fixture/` is a hub-owned bridge test app. `widget-fixture/` is a second
one that declares desk widgets and publishes a summary through the bridge, so
the desk's app-widget path is exercised against the real contract. `apps.zip` contains frozen
pre-split app versions for migration, release and action regression tests;
`scripts/fixture_apps.py` extracts them to a temporary directory per process.
`catalog/` pins the Health 1.1.0 release used by browser release tests.
`manifest-v3/` pins the vela-contracts managed web app fixtures (0.5.0) that
`test_managed_contract.py` checks the vendored schema against.
`surface-v1/status.json` contains four read-only server states derived from
`vela-contracts` revision `760485b` and its `valid/dashboard.json` fixture.
The surface proxy and the dashboard renderer use the same documents to check
zero values, expiry metadata, missing data and fractional measurements.

These snapshots intentionally do not follow edits to sibling app repositories.
Canonical app source is in `vela-health`, `vela-meals`, `vela-notes`, `vela-ollama`,
`vela-finance`, `vela-hello` and `vela-system-info`. Update compatibility fixtures
deliberately when adopting a new app contract. A hub checkout needs no sibling
repositories to run its regression tests.
