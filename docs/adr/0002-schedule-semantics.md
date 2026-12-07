# ADR 0002: Schedule semantics and two implementations

Date: 2026-12-07. Status: accepted.

## Context
The integration (Python) decides when to change a setpoint. The cards (TypeScript) draw the plan,
the "now" marker and the planned line next to measured history. If the two disagree, a user sees
one thing and the house does another, most likely around DST transitions, which are hard to test
by hand. Floating-point temperatures add a second source of disagreement.

## Decisions
1. **One normative spec, `spec/schedule.md`, and shared vectors in `spec/vectors/`.** Both
   implementations must pass every vector. Timeline vectors are derived by hand from the tz rules,
   not produced by either implementation.
2. **Differential vectors.** `scripts/gen_differential.py` writes 720 cases around the DST
   transitions of 2027–2029 in ten zones from the Python model (fixed seed). TypeScript must match
   them exactly; a Python test fails when the file is stale (`make vectors` regenerates it). Only
   zones with long-stable rules are used, since Python and browsers may ship different tz database
   releases.
3. **Integer tenths everywhere** (`floor(x*10+0.5)`), stored and sent as integers. Equal in both
   languages by construction; equal to decimal half-up rounding for every two-decimal value in the
   heating range (checked exhaustively).
4. **Week format:** seven required days, 1–48 points per day, the first at minute 0, minutes
   strictly increasing, values 4.0–35.0 °C. Device limits apply when commanding, not in the plan.
   Errors carry a stable code and a JSON Pointer, so the WebSocket API and the UI can name the
   exact problem.
5. **Wall time to instant:** `instant(w)` is the earliest instant whose wall time reaches `w`.
   Gap points fire at the end of the gap (several collapse into one, the latest wins); fold points
   fire at the first occurrence; the plan never goes back during the repeated hour. One definition
   gives all three rules and keeps `instant` monotonic, which makes "next transition" well defined.
6. **A transition is a real change of value.** Points that repeat the current value are not
   transitions. This matters for manual overrides, which last until the next real change.
7. **Browser time zones via `Intl.DateTimeFormat`, not `Temporal`.** Home Assistant runs in
   companion-app WebViews on older iOS and Android versions where `Temporal` cannot be assumed, and
   a polyfill would dominate the bundle. Wall-to-instant uses the offsets a day before, at and after
   the wall time, plus a binary search for gap ends — the same result Python obtains from
   `zoneinfo` folds, as the differential vectors confirm.
8. **Instants:** aware `datetime` in Python (naive ones are rejected, because Python would read them
   as the host's local time); epoch milliseconds in TypeScript (non-finite values are rejected).

## Consequences
- `model/` and `src/core/` are held to 100 % branch coverage in CI, plus property tests (hypothesis,
  fast-check) over all IANA zones; `make test-thorough` runs 5000 examples per property.
- The pure modules planned for later stages (`control`, `history`, editor merge, chart geometry)
  are written together with the stage that first uses them, so their API is shaped by a real
  caller: merge and geometry in M3, history in M4, control in M5.
