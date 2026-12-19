"""Diagnostics: everything needed to understand a room's behaviour from one download."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.core import HomeAssistant

from . import TermoplanConfigEntry
from .model.schedule import dump_week

# Attributes of climate entities that explain how a device reacts to setpoints.
CLIMATE_ATTRIBUTES = (
    "temperature",
    "current_temperature",
    "hvac_action",
    "hvac_modes",
    "preset_mode",
    "min_temp",
    "max_temp",
    "target_temp_step",
    "supported_features",
)
EVENTS_IN_DIAGNOSTICS = 500
# Home Assistant user ids in schedule revisions and in the events' data.
TO_REDACT = {"user_id"}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: TermoplanConfigEntry
) -> dict[str, Any]:
    """Return configuration, room states, revisions, devices and recent events."""
    hub = entry.runtime_data
    entities = {
        entity_id
        for room in hub.config.rooms
        for entity_id in (*room.climate, room.temperature, room.heating)
        if entity_id is not None
    }
    return async_redact_data(
        {
            "version": hub.version,
            "config": hub.config_dict(),
            "commands_allowed": hub.commands_allowed,
            "rooms": {key: engine.as_dict() for key, engine in hub.rooms.items()},
            "actuators": {
                entity_id: actuator.as_dict()
                for engine in hub.rooms.values()
                for entity_id, actuator in engine.actuators.items()
            },
            "revisions": {
                room.key: [
                    {
                        "rev": r.rev,
                        "valid_from": r.valid_from.isoformat(),
                        "user_id": r.user_id,
                        "week": dump_week(r.week),
                    }
                    for r in hub.schedules.revisions(room.key)
                ]
                for room in hub.config.rooms
            },
            "orphaned_schedules": {k: v.isoformat() for k, v in hub.schedules.orphaned().items()},
            "devices": {entity_id: _device(hass, entity_id) for entity_id in sorted(entities)},
            "events": [e.as_dict() for e in hub.runtime.events(limit=EVENTS_IN_DIAGNOSTICS)],
        },
        TO_REDACT,
    )


def _device(hass: HomeAssistant, entity_id: str) -> dict[str, Any] | None:
    state = hass.states.get(entity_id)
    if state is None:
        return None
    return {
        "state": state.state,
        "attributes": {k: state.attributes[k] for k in CLIMATE_ATTRIBUTES if k in state.attributes},
        "last_changed": state.last_changed.isoformat(),
        "last_updated": state.last_updated.isoformat(),
    }
