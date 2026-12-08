"""Shaping history: downsampling, steps, intervals and the plan across revisions."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import pairwise
from zoneinfo import ZoneInfo

from hypothesis import given, strategies as st
import pytest

from custom_components.termoplan.model.history import (
    intervals,
    lttb,
    lttb_with_gaps,
    plan_history,
    steps,
    union,
)
from custom_components.termoplan.model.schedule import Point, Week

TZ = ZoneInfo("Europe/Warsaw")
H = 3_600_000


def _week(*points: tuple[int, int]) -> Week:
    day = tuple(Point(m, t) for m, t in points)
    return Week((day,) * 7)


def _at(hours: float) -> datetime:
    """Monday 2027-01-04 00:00 Warsaw (23:00 UTC the day before) plus some hours."""
    return datetime(2027, 1, 3, 23, tzinfo=UTC) + timedelta(hours=hours)


def _ms(hours: float) -> int:
    return round(_at(hours).timestamp() * 1000)


def test_lttb_keeps_short_series() -> None:
    points = [(0, 10), (1, 20)]
    assert lttb(points, 5) == points


def test_lttb_rejects_tiny_thresholds() -> None:
    with pytest.raises(ValueError, match="at least 3"):
        lttb([(0, 1)] * 10, 2)


def test_lttb_keeps_a_spike() -> None:
    points = [(t, 200) for t in range(100)]
    points[57] = (57, 260)
    assert (57, 260) in lttb(points, 10)


samples = st.lists(st.integers(-500, 500), min_size=1, max_size=300).map(
    lambda values: [(i * 1000, v) for i, v in enumerate(values)]
)


@given(samples, st.integers(3, 100))
def test_lttb_is_an_ordered_subset_with_the_ends(
    points: list[tuple[int, int]], threshold: int
) -> None:
    result = lttb(points, threshold)

    assert len(result) == min(len(points), threshold)
    assert result[0] == points[0]
    assert result[-1] == points[-1]
    assert all(p in points for p in result)
    assert all(a[0] < b[0] for a, b in pairwise(result))


def test_lttb_with_gaps_keeps_every_gap_once() -> None:
    readings = [(0, None), (1, 200), (2, 201), (3, None), (4, None), (5, 210), (6, None)]

    assert lttb_with_gaps(readings, 10) == [(1, 200), (2, 201), (3, None), (5, 210), (6, None)]
    with pytest.raises(ValueError, match="at least 3"):
        lttb_with_gaps(readings, 2)


@given(
    st.lists(st.one_of(st.none(), st.integers(100, 300)), max_size=400).map(
        lambda values: [(i, v) for i, v in enumerate(values)]
    ),
    st.integers(3, 60),
)
def test_lttb_with_gaps_is_an_ordered_subset(
    readings: list[tuple[int, int | None]], threshold: int
) -> None:
    result = lttb_with_gaps(readings, threshold)
    values = [r for r in readings if r[1] is not None]

    assert all(r in readings for r in result)
    assert all(a[0] < b[0] for a, b in pairwise(result))
    assert all(a[1] is not None or b[1] is not None for a, b in pairwise(result))
    runs = sum(1 for a, b in pairwise([(0, None), *readings]) if a[1] is None and b[1] is not None)
    assert len([r for r in result if r[1] is not None]) <= max(len(values), 0)
    assert len(result) <= threshold + 4 * runs + 1


def test_steps_keep_the_last_change_of_an_instant() -> None:
    assert steps([(0, 200), (0, None), (5, 180), (5, 200), (9, 200)]) == [(0, None), (5, 200)]
    assert steps([(0, 200), (3, 210), (3, 200)]) == [(0, 200)]


def test_steps_drop_repeats() -> None:
    assert steps([(0, 200), (5, 200), (9, None), (12, None), (20, 210)]) == [
        (0, 200),
        (9, None),
        (20, 210),
    ]


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        pytest.param([(-5, True), (30, False), (60, True)], [(0, 30), (60, 100)], id="starts-on"),
        pytest.param([(10, True), (10, False), (20, True), (25, True)], [(20, 100)], id="blips"),
        pytest.param([(10, False), (20, False)], [], id="never-on"),
        pytest.param([(150, True)], [], id="after-end"),
        pytest.param([(40, True), (200, False)], [(40, 100)], id="ends-after"),
    ],
)
def test_intervals(changes: list[tuple[int, bool]], expected: list[tuple[int, int]]) -> None:
    assert intervals(changes, 0, 100) == expected


def test_union_merges_overlaps_and_touching() -> None:
    assert union([[(0, 10), (30, 40)], [(5, 20), (40, 45)], []]) == [(0, 20), (30, 45)]


def test_plan_history_follows_revisions_and_marks_the_time_before_any_plan() -> None:
    first = _week((0, 180), (360, 210))
    second = _week((0, 190))

    result = plan_history([(_at(3), first), (_at(10), second)], _at(0), _at(24), TZ)

    assert result == [
        (_ms(0), _ms(3), None),
        (_ms(3), _ms(6), 180),
        (_ms(6), _ms(10), 210),
        (_ms(10), _ms(24), 190),
    ]


def test_plan_history_merges_equal_neighbours_across_revisions() -> None:
    same = _week((0, 200))

    result = plan_history([(_at(-48), same), (_at(5), same)], _at(0), _at(12), TZ)

    assert result == [(_ms(0), _ms(12), 200)]


def test_plan_history_of_an_empty_range_or_without_revisions() -> None:
    assert plan_history([(_at(0), _week((0, 200)))], _at(5), _at(5), TZ) == []
    assert plan_history([], _at(0), _at(2), TZ) == [(_ms(0), _ms(2), None)]
