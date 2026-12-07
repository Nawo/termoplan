# ADR 0004: Card architecture, serving and tests

Date: 2026-12-07. Status: accepted.

## Context
The cards must update without restarting Home Assistant, survive several browsers editing the
same plan, work from a 300 px phone column to a wide laptop in light and dark themes, and must not
behave differently from the integration.

## Decisions
1. **Serving.** The bundle is built with a content hash and served from `/termoplan/frontend/`
   with a one-month cache. `/termoplan/loader.js`, registered with `add_extra_js_url`, is a view
   that reads the Vite manifest and returns `import "<hashed bundle>"` with `Cache-Control:
   no-cache`. A static file without that header could be cached heuristically and point at a
   deleted bundle after an update. A new card version needs a browser reload only; when the
   integration's `api_version` differs from the cards', the card asks for a restart and stops
   editing.
2. **One subscription per connection.** `TermoplanStore` (one per `hass.connection`) holds the
   integration's state for every card on the page and lingers 15 s after the last card leaves, so
   switching dashboards does not resubscribe. Server messages are validated (valibot); a malformed
   one becomes an error state, never half a plan.
3. **Edit sessions.** Each room's `EditSession` keeps the working copy, saves 0.8 s after the last
   edit (or when the drag ends) with the revision it edited, never runs two saves at once, treats
   the announcement of its own save as an acknowledgement and, when someone else saved first,
   merges day by day (`core/merge`). Days changed differently on both sides are a conflict the user
   resolves ("load the other version" / "keep mine"). While dragging, the chart shows a local copy
   and the value axis stays frozen, so the scale never jumps under the finger.
4. **Pure editing rules.** Snapping, neighbour distance, the fixed midnight point, 48 points per day
   and copying live in `core/editing`; the chart only reports intentions. The value axis shows at
   least 10–26 °C, widened in two-degree steps to the plan and capped by the devices' `min_temp` and
   `max_temp`.
5. **Times shown come from the server where it has them** (the room's next change), as decided in
   ADR 0002; "now" and the plan being edited are computed in the server's time zone with `Intl`.
6. **Visual card editor through `getConfigElement`.** `getConfigForm` is called without `hass`, so a
   form could not list the integration's rooms; the editor element loads them and renders
   `ha-form`. YAML configuration works the same way.
7. **Temperature fields are text inputs with a decimal keyboard,** parsed by `core/format`.
   `<input type="number">` rejects "21,5" (the value becomes empty), which is how Polish users and
   iOS decimal keyboards type it. Time fields stay native `<input type="time">` for the platform
   picker, with their natural width ("06:00 AM" is wider than "06:00").
8. **Resize handling in the next animation frame.** Setting the chart width inside the
   `ResizeObserver` callback re-triggered it ("ResizeObserver loop" errors), which Home Assistant's
   frontend reports to the system log.
9. **Test layers.**
   - Unit (Node): `core/`, `data/`, `i18n/` at 100 % branch coverage, property tests for editing
     and merging, Polish and English texts checked for identical keys and placeholders.
   - Browser (Vitest + Chromium): the whole card with a fake connection: drag, keyboard, list,
     copy, save states, conflicts, read-only, errors, and a geometric check that no label,
     control or room button overlaps another or overflows the card at nine widths from 300 to
     1400 px (verified to fail when label placement is broken).
   - Visual (Vitest `toMatchScreenshot`, Playwright Docker image): 390/820/1366 px × light/dark.
   - End to end (Playwright against Home Assistant 2026.12 in Docker): a real mouse drag saved by
     the integration, and two browsers editing the same day getting a conflict.

## Consequences
- `npm test` runs unit and browser tests; `make visual` and `make visual-update` run the visual
  project in Docker; `make e2e` needs `make dev`. CI runs all four.
- The bundle is about 28 KB gzipped (Lit and valibot included), under the 60 KB budget.
