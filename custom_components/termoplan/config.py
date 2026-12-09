"""Termoplan's configuration: the options of its config entry, edited in Home Assistant's UI.

Options are a plain dictionary (what Home Assistant stores); ``parse_options`` validates it and
returns typed configuration. Room keys are stable identifiers for schedules and entities; rooms
found in areas use the area ID.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.helpers import config_validation as cv
import probatio

from .const import (
    COLOR_NAMES,
    CONF_CLIMATE,
    CONF_COLOR,
    CONF_EDIT_PERMISSION,
    CONF_HEATING,
    CONF_KEY,
    CONF_OBSERVATION_ONLY,
    CONF_OUTDOOR_TEMPERATURE,
    CONF_ROOMS,
    CONF_TEMPERATURE,
    EditPermission,
)

COLOR_SCHEMA = probatio.Any(probatio.In(COLOR_NAMES), probatio.Match(r"^#[0-9a-fA-F]{6}$"))

ROOM_SCHEMA = probatio.Schema(
    {
        probatio.Required(CONF_KEY): cv.slug,
        probatio.Required(CONF_NAME): probatio.All(cv.string, probatio.Length(min=1)),
        probatio.Required(CONF_CLIMATE): probatio.All(
            cv.entities_domain("climate"), probatio.Length(min=1)
        ),
        probatio.Optional(CONF_TEMPERATURE, default=None): probatio.Any(
            None, cv.entity_domain("sensor")
        ),
        probatio.Optional(CONF_HEATING, default=None): probatio.Any(
            None, cv.entity_domain(["binary_sensor", "input_boolean", "switch"])
        ),
        probatio.Optional(CONF_COLOR, default=None): probatio.Any(None, COLOR_SCHEMA),
    }
)


def _unique(options: dict[str, Any]) -> dict[str, Any]:
    """Room keys are unique, and each climate entity belongs to one room only."""
    keys: set[str] = set()
    owner: dict[str, str] = {}
    for room in options[CONF_ROOMS]:
        if room[CONF_KEY] in keys:
            raise probatio.Invalid(f"room key '{room[CONF_KEY]}' is used twice")
        keys.add(room[CONF_KEY])
        for entity_id in room[CONF_CLIMATE]:
            if entity_id in owner:
                raise probatio.Invalid(
                    f"{entity_id} is assigned to rooms '{owner[entity_id]}' and '{room[CONF_KEY]}'"
                )
            owner[entity_id] = room[CONF_KEY]
    return options


OPTIONS_SCHEMA = probatio.All(
    probatio.Schema(
        {
            probatio.Optional(CONF_OBSERVATION_ONLY, default=False): cv.boolean,
            probatio.Optional(
                CONF_EDIT_PERMISSION, default=EditPermission.ALL_USERS.value
            ): probatio.In([p.value for p in EditPermission]),
            probatio.Optional(CONF_OUTDOOR_TEMPERATURE, default=None): probatio.Any(
                None, cv.entity_domain("sensor")
            ),
            probatio.Optional(CONF_ROOMS, default=[]): [ROOM_SCHEMA],
        }
    ),
    _unique,
)


@dataclass(frozen=True, slots=True)
class RoomConfig:
    """One room. ``key`` is the stable identifier used by schedules, entities and cards."""

    key: str
    name: str
    climate: tuple[str, ...]
    temperature: str | None
    heating: str | None
    color: str | None

    def as_options(self) -> dict[str, Any]:
        """The room as stored in the config entry's options."""
        return {
            CONF_KEY: self.key,
            CONF_NAME: self.name,
            CONF_CLIMATE: list(self.climate),
            CONF_TEMPERATURE: self.temperature,
            CONF_HEATING: self.heating,
            CONF_COLOR: self.color,
        }


@dataclass(frozen=True, slots=True)
class TermoplanConfig:
    """The validated options."""

    observation_only: bool
    edit_permission: EditPermission
    outdoor_temperature: str | None
    rooms: tuple[RoomConfig, ...]

    def room(self, key: str) -> RoomConfig | None:
        """Return the room with this key, if configured."""
        return next((room for room in self.rooms if room.key == key), None)

    def as_options(self) -> dict[str, Any]:
        """The configuration as stored in the config entry's options."""
        return {
            CONF_OBSERVATION_ONLY: self.observation_only,
            CONF_EDIT_PERMISSION: self.edit_permission.value,
            CONF_OUTDOOR_TEMPERATURE: self.outdoor_temperature,
            CONF_ROOMS: [room.as_options() for room in self.rooms],
        }


def parse_options(options: Mapping[str, Any]) -> TermoplanConfig:
    """Validate the entry's options and return typed configuration.

    Raises:
        probatio.Invalid: The options break a rule (only possible if edited outside the UI).
    """
    valid = OPTIONS_SCHEMA(dict(options))
    return TermoplanConfig(
        observation_only=valid[CONF_OBSERVATION_ONLY],
        edit_permission=EditPermission(valid[CONF_EDIT_PERMISSION]),
        outdoor_temperature=valid[CONF_OUTDOOR_TEMPERATURE],
        rooms=tuple(
            RoomConfig(
                key=room[CONF_KEY],
                name=room[CONF_NAME],
                climate=tuple(room[CONF_CLIMATE]),
                temperature=room[CONF_TEMPERATURE],
                heating=room[CONF_HEATING],
                color=room[CONF_COLOR],
            )
            for room in valid[CONF_ROOMS]
        ),
    )


EMPTY_CONFIG = parse_options({})
