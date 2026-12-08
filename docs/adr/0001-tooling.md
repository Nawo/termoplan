# ADR 0001: Tooling baseline

Date: 2026-12-07. Status: accepted.

## Context
Termoplan targets Home Assistant 2026.12.0, which requires Python ≥ 3.14.2. The project wants
strict typing, reproducible builds and tests that run against the exact core release users have.

## Decisions
1. **Test harness: `pytest-homeassistant==2026.12.0`.** The community package
   `pytest-homeassistant-custom-component` was retired in November 2026; its last release pins core
   2026.10.4. Home Assistant core now publishes `pytest-homeassistant`, versioned with and pinning
   core itself. It provides `enable_custom_integrations`, `hass_ws_client`, `recorder_mock` and the
   syrupy/freezer integration we rely on. The requirements of the core components Termoplan depends
   on (`frontend`, `recorder`) are pinned in `pyproject.toml` at the versions core 2026.12.0 uses.
2. **Python tooling: uv, ruff, mypy --strict.** Ruff's rule set mirrors Home Assistant core's style
   (plain imports for annotations, so TC001–TC003 are off).
3. **TypeScript 6.0.x, not 7.** TypeScript 7 (native compiler) is the npm `latest`, but
   typescript-eslint 8.73 supports only `<6.1` and TS 7 exposes no stable compiler API yet. Type
   checking and linting therefore use 6.0.3. Revisit when typescript-eslint supports TS 7.
4. **No lit-analyzer.** It does not support current TypeScript versions. eslint-plugin-lit and
   strict TypeScript cover template mistakes; component tests cover the rest.
5. **Vite 8 (Rolldown) in build mode with a hashed entry file and `manifest.json`.** The
   integration serves the bundle with an immutable cache and a tiny no-cache loader, so a new card
   version needs only a browser reload (details in a later ADR).
6. **Dependency hygiene.** Versions are pinned exactly. New versions must be at least 14 days old
   (Renovate `minimumReleaseAge`). Core, its test harness and the dev container image are bumped as
   one group.

7. **The respx pytest plugin is disabled** (`-p no:respx`). Home Assistant 2026.12 aliases
   `httpx` to `httpx2` when it is imported, which fails if anything imported `httpx` first; the
   respx plugin does, and pytest loads entry-point plugins in an order that differs between
   machines (CI failed, the Mac passed). Our tests do not use respx; the harness imports it
   itself after Home Assistant.

## Consequences
- Upgrading Home Assistant means bumping `homeassistant`-related pins together and re-running the
  full suite; CI will later also run against the current beta to warn early.
