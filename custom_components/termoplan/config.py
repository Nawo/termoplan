"""The ``termoplan:`` section of ``configuration.yaml``."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
import probatio

from .const import (
    COLOR_NAMES,
    CONF_CLIMATE,
    CONF_COLOR,
    CONF_EDIT_PERMISSION,
    CONF_HEATING,
    CONF_OBSERVATION_ONLY,
    CONF_OUTDOOR_TEMPERATURE,
    CONF_ROOMS,
    CONF_TEMPERATURE,
    DOMAIN,
    EditPermission,
)

ROOM_SCHEMA = probatio.Schema(
    {
        probatio.Required(CONF_NAME): probatio.All(cv.string, probatio.Length(min=1)),
        probatio.Required(CONF_CLIMATE): probatio.All(
            cv.entities_domain("climate"), probatio.Length(min=1)
        ),
        probatio.Optional(CONF_TEMPERATURE): cv.entity_domain("sensor"),
        probatio.Optional(CONF_HEATING): cv.entity_domain(
            ["binary_sensor", "input_boolean", "switch"]
        ),
        probatio.Optional(CONF_COLOR): probatio.Any(
            probatio.In(COLOR_NAMES), probatio.Match(r"^#[0-9a-fA-F]{6}$")
        ),
    }
)


def _unique_climates(config: dict[str, Any]) -> dict[str, Any]:
    """Each climate entity belongs to one room, so manual changes have one owner."""
    owner: dict[str, str] = {}
    for room_key, room in config[CONF_ROOMS].items():
        for entity_id in room[CONF_CLIMATE]:
            if entity_id in owner:
                raise probatio.Invalid(
                    f"{entity_id} is assigned to rooms '{owner[entity_id]}' and '{room_key}'"
                )
            owner[entity_id] = room_key
    return config


CONFIG_SCHEMA = probatio.Schema(
    {
        DOMAIN: probatio.All(
            probatio.Schema(
                {
                    probatio.Optional(CONF_OBSERVATION_ONLY, default=True): cv.boolean,
                    probatio.Optional(
                        CONF_EDIT_PERMISSION, default=EditPermission.ALL_USERS.value
                    ): probatio.In([p.value for p in EditPermission]),
                    probatio.Optional(CONF_OUTDOOR_TEMPERATURE): cv.entity_domain("sensor"),
                    probatio.Optional(CONF_ROOMS, default={}): probatio.Schema(
                        {cv.slug: ROOM_SCHEMA}
                    ),
                }
            ),
            _unique_climates,
        )
    },
    extra=probatio.ALLOW_EXTRA,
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


@dataclass(frozen=True, slots=True)
class TermoplanConfig:
    """The validated YAML section."""

    observation_only: bool
    edit_permission: EditPermission
    outdoor_temperature: str | None
    rooms: tuple[RoomConfig, ...]

    def room(self, key: str) -> RoomConfig | None:
        """Return the room with this key, if configured."""
        return next((room for room in self.rooms if room.key == key), None)


def parse_config(section: ConfigType) -> TermoplanConfig:
    """Turn the section validated by ``CONFIG_SCHEMA`` into typed configuration."""
    return TermoplanConfig(
        observation_only=section[CONF_OBSERVATION_ONLY],
        edit_permission=EditPermission(section[CONF_EDIT_PERMISSION]),
        outdoor_temperature=section.get(CONF_OUTDOOR_TEMPERATURE),
        rooms=tuple(
            RoomConfig(
                key=key,
                name=room[CONF_NAME],
                climate=tuple(room[CONF_CLIMATE]),
                temperature=room.get(CONF_TEMPERATURE),
                heating=room.get(CONF_HEATING),
                color=room.get(CONF_COLOR),
            )
            for key, room in section[CONF_ROOMS].items()
        ),
    )
