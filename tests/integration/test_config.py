"""Validation of the config entry's options."""

from __future__ import annotations

from typing import Any

import probatio
import pytest

from custom_components.termoplan.config import EMPTY_CONFIG, RoomConfig, parse_options
from custom_components.termoplan.const import EditPermission

from .common import room


def test_empty_options_get_safe_defaults() -> None:
    # Safe without it: each room's Control switch starts off, so nothing is sent until one is on.
    assert EMPTY_CONFIG.observation_only is False
    assert EMPTY_CONFIG.edit_permission is EditPermission.ALL_USERS
    assert EMPTY_CONFIG.outdoor_temperature is None
    assert EMPTY_CONFIG.rooms == ()


def test_full_options_round_trip() -> None:
    options = {
        "observation_only": False,
        "edit_permission": "admins",
        "outdoor_temperature": "sensor.outside",
        "rooms": [
            room(
                "salon",
                "Salon",
                "climate.a",
                "climate.b",
                temperature="sensor.salon",
                heating="binary_sensor.salon_heating",
                color="#12abEF",
            ),
            room("biuro", "Biuro", "climate.c", color="teal"),
        ],
    }

    config = parse_options(options)

    assert config.edit_permission is EditPermission.ADMINS
    assert config.rooms[0] == RoomConfig(
        "salon",
        "Salon",
        ("climate.a", "climate.b"),
        "sensor.salon",
        "binary_sensor.salon_heating",
        "#12abEF",
    )
    assert config.room("biuro") == RoomConfig("biuro", "Biuro", ("climate.c",), None, None, "teal")
    assert config.room("garage") is None
    assert parse_options(config.as_options()) == config


@pytest.mark.parametrize(
    "options",
    [
        pytest.param({"rooms": [room("Salon Duży", "S", "climate.a")]}, id="key"),
        pytest.param({"rooms": [room("salon", "S", "sensor.a")]}, id="domain"),
        pytest.param({"rooms": [room("salon", "S")]}, id="no-climate"),
        pytest.param({"rooms": [room("salon", "", "climate.a")]}, id="empty-name"),
        pytest.param({"rooms": [room("salon", "S", "climate.a", color="#fff")]}, id="short-hex"),
        pytest.param({"rooms": [room("salon", "S", "climate.a", color="beige")]}, id="color"),
        pytest.param({"rooms": [room("salon", "S", "climate.a", heating="light.a")]}, id="heating"),
        pytest.param({"edit_permission": "everyone"}, id="permission"),
        pytest.param({"unknown": True}, id="unknown-option"),
        pytest.param(
            {"rooms": [room("salon", "S", "climate.a"), room("salon", "T", "climate.b")]},
            id="key-twice",
        ),
        pytest.param(
            {
                "rooms": [
                    room("salon", "S", "climate.a"),
                    room("biuro", "B", "climate.b", "climate.a"),
                ]
            },
            id="climate-in-two-rooms",
        ),
    ],
)
def test_invalid_options_are_rejected(options: dict[str, Any]) -> None:
    with pytest.raises(probatio.Invalid):
        parse_options(options)


def test_duplicate_climate_error_names_both_rooms() -> None:
    options = {"rooms": [room("salon", "S", "climate.a"), room("biuro", "B", "climate.a")]}

    with pytest.raises(probatio.Invalid, match="'salon' and 'biuro'"):
        parse_options(options)
