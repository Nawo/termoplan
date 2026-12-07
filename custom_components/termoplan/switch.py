"""The per-room control switch.

It is stored and reported, but has no effect in this version: Termoplan only observes.
"""

from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import TermoplanConfigEntry
from .entity import TermoplanRoomEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TermoplanConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add one control switch per room."""
    hub = entry.runtime_data
    async_add_entities(ControlSwitch(hub, room, "control") for room in hub.config.rooms)


class ControlSwitch(TermoplanRoomEntity, SwitchEntity):
    """Whether Termoplan may set this room's devices (off by default)."""

    _attr_entity_category = EntityCategory.CONFIG

    @property
    def is_on(self) -> bool:
        """Return whether control is enabled."""
        return self.hub.runtime.control(self.room.key)

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable control."""
        self.hub.async_set_control(self.room.key, enabled=True, user_id=self._user_id())

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable control."""
        self.hub.async_set_control(self.room.key, enabled=False, user_id=self._user_id())

    def _user_id(self) -> str | None:
        return self._context.user_id if self._context is not None else None
