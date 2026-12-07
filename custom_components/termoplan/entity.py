"""Base class for the entities of a room."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .config import RoomConfig
from .const import DOMAIN, SIGNAL_ROOM_UPDATED
from .hub import TermoplanHub
from .room import RoomState


class TermoplanRoomEntity(Entity):
    """An entity on the room's device, updated whenever the room changes."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, hub: TermoplanHub, room: RoomConfig, key: str) -> None:
        """Bind the entity to its room; ``key`` is the translation key and unique-id suffix."""
        self.hub = hub
        self.room = room
        self._attr_translation_key = key
        self._attr_unique_id = f"{room.key}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, room.key)},
            name=room.name,
            manufacturer="Termoplan",
            model="Room",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def room_state(self) -> RoomState:
        """The current state of the room."""
        return self.hub.rooms[self.room.key].state

    async def async_added_to_hass(self) -> None:
        """Follow updates of the room."""
        self.async_on_remove(
            async_dispatcher_connect(
                self.hass, SIGNAL_ROOM_UPDATED.format(self.room.key), self.async_write_ha_state
            )
        )
