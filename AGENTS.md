# Termoplan: rules for contributors and coding agents

Termoplan is a Home Assistant custom integration (`custom_components/termoplan`, Python 3.14) plus
two dashboard cards (`frontend/`, TypeScript + Lit) shipped inside the integration. It plans and
applies weekly heating setpoints per room. It controls real heating in real homes, so correctness
beats speed.

## Golden rules
- `make check` must be green before anything is called done (ruff, ruff format, mypy --strict,
  pytest with coverage, tsc, eslint, prettier, vitest, build). Report the actual output.
- The UX spec is `docs/mockup/termoplan.html`. Deviations need a reason in an ADR (`docs/adr/`).
- Schedule semantics live in `spec/schedule.md` (ADR 0002). Python
  (`custom_components/termoplan/model/`) and TypeScript (`frontend/src/core/`) must both pass every
  vector in `spec/vectors/`. Change the spec and the hand-derived vectors first, then both
  implementations, then regenerate `differential.json` with `make vectors` (never edit it by hand).
- `model/` and `core/` keep 100 % branch coverage. After touching them run `make test-thorough`
  (property tests with 5000 examples each).
- `model/` and `frontend/src/core/` are pure: no Home Assistant, DOM or Lit imports (enforced by
  lint). Put all logic that can be pure there and test it exhaustively.
- Nothing may send commands to devices unless the global `observation_only` option is off **and**
  the room's control switch is on (`TermoplanHub.commands_allowed` and
  `RoomEngine.commands_allowed`; ADR 0007). Every command goes through `actuator.Actuator`, which
  rate-limits it; decisions about what to send live in `model/control.py`.
- Control changes need a scenario in `tests/integration/test_control.py` on the fake valves of
  `tests/integration/fake_trv.py` (immediate, late, echoing, slow, failing, silent, hanging).
- Temperatures are compared as integer tenths (`to_tenths`), never as floats.
- All schedule time maths uses the Home Assistant server time zone, never the browser's.

## Python conventions (follow Home Assistant core)
- Async only; never block the event loop. Database work goes through the recorder executor.
- Typed everywhere; `mypy --strict` clean. No `Any` where a real type exists.
- Schemas use `probatio` (Home Assistant's validation library since 2026.11), never `voluptuous`,
  which core no longer depends on.
- Devices belong to one config entry (HA 2026.12): look them up with
  `async_get_device_by_identifier` or `dr.async_entries_for_config_entry`, remove them with
  `async_remove_device`.
- Small `try` blocks around the call that raises. No `str(err)` in translated exceptions.
- Constants used by more than one module go in `const.py`.
- Comments explain why, not what. No section-divider comments.
- Tests: typed parameters, `pytest.mark.parametrize` with `pytest.param(..., id=...)`, no
  branching in tests, syrupy snapshots for large outputs, `freezer` for time.

## Frontend conventions
- TypeScript strict (see `tsconfig.json`); typescript-eslint `strictTypeChecked`. No `any`, no
  non-null assertions to silence the compiler.
- Lit templates only; never assign `innerHTML` with data.
- Colours come from Home Assistant theme variables, so light and dark themes both work.
- Every user-visible string goes through `i18n/` (English source, Polish translation).
- Layout uses container queries; cards must work from 300 px to full width, with touch and keyboard.

## Tooling
- Python deps: `uv` (`uv sync --locked`). Test harness: official `pytest-homeassistant`, pinned to
  the same core release as `homeassistant` (see ADR 0001).
- Frontend deps: `npm ci` in `frontend/`. Versions are pinned exactly; Renovate waits 14 days.
- Local Home Assistant: `make dev` (http://localhost:18123, user `dev`, password `dev`).
- Frontend tests: `npm test` (unit and browser components in Chromium), `make visual`
  (pixel baselines in the Playwright Docker image; `make visual-update` after an intended change,
  then look at the images), `make e2e` (Playwright against `make dev`). See ADR 0004.
- Cards show instants computed by the integration where it provides them; browser-side time maths
  is for drawing the plan being edited (ADR 0002).

## Process
- Never push, tag or publish without the maintainer's explicit request.
- Update `CHANGELOG.md` with every user-visible change.

## Working with the maintainer
- Write to the maintainer in Polish; code, identifiers, commits and docs in English.
- The first real installation is the maintainer's in-laws' Home Assistant (Zigbee TRVs, reached
  through Nabu Casa). Treat anything that could change their heating as high risk.
