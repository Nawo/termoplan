"""The plan as a function of time: value now, next change, segments (``spec/schedule.md``)."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import takewhile
from typing import Final
from zoneinfo import ZoneInfo

from .schedule import Week
from .zoned import local_to_utc, require_aware, wall_time

# Any real change of a weekly plan happens within seven days. Scanning ten local days from the
# current one covers that, and the last day is only read to close the group before it.
_SCAN_DAYS: Final = 10


@dataclass(frozen=True, slots=True)
class Transition:
    """At instant ``at`` (UTC) the planned value becomes ``tenths``."""

    at: datetime
    tenths: int


@dataclass(frozen=True, slots=True)
class Segment:
    """The planned value is ``tenths`` on the half-open interval ``[start, end)``."""

    start: datetime
    end: datetime
    tenths: int


def planned_value(week: Week, at: datetime, tz: ZoneInfo) -> int:
    """Return the setpoint the plan prescribes at instant ``at``."""
    require_aware(at)
    transitions = _transitions(week, tz, wall_time(at, tz).date(), days=2)
    # The first transition is midnight of the local day of ``at``; its instant is never after
    # ``at``, because ``at`` itself shows a wall time on that day.
    value = next(transitions).tenths
    for transition in takewhile(lambda t: t.at <= at, transitions):
        value = transition.tenths
    return value


def next_transition(week: Week, at: datetime, tz: ZoneInfo) -> Transition | None:
    """Return the first real change of the planned value strictly after ``at``, if any."""
    current = planned_value(week, at, tz)
    pending: Transition | None = None
    for transition in _transitions(week, tz, wall_time(at, tz).date(), days=_SCAN_DAYS):
        # Transitions sharing an instant (points inside a spring gap) form one group whose value
        # is the last one; a group is complete once a later instant appears.
        if (
            pending is not None
            and transition.at != pending.at
            and pending.at > at
            and pending.tenths != current
        ):
            return pending
        pending = transition
    return None


def plan_segments(week: Week, start: datetime, end: datetime, tz: ZoneInfo) -> list[Segment]:
    """Cover ``[start, end)`` with segments of constant planned value."""
    require_aware(start)
    require_aware(end)
    segments: list[Segment] = []
    if end <= start:
        return segments
    cursor = start
    value = planned_value(week, cursor, tz)
    while (change := next_transition(week, cursor, tz)) is not None and change.at < end:
        segments.append(Segment(cursor, change.at, value))
        cursor, value = change.at, change.tenths
    segments.append(Segment(cursor, end, value))
    return segments


def _transitions(week: Week, tz: ZoneInfo, first_day: date, *, days: int) -> Iterator[Transition]:
    """Yield the transitions of consecutive local days in instant order."""
    for offset in range(days):
        day = first_day + timedelta(days=offset)
        for point in week.day(day.weekday()):
            yield Transition(local_to_utc(day, point.minute, tz), point.tenths)
