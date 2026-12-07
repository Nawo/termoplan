"""The Python model against the shared vectors in ``spec/vectors``."""

from __future__ import annotations

from datetime import date
from functools import cache
import json
from typing import Any
from zoneinfo import ZoneInfo

import jsonschema
import pytest

from custom_components.termoplan.model.schedule import (
    ScheduleError,
    Week,
    dump_week,
    parse_week,
    value_at,
)
from custom_components.termoplan.model.temps import from_tenths, to_tenths
from custom_components.termoplan.model.timeline import (
    next_transition,
    plan_segments,
    planned_value,
)
from custom_components.termoplan.model.zoned import local_to_utc

from .vectors import VECTORS, cases, instant, load

TEMPS = load("temps.json")
SCHEDULE = load("schedule.json")
TIMELINE = load("timeline.json")
SCHEMA = json.loads((VECTORS.parent / "schedule.schema.json").read_text(encoding="utf-8"))


@cache
def _week(name: str) -> Week:
    return parse_week(TIMELINE["weeks"][name])


@pytest.mark.parametrize("case", cases(TEMPS["to_tenths"]))
def test_to_tenths(case: dict[str, Any]) -> None:
    assert to_tenths(case["input"]) == case["expect"]


@pytest.mark.parametrize("case", cases(TEMPS["to_tenths_errors"]))
def test_to_tenths_rejects_non_finite(case: dict[str, Any]) -> None:
    with pytest.raises(ValueError, match="finite"):
        to_tenths(float(case["input"]))


@pytest.mark.parametrize("case", cases(TEMPS["from_tenths"]))
def test_from_tenths(case: dict[str, Any]) -> None:
    assert from_tenths(case["input"]) == case["expect"]


@pytest.mark.parametrize("case", cases(SCHEDULE["valid"]))
def test_parse_valid_week_round_trips(case: dict[str, Any]) -> None:
    dumped = dump_week(parse_week(case["input"]))

    assert dumped == case["input"]
    assert all(
        type(point["minute"]) is int and type(point["tenths"]) is int
        for day in dumped.values()
        for point in day
    )


@pytest.mark.parametrize("case", cases(SCHEDULE["valid"]))
def test_schema_accepts_valid_week(case: dict[str, Any]) -> None:
    jsonschema.validate(case["input"], SCHEMA)


@pytest.mark.parametrize("case", cases(SCHEDULE["invalid"]))
def test_parse_rejects_invalid_week(case: dict[str, Any]) -> None:
    with pytest.raises(ScheduleError) as err:
        parse_week(case["input"])

    assert (err.value.code, err.value.path) == (case["expect"]["code"], case["expect"]["path"])


@pytest.mark.parametrize(
    "case",
    cases([c for c in SCHEDULE["invalid"] if c["expect"]["code"] != "not_increasing"]),
)
def test_schema_rejects_invalid_week(case: dict[str, Any]) -> None:
    """Everything except ordering is also enforced by the published JSON Schema."""
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(case["input"], SCHEMA)


def test_schema_is_valid_draft_2020_12() -> None:
    jsonschema.Draft202012Validator.check_schema(SCHEMA)


@pytest.mark.parametrize("case", cases(SCHEDULE["value_at"]["cases"]))
def test_value_at(case: dict[str, Any]) -> None:
    day = parse_week(
        dict.fromkeys(
            ("mon", "tue", "wed", "thu", "fri", "sat", "sun"), SCHEDULE["value_at"]["day"]
        )
    ).day(0)

    assert value_at(day, case["minute"]) == case["expect"]


@pytest.mark.parametrize("case", cases(SCHEDULE["value_at"]["errors"]))
def test_value_at_rejects_minute_outside_day(case: dict[str, Any]) -> None:
    day = _week("flat").day(0)

    with pytest.raises(ValueError, match="minute"):
        value_at(day, case["minute"])


@pytest.mark.parametrize("case", cases(TIMELINE["local_to_utc"]))
def test_local_to_utc(case: dict[str, Any]) -> None:
    result = local_to_utc(date.fromisoformat(case["date"]), case["minute"], ZoneInfo(case["tz"]))

    assert result == instant(case["expect"])


@pytest.mark.parametrize("case", cases(TIMELINE["planned_value"]))
def test_planned_value(case: dict[str, Any]) -> None:
    week = _week(case["week"])

    assert planned_value(week, instant(case["at"]), ZoneInfo(case["tz"])) == case["expect"]


@pytest.mark.parametrize("case", cases(TIMELINE["next_transition"]))
def test_next_transition(case: dict[str, Any]) -> None:
    result = next_transition(_week(case["week"]), instant(case["at"]), ZoneInfo(case["tz"]))

    actual = None if result is None else {"at": result.at, "tenths": result.tenths}
    expected = case["expect"] and {
        "at": instant(case["expect"]["at"]),
        "tenths": case["expect"]["tenths"],
    }
    assert actual == expected


@pytest.mark.parametrize("case", cases(TIMELINE["plan_segments"]))
def test_plan_segments(case: dict[str, Any]) -> None:
    result = plan_segments(
        _week(case["week"]), instant(case["start"]), instant(case["end"]), ZoneInfo(case["tz"])
    )

    assert [(s.start, s.end, s.tenths) for s in result] == [
        (instant(s["start"]), instant(s["end"]), s["tenths"]) for s in case["expect"]
    ]
