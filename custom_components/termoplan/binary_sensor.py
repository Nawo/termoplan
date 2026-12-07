"""Whether someone changed a room's setpoint away from the plan."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import TermoplanConfigEntry
from .entity import TermoplanRoomEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TermoplanConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add one override sensor per room."""
    hub = entry.runtime_data
    async_add_entities(
        ManualOverrideSensor(hub, room, "manual_override") for room in hub.config.rooms
    )


class ManualOverrideSensor(TermoplanRoomEntity, BinarySensorEntity):
    """On from a manual change until the plan's next real change."""

    @property
    def is_on(self) -> bool:
        """Return whether a manual override is active."""
        return self.room_state.override is not None
