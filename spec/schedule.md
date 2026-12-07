# Schedule semantics

This document is normative. The Python model (`custom_components/termoplan/model/`) and the
TypeScript core (`frontend/src/core/`) implement it, and both must pass every file in
`spec/vectors/`. Change this document and the vectors first, then both implementations.

## Temperatures

All comparisons use **integer tenths of a degree Celsius** ("tenths"). A float from a device or a
sensor becomes tenths with

```text
to_tenths(x) = floor(x * 10 + 0.5)
```

evaluated in IEEE 754 double precision. Python and JavaScript evaluate this expression
identically. For every value with at most two decimals between 0 and 35.99 the result equals
decimal rounding half up (`21.45 → 215`, `21.04 → 210`); this was checked exhaustively when the
rule was chosen. Non-finite input is an error. `from_tenths(n) = n / 10`.

## Week document

A schedule is one week. Its JSON form (`spec/schedule.schema.json`) is an object with exactly the
keys `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`. Each day is a list of 1 to 48 points:

```json
{ "minute": 360, "tenths": 215 }
```

- `minute`: integer, 0–1439, minutes after local midnight. The first point of every day has
  `minute` 0 and minutes are strictly increasing within a day.
- `tenths`: integer, 40–350 (4.0–35.0 °C). Device limits (`min_temp`, `max_temp`, step) are
  applied when commanding a device, not here.
- Numbers with a zero fractional part (`360.0`) count as integers, because JavaScript cannot tell
  them apart after `JSON.parse`. Booleans, strings, `NaN` and infinities are not numbers.
- Consecutive points may carry the same value; the editor may produce them and they are kept.

The parser reports the first problem it finds as `{code, path}`, where `path` is a JSON Pointer
(RFC 6901) into the input (`""`, `/mon`, `/mon/2/minute`). When the input has several problems,
which one is reported is not specified. Codes:

| code | meaning |
|---|---|
| `not_object` | the week is not a JSON object |
| `missing_day` | one of the seven day keys is absent (path: `/<day>`) |
| `unknown_key` | a key other than the seven day keys |
| `day_not_list` | a day is not an array |
| `empty_day` | a day has no points |
| `too_many_points` | a day has more than 48 points |
| `point_not_object` | a point is not an object |
| `bad_point_keys` | a point's keys are not exactly `minute` and `tenths` |
| `minute_not_integer` | `minute` is not an integral number |
| `minute_out_of_range` | `minute` outside 0–1439 |
| `tenths_not_integer` | `tenths` is not an integral number |
| `tenths_out_of_range` | `tenths` outside 40–350 |
| `first_not_midnight` | the first point of a day is not at minute 0 |
| `not_increasing` | a point's minute is not greater than the previous one (path: that point) |

JSON Schema cannot express strict ordering, so `not_increasing` is the one rule the schema file
does not enforce.

## Value within a day

`value_at(day, minute)` is the `tenths` of the last point whose `minute` is less than or equal to
`minute`. Because every day starts at minute 0 this is always defined, and the plan never depends on
the previous day except through the instant mapping below.

## Wall clock and instants

Schedules are written in local wall-clock time of the Home Assistant server time zone. Instants
(UTC) are what the integration acts on. The mapping is defined once and everything else follows
from it:

```text
instant(w) = the earliest instant s such that wall(s) >= w
```

where `wall(s)` is the local date and time at instant `s` and `w` is a local date plus minute.

Consequences:
- An ordinary wall time maps to its only instant.
- A wall time that occurs twice (autumn fold) maps to its **first** occurrence.
- A wall time that does not exist (spring gap) maps to the **end of the gap**, which is the instant
  of the transition. Europe/Warsaw on 2027-03-28: 02:30 maps to 01:00 UTC (03:00 CEST).
- `instant` never decreases as `w` increases.

## Planned value at an instant

Every point of every local day becomes a transition `(instant(day, minute), tenths)`. Transitions
are ordered by instant and, for equal instants, by wall time. The planned value at instant `t` is
the value of the last transition whose instant is `<= t`.

Equivalently: the plan follows the furthest wall-clock time reached so far. Consequences:
- Points that fall into a spring gap all fire at the end of the gap; when several do, the latest
  one wins (02:30 → 20.0 and 03:00 → 22.0 on a gap day give 22.0 at 03:00 CEST).
- During the repeated hour of an autumn fold the plan does **not** go back: with points 00:00 →
  18.0 and 02:30 → 21.0, the value becomes 21.0 at the first 02:30 and stays 21.0 through the
  second 02:00–02:59.

## Next transition

`next_transition(week, t)` is the earliest instant `u > t` at which the planned value differs from
the planned value at `t`, together with the new value. A point that repeats the current value is
not a transition (00:00 → 18.0 after a day that ended at 18.0 changes nothing), and transitions
that collapse onto one instant count once, with the winning value. When every point of the week
has the same value there is no next transition (`null`).

## Plan segments

`plan_segments(week, start, end)` covers `[start, end)` with consecutive half-open segments
`{start, end, tenths}`, merging neighbours with equal values. It is empty when `end <= start`.

## Vectors

- `temps.json`: `to_tenths` and `from_tenths`.
- `schedule.json`: parsing (valid and invalid weeks) and `value_at`.
- `timeline.json`: `local_to_utc`, `planned_value`, `next_transition`, `plan_segments`, including
  the DST transitions of 2027 in Europe/Warsaw, America/New_York, Australia/Lord_Howe (30-minute
  shift) and Asia/Beirut (spring gap at midnight, repeated hour just before midnight). The
  expectations are derived by hand from the rules above, not by running either implementation.
- `differential.json`: generated by `scripts/gen_differential.py` from the Python model with a
  fixed seed; it checks that TypeScript agrees with Python on hundreds of cases around DST
  transitions. CI fails when the file is stale.

Instants in vectors are ISO 8601 strings in UTC. Python and the browser may ship different tz
database releases, so vectors use only zones whose 2027–2029 rules are identical in tzdata 2024a,
2025b and 2026f (America/Havana, for example, changed in 2026 and is excluded). Python tests read
the `tzdata` package pinned in `uv.lock`, never the host's database.
