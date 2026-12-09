"""Setting Termoplan up in the UI: rooms from areas, and every path of "Configure"."""

from __future__ import annotations

from typing import Any

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import (
    area_registry as ar,
    device_registry as dr,
    entity_registry as er,
)
import pytest
from pytest_homeassistant.common import MockConfigEntry

from custom_components.termoplan.config import RoomConfig
from custom_components.termoplan.const import DOMAIN
from custom_components.termoplan.discovery import discover_rooms, free_key

from .common import OPTIONS, entry_of, room, setup_termoplan


@pytest.fixture
def house(
    hass: HomeAssistant,
    area_registry: ar.AreaRegistry,
    device_registry: dr.DeviceRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    """A small house: rooms in areas, a thermostat without an area, one outside the registry."""
    source = MockConfigEntry(domain="test")
    source.add_to_hass(hass)

    def device(name: str, area: str | None) -> str:
        entry = device_registry.async_get_or_create(
            config_entry_id=source.entry_id, identifiers={("test", name)}, name=name
        )
        device_registry.async_update_device(entry.id, area_id=area)
        return entry.id

    def entity(
        domain: str, name: str, *, device_id: str | None = None, area: str | None = None, **kw: Any
    ) -> None:
        # Entities with an area of their own need a name of their own (HA 2026.12).
        created = entity_registry.async_get_or_create(
            domain,
            "test",
            name,
            suggested_object_id=name,
            device_id=device_id,
            original_name=name if area is not None else None,
            **kw,
        )
        if area is not None:
            entity_registry.async_update_entity(created.entity_id, area_id=area)

    salon = area_registry.async_create("Salon")
    bedroom = area_registry.async_create("Sypialnia")
    gone = area_registry.async_create("Strych")
    # Salon: a Zigbee valve whose area comes from its device, and a separate room sensor.
    entity("climate", "salon_trv", device_id=device("trv", salon.id))
    entity(
        "sensor",
        "salon_temp",
        device_id=device("thermo", salon.id),
        original_device_class="temperature",
    )
    entity(
        "sensor",
        "salon_humidity",
        device_id=device("hygro", salon.id),
        original_device_class="humidity",
    )
    # Sypialnia: a thermostat set to the area directly; its own sensor is not a room sensor.
    valve = device("bedroom_valve", None)
    entity("climate", "sypialnia_trv", device_id=valve, area=bedroom.id)
    entity(
        "sensor",
        "sypialnia_trv_temp",
        device_id=valve,
        area=bedroom.id,
        original_device_class="temperature",
    )
    # A thermostat without an area, one in an area deleted later, and a disabled one.
    entity("climate", "garaz")
    entity("climate", "strych", area=gone.id)
    area_registry.async_delete(gone.id)

    entity("climate", "zepsuty", disabled_by=er.RegistryEntryDisabler.USER)
    # A YAML thermostat without a unique ID exists only as a state.
    hass.states.async_set("climate.stary", "heat", {"friendly_name": "Stary termostat"})


@pytest.mark.usefixtures("house")
def test_rooms_are_proposed_from_areas(hass: HomeAssistant) -> None:
    rooms = discover_rooms(hass)

    assert rooms == [
        RoomConfig("salon", "Salon", ("climate.salon_trv",), "sensor.salon_temp", None, None),
        RoomConfig("sypialnia", "Sypialnia", ("climate.sypialnia_trv",), None, None, None),
        RoomConfig("garaz", "Garaz", ("climate.garaz",), None, None, None),
        RoomConfig("stary", "Stary termostat", ("climate.stary",), None, None, None),
        RoomConfig("strych", "strych", ("climate.strych",), None, None, None),
    ]
    assert next(r.key for r in discover_rooms(hass, exclude={"climate.salon_trv"})) == "sypialnia"


def test_free_keys() -> None:
    assert free_key("salon", {"salon", "salon_2"}) == "salon_3"
    assert free_key("", set()) == "room"


@pytest.mark.usefixtures("house")
async def test_setup_offers_all_proposed_rooms(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["description_placeholders"] == {"count": "5"}

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"rooms": []})
    assert result["errors"] == {"base": "no_rooms"}

    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"rooms": ["salon", "sypialnia"]}
    )
    await hass.async_block_till_done()

    assert result["type"] is FlowResultType.CREATE_ENTRY
    entry = entry_of(hass)
    assert entry.title == "Termoplan"
    assert [r["key"] for r in entry.options["rooms"]] == ["salon", "sypialnia"]
    assert entry.options["observation_only"] is False
    assert entry.state is config_entries.ConfigEntryState.LOADED
    assert hass.states.get("sensor.salon_planned_temperature") is not None


async def test_setup_needs_a_thermostat(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_climate"


async def test_only_one_entry(hass: HomeAssistant) -> None:
    await setup_termoplan(hass)

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "single_instance_allowed"


async def _options(hass: HomeAssistant, step: str) -> dict[str, Any]:
    result = await hass.config_entries.options.async_init(entry_of(hass).entry_id)
    assert result["type"] is FlowResultType.MENU
    return dict(
        await hass.config_entries.options.async_configure(result["flow_id"], {"next_step_id": step})
    )


async def _finish(
    hass: HomeAssistant, result: dict[str, Any], data: dict[str, Any]
) -> dict[str, Any]:
    done = dict(await hass.config_entries.options.async_configure(result["flow_id"], data))
    await hass.async_block_till_done()
    return done


async def test_editing_a_room_keeps_its_key_and_reloads(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    result = await _options(hass, "edit_room")
    result = await _finish(hass, result, {"room": "salon"})
    assert result["step_id"] == "room"

    result = await _finish(
        hass,
        result,
        {
            "name": "Salon duży",
            "climate": ["climate.salon"],
            "color": "orange",
            "temperature": "sensor.t",
        },
    )

    assert result["type"] is FlowResultType.CREATE_ENTRY
    salon = hub.config.room("salon")
    assert salon == RoomConfig(
        "salon", "Salon duży", ("climate.salon",), "sensor.t", None, "orange"
    )
    assert hub.rooms["salon"].config.name == "Salon duży"


@pytest.mark.parametrize(
    ("climate", "error"),
    [
        pytest.param([], "no_climate_selected", id="none"),
        pytest.param(["climate.sypialnia"], "climate_in_other_room", id="taken"),
    ],
)
async def test_room_form_rejects_bad_thermostats(
    hass: HomeAssistant, climate: list[str], error: str
) -> None:
    await setup_termoplan(hass)
    result = await _options(hass, "edit_room")
    result = await _finish(hass, result, {"room": "salon"})

    result = await _finish(hass, result, {"name": "Salon", "climate": climate})

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"climate": error}


async def test_adding_a_room_derives_a_free_key(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    result = await _options(hass, "add_room")

    await _finish(hass, result, {"name": "Salon", "climate": ["climate.biuro"]})

    assert [r.key for r in hub.config.rooms] == ["salon", "sypialnia", "salon_2"]


async def test_removing_rooms(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    result = await _options(hass, "remove_room")

    await _finish(hass, result, {"rooms": ["sypialnia"]})

    assert [r.key for r in hub.config.rooms] == ["salon"]


@pytest.mark.usefixtures("house")
async def test_discovering_new_rooms_later(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass, {"rooms": [room("salon", "Mój salon", "climate.salon_trv")]})
    result = await _options(hass, "discover")
    assert result["step_id"] == "discover"

    await _finish(hass, result, {"rooms": ["sypialnia"]})

    assert [r.key for r in hub.config.rooms] == ["salon", "sypialnia"]


async def test_discovery_with_nothing_new(hass: HomeAssistant) -> None:
    await setup_termoplan(hass)
    hass.states.async_remove("climate.salon")
    hass.states.async_remove("climate.sypialnia")

    result = await _options(hass, "discover")

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "nothing_new"


@pytest.mark.parametrize("step", ["edit_room", "remove_room"])
async def test_room_steps_without_rooms(hass: HomeAssistant, step: str) -> None:
    await setup_termoplan(hass, {"rooms": []})

    result = await _options(hass, step)

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_rooms"


async def test_general_settings(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass, {**OPTIONS, "outdoor_temperature": "sensor.outside"})
    result = await _options(hass, "settings")
    assert result["step_id"] == "settings"

    await _finish(hass, result, {"observation_only": True, "edit_permission": "admins"})

    assert hub.config.edit_permission.value == "admins"
    assert hub.config.outdoor_temperature is None

    result = await _options(hass, "settings")
    await _finish(
        hass,
        result,
        {
            "observation_only": True,
            "edit_permission": "all_users",
            "outdoor_temperature": "sensor.o",
        },
    )
    assert hub.config.as_options()["outdoor_temperature"] == "sensor.o"
    assert [r.key for r in hub.config.rooms] == ["salon", "sypialnia"]
