"""Misuse of the model API fails loudly instead of computing something plausible."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import pytest

from custom_components.termoplan.model.schedule import (
    Point,
    ScheduleError,
    ScheduleErrorCode,
    Week,
)
from custom_components.termoplan.model.timeline import (
    next_transition,
    plan_segments,
    planned_value,
)
from custom_components.termoplan.model.zoned import local_to_utc, wall_time

TZ = ZoneInfo("Europe/Warsaw")
WEEK = Week(((Point(0, 200),),) * 7)
NAIVE = datetime(2027, 1, 4, 12)  # noqa: DTZ001
AWARE = datetime(2027, 1, 4, 12, tzinfo=UTC)


@pytest.mark.parametrize(
    "call",
    [
        pytest.param(lambda: wall_time(NAIVE, TZ), id="wall_time"),
        pytest.param(lambda: planned_value(WEEK, NAIVE, TZ), id="planned_value"),
        pytest.param(lambda: next_transition(WEEK, NAIVE, TZ), id="next_transition"),
        pytest.param(lambda: plan_segments(WEEK, NAIVE, AWARE, TZ), id="segments-naive-start"),
        pytest.param(lambda: plan_segments(WEEK, AWARE, NAIVE, TZ), id="segments-naive-end"),
    ],
)
def test_naive_datetimes_are_rejected(call: Callable[[], object]) -> None:
    with pytest.raises(ValueError, match="timezone-aware"):
        call()


@pytest.mark.parametrize("minute", [pytest.param(-1, id="negative"), pytest.param(1440, id="1440")])
def test_local_to_utc_rejects_minute_outside_day(minute: int) -> None:
    with pytest.raises(ValueError, match="minute"):
        local_to_utc(date(2027, 1, 4), minute, TZ)


def test_schedule_error_message_names_code_and_path() -> None:
    assert str(ScheduleError(ScheduleErrorCode.EMPTY_DAY, "/tue")) == "empty_day at /tue"
    assert str(ScheduleError(ScheduleErrorCode.NOT_OBJECT, "")) == "not_object at /"
