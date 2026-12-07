"""Property tests: invariants that must hold for every week, zone and instant."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from functools import cache
from itertools import pairwise
from zoneinfo import ZoneInfo, available_timezones

from hypothesis import assume, given, settings, strategies as st

from custom_components.termoplan.model.schedule import (
    MAX_POINTS_PER_DAY,
    MAX_TENTHS,
    MIN_TENTHS,
    MINUTES_PER_DAY,
    Day,
    Point,
    Week,
    dump_week,
    parse_week,
    value_at,
)
from custom_components.termoplan.model.timeline import (
    next_transition,
    plan_segments,
    planned_value,
)
from custom_components.termoplan.model.zoned import local_to_utc, wall_time

SECOND = timedelta(seconds=1)
MICROSECOND = timedelta(microseconds=1)
ZONES = sorted(available_timezones() - {"Factory", "localtime"})
# Hypothesis takes naive bounds and attaches the zone itself.
_NAIVE_MIN = datetime(2026, 1, 1)  # noqa: DTZ001
_NAIVE_MAX = datetime(2030, 12, 31)  # noqa: DTZ001


@st.composite
def days(draw: st.DrawFn, tenths: st.SearchStrategy[int]) -> Day:
    """A valid day; minutes cluster around 00:00-04:00, where DST transitions happen."""
    minute = st.one_of(st.integers(1, MINUTES_PER_DAY - 1), st.integers(1, 240))
    minutes = draw(st.lists(minute, max_size=MAX_POINTS_PER_DAY - 1, unique=True))
    return tuple(Point(m, draw(tenths)) for m in [0, *sorted(minutes)])


def weeks(tenths: st.SearchStrategy[int]) -> st.SearchStrategy[Week]:
    """Valid weeks with values drawn from ``tenths``."""
    day = days(tenths)
    return st.tuples(day, day, day, day, day, day, day).map(Week)


ANY_WEEK = weeks(st.integers(MIN_TENTHS, MAX_TENTHS))
# Few distinct values make equal neighbours and swallowed changes likely.
FEW_VALUES_WEEK = weeks(st.sampled_from([180, 200, 210]))


@cache
def _offset_changes(zone: str) -> tuple[datetime, ...]:
    """Instants in 2026-2030 at most six hours after each change of the zone's UTC offset."""
    tz = ZoneInfo(zone)
    changes: list[datetime] = []
    at = datetime(2026, 1, 1, tzinfo=UTC)
    previous = at.astimezone(tz).utcoffset()
    while at.year < 2031:
        at += timedelta(hours=6)
        offset = at.astimezone(tz).utcoffset()
        if offset != previous:
            changes.append(at)
            previous = offset
    return tuple(changes)


@st.composite
def zoned_instants(draw: st.DrawFn) -> tuple[ZoneInfo, datetime]:
    """A zone and an instant, half of the time within six hours of an offset change."""
    zone = draw(st.sampled_from(ZONES))
    changes = _offset_changes(zone)
    near_change = draw(st.booleans()) and bool(changes)
    if near_change:
        base = draw(st.sampled_from(changes))
        at = base + timedelta(microseconds=draw(st.integers(-6 * 3600 * 10**6, 6 * 3600 * 10**6)))
    else:
        at = draw(st.datetimes(_NAIVE_MIN, _NAIVE_MAX, timezones=st.just(UTC)))
    return ZoneInfo(zone), at


@given(ANY_WEEK)
def test_dump_then_parse_is_identity(week: Week) -> None:
    assert parse_week(dump_week(week)) == week


@given(ANY_WEEK, st.integers(0, 6), st.integers(0, MINUTES_PER_DAY - 1))
def test_value_at_is_the_last_point_not_after_minute(week: Week, weekday: int, minute: int) -> None:
    day = week.day(weekday)
    expected = [p.tenths for p in day if p.minute <= minute][-1]

    assert value_at(day, minute) == expected


@given(st.sampled_from(ZONES), st.dates(date(2026, 1, 2), date(2030, 12, 30)), st.integers(0, 1438))
def test_local_to_utc_is_earliest_instant_reaching_wall_time(
    zone: str, day: date, minute: int
) -> None:
    tz = ZoneInfo(zone)
    wall = datetime.combine(day, time()) + timedelta(minutes=minute)
    instant = local_to_utc(day, minute, tz)

    assert wall_time(instant, tz) >= wall
    assert wall_time(instant - SECOND, tz) < wall
    assert local_to_utc(day, minute + 1, tz) >= instant


@settings(deadline=None)
@given(FEW_VALUES_WEEK, zoned_instants(), st.floats(0, 1, exclude_max=True))
def test_next_transition_is_the_first_real_change(
    week: Week, zoned: tuple[ZoneInfo, datetime], fraction: float
) -> None:
    tz, at = zoned
    current = planned_value(week, at, tz)
    change = next_transition(week, at, tz)
    assume(change is not None)
    assert change is not None
    # timedelta * float rounds to whole microseconds and could land on the change itself.
    probe = min(at + (change.at - at) * fraction, change.at - MICROSECOND)

    assert change.at > at
    assert change.tenths != current
    assert planned_value(week, change.at, tz) == change.tenths
    assert planned_value(week, change.at - MICROSECOND, tz) == current
    assert planned_value(week, probe, tz) == current


@settings(deadline=None)
@given(FEW_VALUES_WEEK, zoned_instants())
def test_no_next_transition_only_for_constant_weeks(
    week: Week, zoned: tuple[ZoneInfo, datetime]
) -> None:
    tz, at = zoned
    constant = len({p.tenths for day in week.days for p in day}) == 1

    assert (next_transition(week, at, tz) is None) == constant


@settings(deadline=None)
@given(FEW_VALUES_WEEK, zoned_instants(), st.integers(0, 3 * 24 * 3600))
def test_plan_segments_tile_the_range(
    week: Week, zoned: tuple[ZoneInfo, datetime], length_s: int
) -> None:
    tz, start = zoned
    end = start + timedelta(seconds=length_s)
    segments = plan_segments(week, start, end, tz)
    bounds = [start, *(s.end for s in segments)]

    assert [s.start for s in segments] == bounds[:-1]
    assert bounds[-1] == end or not segments
    assert all(s.start < s.end for s in segments)
    assert all(a.tenths != b.tenths for a, b in pairwise(segments))
    assert all(planned_value(week, s.start, tz) == s.tenths for s in segments)


@settings(deadline=None)
@given(ANY_WEEK, zoned_instants())
def test_planned_value_follows_wall_clock_outside_folds(
    week: Week, zoned: tuple[ZoneInfo, datetime]
) -> None:
    tz, at = zoned
    wall = wall_time(at, tz)
    minute = wall.hour * 60 + wall.minute
    minute_start = local_to_utc(wall.date(), minute, tz)
    # During the repeated hour of a fold the plan deliberately does not follow the wall clock.
    assume(timedelta(0) <= at - minute_start < timedelta(minutes=1))

    assert planned_value(week, at, tz) == value_at(week.day(wall.weekday()), minute)
