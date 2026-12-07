"""Sensors of a room: planned temperature now, and the next change of the plan."""

from __future__ import annotations

from datetime import datetime

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import TermoplanConfigEntry
from .entity import TermoplanRoomEntity
from .model.temps import from_tenths


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TermoplanConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add three sensors per room."""
    hub = entry.runtime_data
    async_add_entities(
        entity
        for room in hub.config.rooms
        for entity in (
            PlannedTemperatureSensor(hub, room, "planned_temperature"),
            NextTemperatureSensor(hub, room, "next_temperature"),
            NextChangeSensor(hub, room, "next_change"),
        )
    )


class _TemperatureSensor(TermoplanRoomEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_suggested_display_precision = 1


class PlannedTemperatureSensor(_TemperatureSensor):
    """The setpoint the plan prescribes now; unknown while the room has no plan."""

    @property
    def native_value(self) -> float | None:
        """Return the planned setpoint."""
        planned = self.room_state.planned
        return None if planned is None else from_tenths(planned)


class NextTemperatureSensor(_TemperatureSensor):
    """The setpoint after the next change of the plan."""

    @property
    def native_value(self) -> float | None:
        """Return the next planned setpoint."""
        upcoming = self.room_state.next
        return None if upcoming is None else from_tenths(upcoming.tenths)


class NextChangeSensor(TermoplanRoomEntity, SensorEntity):
    """When the plan next changes; unknown for a constant plan."""

    _attr_device_class = SensorDeviceClass.TIMESTAMP

    @property
    def native_value(self) -> datetime | None:
        """Return the instant of the next change."""
        upcoming = self.room_state.next
        return None if upcoming is None else upcoming.at
