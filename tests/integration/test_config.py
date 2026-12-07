"""Validation of the ``termoplan:`` YAML section."""

from __future__ import annotations

from typing import Any

import probatio
import pytest

from custom_components.termoplan.config import CONFIG_SCHEMA, RoomConfig, parse_config
from custom_components.termoplan.const import DOMAIN, EditPermission


def _validate(section: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = CONFIG_SCHEMA({DOMAIN: section})[DOMAIN]
    return result


def test_empty_section_gets_safe_defaults() -> None:
    config = parse_config(_validate({}))

    assert config.observation_only is True
    assert config.edit_permission is EditPermission.ALL_USERS
    assert config.outdoor_temperature is None
    assert config.rooms == ()


def test_full_room_is_parsed() -> None:
    config = parse_config(
        _validate(
            {
                "observation_only": False,
                "edit_permission": "admins",
                "outdoor_temperature": "sensor.outside",
                "rooms": {
                    "salon": {
                        "name": "Salon",
                        "climate": ["climate.a", "climate.b"],
                        "temperature": "sensor.salon",
                        "heating": "binary_sensor.salon_heating",
                        "color": "#12abEF",
                    },
                    "biuro": {"name": "Biuro", "climate": "climate.c", "color": "teal"},
                },
            }
        )
    )

    assert config.observation_only is False
    assert config.edit_permission is EditPermission.ADMINS
    assert config.outdoor_temperature == "sensor.outside"
    assert config.rooms == (
        RoomConfig(
            "salon",
            "Salon",
            ("climate.a", "climate.b"),
            "sensor.salon",
            "binary_sensor.salon_heating",
            "#12abEF",
        ),
        RoomConfig("biuro", "Biuro", ("climate.c",), None, None, "teal"),
    )
    assert config.room("biuro") == config.rooms[1]
    assert config.room("garage") is None


@pytest.mark.parametrize(
    "section",
    [
        pytest.param({"rooms": {"Salon Duży": {"name": "S", "climate": "climate.a"}}}, id="key"),
        pytest.param({"rooms": {"salon": {"name": "S", "climate": "sensor.a"}}}, id="domain"),
        pytest.param({"rooms": {"salon": {"name": "S", "climate": []}}}, id="no-climate"),
        pytest.param({"rooms": {"salon": {"name": "", "climate": "climate.a"}}}, id="empty-name"),
        pytest.param({"rooms": {"salon": {"climate": "climate.a"}}}, id="no-name"),
        pytest.param(
            {"rooms": {"salon": {"name": "S", "climate": "climate.a", "color": "#fff"}}},
            id="short-hex",
        ),
        pytest.param(
            {"rooms": {"salon": {"name": "S", "climate": "climate.a", "color": "beige"}}},
            id="unknown-color",
        ),
        pytest.param(
            {"rooms": {"salon": {"name": "S", "climate": "climate.a", "heating": "light.a"}}},
            id="heating-domain",
        ),
        pytest.param(
            {"rooms": {"salon": {"name": "S", "climate": "climate.a", "extra": 1}}},
            id="unknown-room-option",
        ),
        pytest.param({"edit_permission": "everyone"}, id="permission"),
        pytest.param({"unknown": True}, id="unknown-option"),
        pytest.param(
            {
                "rooms": {
                    "salon": {"name": "S", "climate": "climate.a"},
                    "biuro": {"name": "B", "climate": ["climate.b", "climate.a"]},
                }
            },
            id="climate-in-two-rooms",
        ),
    ],
)
def test_invalid_section_is_rejected(section: dict[str, Any]) -> None:
    with pytest.raises(probatio.Invalid):
        _validate(section)


def test_duplicate_climate_error_names_both_rooms() -> None:
    section = {
        "rooms": {
            "salon": {"name": "S", "climate": "climate.a"},
            "biuro": {"name": "B", "climate": "climate.a"},
        }
    }

    with pytest.raises(probatio.Invalid, match="'salon' and 'biuro'"):
        _validate(section)
