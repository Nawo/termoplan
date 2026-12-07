"""Week schedules: parsing, serialisation and the value within a day (``spec/schedule.md``)."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Final

DAY_KEYS: Final = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MINUTES_PER_DAY: Final = 1440
MAX_POINTS_PER_DAY: Final = 48
MIN_TENTHS: Final = 40
MAX_TENTHS: Final = 350
_POINT_KEYS: Final = frozenset({"minute", "tenths"})


class ScheduleErrorCode(StrEnum):
    """Why a week document was rejected. The values are part of the WebSocket API."""

    NOT_OBJECT = "not_object"
    MISSING_DAY = "missing_day"
    UNKNOWN_KEY = "unknown_key"
    DAY_NOT_LIST = "day_not_list"
    EMPTY_DAY = "empty_day"
    TOO_MANY_POINTS = "too_many_points"
    POINT_NOT_OBJECT = "point_not_object"
    BAD_POINT_KEYS = "bad_point_keys"
    MINUTE_NOT_INTEGER = "minute_not_integer"
    MINUTE_OUT_OF_RANGE = "minute_out_of_range"
    TENTHS_NOT_INTEGER = "tenths_not_integer"
    TENTHS_OUT_OF_RANGE = "tenths_out_of_range"
    FIRST_NOT_MIDNIGHT = "first_not_midnight"
    NOT_INCREASING = "not_increasing"


class ScheduleError(ValueError):
    """A week document is invalid; ``path`` is a JSON Pointer to the offending value."""

    def __init__(self, code: ScheduleErrorCode, path: str) -> None:
        """Store the error code and the location."""
        super().__init__(f"{code.value} at {path or '/'}")
        self.code = code
        self.path = path


@dataclass(frozen=True, slots=True)
class Point:
    """From ``minute`` after local midnight the setpoint is ``tenths``."""

    minute: int
    tenths: int


type WeekJson = dict[str, list[dict[str, int]]]
"""The JSON form of a week (``spec/schedule.schema.json``)."""

type Day = tuple[Point, ...]
"""Points of one day: at least one, the first at minute 0, minutes strictly increasing."""


@dataclass(frozen=True, slots=True)
class Week:
    """A validated week. ``days[0]`` is Monday, matching ``date.weekday()``."""

    days: tuple[Day, Day, Day, Day, Day, Day, Day]

    def day(self, weekday: int) -> Day:
        """Return the points of a weekday (0 = Monday)."""
        return self.days[weekday]


def parse_week(data: object) -> Week:
    """Validate a decoded JSON week and return it in normalised form.

    Raises:
        ScheduleError: The document breaks one of the rules in ``spec/schedule.md``.
    """
    if not isinstance(data, dict):
        raise ScheduleError(ScheduleErrorCode.NOT_OBJECT, "")
    for key in DAY_KEYS:
        if key not in data:
            raise ScheduleError(ScheduleErrorCode.MISSING_DAY, _pointer(key))
    for key in data:
        if key not in DAY_KEYS:
            raise ScheduleError(ScheduleErrorCode.UNKNOWN_KEY, _pointer(str(key)))
    mon, tue, wed, thu, fri, sat, sun = (_parse_day(data[key], key) for key in DAY_KEYS)
    return Week((mon, tue, wed, thu, fri, sat, sun))


def dump_week(week: Week) -> WeekJson:
    """Serialise a week to its JSON form; ``parse_week`` reverses it exactly."""
    return {
        key: [{"minute": p.minute, "tenths": p.tenths} for p in day]
        for key, day in zip(DAY_KEYS, week.days, strict=True)
    }


def value_at(day: Day, minute: int) -> int:
    """Return the setpoint in force at ``minute`` of the day.

    Raises:
        ValueError: ``minute`` is outside 0-1439.
    """
    if not 0 <= minute < MINUTES_PER_DAY:
        raise ValueError(f"minute must be in 0..{MINUTES_PER_DAY - 1}, got {minute}")
    value = day[0].tenths
    for point in day[1:]:
        if point.minute > minute:
            break
        value = point.tenths
    return value


def _parse_day(raw: object, key: str) -> Day:
    path = _pointer(key)
    if not isinstance(raw, list):
        raise ScheduleError(ScheduleErrorCode.DAY_NOT_LIST, path)
    if not raw:
        raise ScheduleError(ScheduleErrorCode.EMPTY_DAY, path)
    if len(raw) > MAX_POINTS_PER_DAY:
        raise ScheduleError(ScheduleErrorCode.TOO_MANY_POINTS, path)
    points: list[Point] = []
    for index, item in enumerate(raw):
        point = _parse_point(item, f"{path}/{index}")
        if not points and point.minute != 0:
            raise ScheduleError(ScheduleErrorCode.FIRST_NOT_MIDNIGHT, f"{path}/{index}/minute")
        if points and point.minute <= points[-1].minute:
            raise ScheduleError(ScheduleErrorCode.NOT_INCREASING, f"{path}/{index}/minute")
        points.append(point)
    return tuple(points)


def _parse_point(item: object, path: str) -> Point:
    if not isinstance(item, dict):
        raise ScheduleError(ScheduleErrorCode.POINT_NOT_OBJECT, path)
    if item.keys() != _POINT_KEYS:
        raise ScheduleError(ScheduleErrorCode.BAD_POINT_KEYS, path)
    minute = _as_integer(item["minute"])
    if minute is None:
        raise ScheduleError(ScheduleErrorCode.MINUTE_NOT_INTEGER, f"{path}/minute")
    if not 0 <= minute < MINUTES_PER_DAY:
        raise ScheduleError(ScheduleErrorCode.MINUTE_OUT_OF_RANGE, f"{path}/minute")
    tenths = _as_integer(item["tenths"])
    if tenths is None:
        raise ScheduleError(ScheduleErrorCode.TENTHS_NOT_INTEGER, f"{path}/tenths")
    if not MIN_TENTHS <= tenths <= MAX_TENTHS:
        raise ScheduleError(ScheduleErrorCode.TENTHS_OUT_OF_RANGE, f"{path}/tenths")
    return Point(minute, tenths)


def _as_integer(value: object) -> int | None:
    """Accept what JavaScript would see as an integer after ``JSON.parse``."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return None


def _pointer(*parts: str) -> str:
    return "".join("/" + part.replace("~", "~0").replace("/", "~1") for part in parts)
