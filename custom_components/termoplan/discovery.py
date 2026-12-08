"""Proposing rooms from Home Assistant's areas, so nobody has to write configuration.

Every area with climate entities becomes a room keyed by the area ID, with a temperature sensor
of that area (not one belonging to the thermostat itself) as the room sensor. Climate entities
without an area each become a room of their own, so none is missed; the user unticks what is
not wanted.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar, entity_registry as er
from homeassistant.util import slugify

from .config import RoomConfig


def discover_rooms(hass: HomeAssistant, *, exclude: Collection[str] = ()) -> list[RoomConfig]:
    """Rooms proposed from areas, skipping climate entities in ``exclude`` (already configured)."""
    entities = er.async_get(hass)
    areas = {area.id: area for area in ar.async_get(hass).async_list_areas()}
    by_area: dict[str, list[str]] = defaultdict(list)
    unassigned: list[str] = []
    devices_with_climate: set[str] = set()
    sensors: dict[str, list[tuple[str, str | None]]] = defaultdict(list)

    registered: set[str] = set()
    for entry in entities.entities.values():
        registered.add(entry.entity_id)
        if entry.disabled_by is not None:
            continue
        area_id = er.async_get_effective_area_id(hass, entry)
        area_id = area_id if area_id in areas else None
        if entry.domain == "climate" and entry.entity_id not in exclude:
            (unassigned if area_id is None else by_area[area_id]).append(entry.entity_id)
            if entry.device_id is not None:
                devices_with_climate.add(entry.device_id)
        elif (
            entry.domain == "sensor"
            and area_id is not None
            and (entry.device_class or entry.original_device_class) == SensorDeviceClass.TEMPERATURE
        ):
            sensors[area_id].append((entry.entity_id, entry.device_id))

    # Climate entities without a unique ID (some YAML platforms) are not in the registry.
    unassigned.extend(
        entity_id
        for entity_id in hass.states.async_entity_ids("climate")
        if entity_id not in registered and entity_id not in exclude
    )

    rooms: list[RoomConfig] = []
    for area_key, entity_ids in by_area.items():
        area = areas[area_key]
        sensor = next(
            (
                entity_id
                for entity_id, device_id in sorted(sensors[area.id])
                if device_id is None or device_id not in devices_with_climate
            ),
            None,
        )
        rooms.append(
            RoomConfig(
                key=area.id,
                name=area.name,
                climate=tuple(sorted(entity_ids)),
                temperature=sensor,
                heating=None,
                color=None,
            )
        )
    rooms.sort(key=lambda room: room.name.casefold())
    taken = {room.key for room in rooms}
    for entity_id in sorted(unassigned):
        name = _entity_name(hass, entities, entity_id)
        key = free_key(slugify(entity_id.split(".", 1)[1]), taken)
        taken.add(key)
        rooms.append(RoomConfig(key, name, (entity_id,), None, None, None))
    return rooms


def _entity_name(hass: HomeAssistant, entities: er.EntityRegistry, entity_id: str) -> str:
    """The name people see: from the state, else from the registry, else from the ID."""
    if (state := hass.states.get(entity_id)) is not None:
        return str(state.name)
    entry = entities.async_get(entity_id)
    if entry is not None and (entry.name or entry.original_name):
        return str(entry.name or entry.original_name)
    return entity_id.split(".", 1)[1].replace("_", " ").capitalize()


def free_key(base: str, taken: Collection[str]) -> str:
    """``base`` or ``base_2``, ``base_3``… whichever is not taken yet."""
    key = base or "room"
    number = 2
    while key in taken:
        key = f"{base}_{number}"
        number += 1
    return key
