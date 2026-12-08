"""Ending a room's manual override before the plan's next change."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import TermoplanConfigEntry
from .entity import TermoplanRoomEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TermoplanConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add one resume button per room."""
    hub = entry.runtime_data
    async_add_entities(ResumeButton(hub, room, "resume_schedule") for room in hub.config.rooms)


class ResumeButton(TermoplanRoomEntity, ButtonEntity):
    """Return to the plan now; without an override, pressing it changes nothing."""

    async def async_press(self) -> None:
        """End the override; a controlled room's devices get the planned value."""
        self.hub.async_resume(self.room.key)
