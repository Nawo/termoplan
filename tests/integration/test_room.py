"""The room engine: planned value, transitions, manual changes and repairs."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant
from homeassistant.helpers import issue_registry as ir
import pytest
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.termoplan.const import DOMAIN, REFRESH_INTERVAL, STARTUP_GRACE
from custom_components.termoplan.hub import TermoplanHub

from .common import SALON, START, events_of, set_climate, setup_termoplan, week, week_json

PLANNED = "sensor.salon_planned_temperature"
NEXT_TEMPERATURE = "sensor.salon_next_temperature"
NEXT_CHANGE = "sensor.salon_next_change"
OVERRIDE = "binary_sensor.salon_manual_override"
CONTROL = "switch.salon_control"


async def _with_schedule(hass: HomeAssistant) -> TermoplanHub:
    hub = await setup_termoplan(hass)
    hub.async_set_schedule("salon", week(), base_rev=0, user_id="user-1")
    await hass.async_block_till_done()
    return hub


def _value(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    assert state is not None
    return state.state


@pytest.mark.freeze_time(START)
async def test_room_without_schedule_is_unknown(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    assert _value(hass, PLANNED) == STATE_UNKNOWN
    assert _value(hass, NEXT_CHANGE) == STATE_UNKNOWN
    assert _value(hass, OVERRIDE) == "off"
    assert events_of(hub, "would_command") == []


@pytest.mark.freeze_time(START)
async def test_schedule_sets_planned_and_next_values(hass: HomeAssistant) -> None:
    hub = await _with_schedule(hass)

    assert _value(hass, PLANNED) == "18.0"
    assert _value(hass, NEXT_TEMPERATURE) == "21.0"
    assert _value(hass, NEXT_CHANGE) == "2027-01-04T05:00:00+00:00"
    assert [e["data"]["reason"] for e in events_of(hub, "would_command")] == ["schedule_changed"]
    assert events_of(hub, "schedule_changed")[0]["data"] == {"rev": 1, "user_id": "user-1"}


async def test_transition_updates_entities_and_records_would_command(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hub = await _with_schedule(hass)

    freezer.move_to("2027-01-04T05:00:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert _value(hass, PLANNED) == "21.0"
    assert _value(hass, NEXT_CHANGE) == "2027-01-04T21:00:00+00:00"
    command = events_of(hub, "would_command")[-1]["data"]
    assert command == {
        "reason": "transition",
        "tenths": 210,
        "control": False,
        "override": False,
        "devices": {SALON: 200},
    }


async def test_manual_change_starts_override_until_next_real_change(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hub = await _with_schedule(hass)

    set_climate(hass, SALON, 230, context=Context(user_id="person"))
    await hass.async_block_till_done()

    assert _value(hass, OVERRIDE) == "on"
    assert events_of(hub, "manual_change")[-1]["data"] == {
        "entity_id": SALON,
        "old": 200,
        "new": 230,
        "user_id": "person",
    }

    freezer.move_to("2027-01-04T05:00:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert _value(hass, OVERRIDE) == "off"
    assert events_of(hub, "override_ended")[-1]["data"] == {"reason": "plan_changed"}
    assert events_of(hub, "would_command")[-1]["data"]["override"] is False


@pytest.mark.freeze_time(START)
async def test_returning_to_the_plan_ends_override(hass: HomeAssistant) -> None:
    hub = await _with_schedule(hass)
    set_climate(hass, SALON, 230)
    await hass.async_block_till_done()

    set_climate(hass, SALON, 180)
    await hass.async_block_till_done()

    assert _value(hass, OVERRIDE) == "off"
    assert events_of(hub, "override_ended")[-1]["data"] == {"reason": "back_to_plan"}


@pytest.mark.freeze_time(START)
@pytest.mark.parametrize(
    ("before", "after"),
    [
        pytest.param({"tenths": 200, "state": STATE_UNAVAILABLE}, {"tenths": 230}, id="came-back"),
        pytest.param({"tenths": 200}, {"tenths": 230, "state": STATE_UNAVAILABLE}, id="went-away"),
        pytest.param({"tenths": 200}, {"tenths": 200, "state": "off"}, id="same-setpoint"),
        pytest.param({"tenths": 200}, {"tenths": None}, id="no-setpoint"),
    ],
)
async def test_changes_that_are_not_manual_setpoint_changes(
    hass: HomeAssistant, before: dict[str, Any], after: dict[str, Any]
) -> None:
    hub = await _with_schedule(hass)
    set_climate(hass, SALON, **before)
    await hass.async_block_till_done()

    set_climate(hass, SALON, **after)
    await hass.async_block_till_done()

    assert events_of(hub, "manual_change") == []
    assert _value(hass, OVERRIDE) == "off"


@pytest.mark.freeze_time(START)
async def test_manual_change_without_schedule_is_only_logged(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    set_climate(hass, SALON, 230)
    await hass.async_block_till_done()

    assert len(events_of(hub, "manual_change")) == 1
    assert _value(hass, OVERRIDE) == "off"


@pytest.mark.freeze_time(START)
async def test_matching_setpoint_without_override_changes_nothing(hass: HomeAssistant) -> None:
    hub = await _with_schedule(hass)

    set_climate(hass, SALON, 180)
    await hass.async_block_till_done()

    assert len(events_of(hub, "manual_change")) == 1
    assert events_of(hub, "override_ended") == []


async def test_override_from_before_a_restart_ends_if_the_plan_changed_meanwhile(
    hass: HomeAssistant, hass_storage: dict[str, Any], freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hass_storage[f"{DOMAIN}.schedules"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.schedules",
        "data": {
            "rooms": {
                "salon": {
                    "revisions": [
                        {
                            "rev": 1,
                            "valid_from": "2027-01-01T00:00:00+00:00",
                            "user_id": None,
                            "week": week_json(),
                        }
                    ],
                    "orphaned_at": None,
                }
            }
        },
    }
    hass_storage[f"{DOMAIN}.runtime"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.runtime",
        "data": {
            "rooms": {
                "salon": {
                    "control": True,
                    "override": {
                        "since": "2027-01-03T12:00:00+00:00",
                        "entity_id": SALON,
                        "tenths": 230,
                    },
                }
            },
            "events": [],
            "next_event_id": 7,
        },
    }

    hub = await setup_termoplan(hass)

    assert _value(hass, OVERRIDE) == "off"
    assert _value(hass, CONTROL) == "on"
    assert events_of(hub, "override_ended")[0]["data"] == {"reason": "plan_changed"}
    assert events_of(hub, "override_ended")[0]["id"] == 7
    assert events_of(hub, "would_command")[0]["data"]["reason"] == "startup"


async def test_control_switch_is_stored_and_logged(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    await hass.services.async_call("switch", "turn_on", {"entity_id": CONTROL}, blocking=True)
    assert _value(hass, CONTROL) == "on"
    # Turning on what is on changes nothing and logs nothing.
    await hass.services.async_call("switch", "turn_on", {"entity_id": CONTROL}, blocking=True)
    await hass.services.async_call("switch", "turn_off", {"entity_id": CONTROL}, blocking=True)

    assert _value(hass, CONTROL) == "off"
    assert [e["data"]["enabled"] for e in events_of(hub, "control_changed")] == [True, False]


async def test_time_zone_change_moves_the_next_change(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    await _with_schedule(hass)

    await hass.config.async_update(time_zone="Europe/London")
    await hass.async_block_till_done()

    assert _value(hass, NEXT_CHANGE) == "2027-01-04T06:00:00+00:00"


async def test_a_time_zone_that_cannot_be_loaded_keeps_the_last_one(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hub = await _with_schedule(hass)
    zone = hub.time_zone
    next_change = _value(hass, NEXT_CHANGE)

    with patch(
        "custom_components.termoplan.hub.async_resolve_time_zone", AsyncMock(return_value=None)
    ):
        await hass.config.async_update(time_zone="Europe/London")
        await hass.async_block_till_done()

    assert hub.time_zone is zone
    assert _value(hass, NEXT_CHANGE) == next_change


async def test_unrelated_core_config_update_keeps_the_plan(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hub = await _with_schedule(hass)
    count = len(events_of(hub, "would_command"))

    await hass.config.async_update(location_name="Elsewhere")
    await hass.async_block_till_done()

    assert len(events_of(hub, "would_command")) == count


async def test_missing_entities_raise_a_repair_after_the_grace_period(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, issue_registry: ir.IssueRegistry
) -> None:
    freezer.move_to(START)
    await setup_termoplan(hass)
    hass.states.async_remove(SALON)

    freezer.tick(STARTUP_GRACE + timedelta(seconds=1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    issue = issue_registry.async_get_issue(DOMAIN, "entity_missing_salon")
    assert issue is not None
    assert issue.translation_placeholders == {"room": "Salon", "entities": SALON}

    set_climate(hass, SALON, 200)
    freezer.tick(REFRESH_INTERVAL)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert issue_registry.async_get_issue(DOMAIN, "entity_missing_salon") is None


@pytest.mark.freeze_time(START)
async def test_constant_plan_has_no_next_change(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    hub.async_set_schedule("salon", week([(0, 200)]), base_rev=0, user_id=None)
    await hass.async_block_till_done()

    assert _value(hass, PLANNED) == "20.0"
    assert _value(hass, NEXT_CHANGE) == STATE_UNKNOWN
    assert _value(hass, NEXT_TEMPERATURE) == STATE_UNKNOWN


@pytest.mark.freeze_time(START)
async def test_stored_override_without_schedule_ends(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    hass_storage[f"{DOMAIN}.runtime"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.runtime",
        "data": {
            "rooms": {
                "salon": {
                    "control": False,
                    "override": {"since": START, "entity_id": SALON, "tenths": 230},
                }
            },
            "events": [],
            "next_event_id": 1,
        },
    }

    hub = await setup_termoplan(hass)

    assert events_of(hub, "override_ended")[0]["data"] == {"reason": "no_schedule"}
    assert _value(hass, OVERRIDE) == "off"


async def test_updates_for_stopped_rooms_are_ignored(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    messages: list[dict[str, Any]] = []
    unsubscribe = hub.async_subscribe(messages.append)
    await hass.config_entries.async_unload(hass.config_entries.async_entries(DOMAIN)[0].entry_id)

    hub.async_room_updated("salon")
    unsubscribe()
    hub.async_room_updated("salon")

    assert messages == []


async def test_override_on_a_constant_plan_lasts_until_back_to_plan(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(START)
    hub = await setup_termoplan(hass)
    hub.async_set_schedule("salon", week([(0, 200)]), base_rev=0, user_id=None)
    set_climate(hass, SALON, 230)
    await hass.async_block_till_done()

    freezer.tick(REFRESH_INTERVAL * 3)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert _value(hass, OVERRIDE) == "on"
    assert events_of(hub, "override_ended") == []


async def test_the_timer_alone_applies_a_transition(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    """A change at 06:02 is not on the five-minute grid of the periodic check."""
    freezer.move_to(START)
    hub = await setup_termoplan(hass)
    hub.async_set_schedule("salon", week([(0, 180), (362, 210)]), base_rev=0, user_id=None)
    await hass.async_block_till_done()
    freezer.move_to("2027-01-04T05:01:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert _value(hass, PLANNED) == "18.0"

    freezer.move_to("2027-01-04T05:02:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert _value(hass, PLANNED) == "21.0"
    assert events_of(hub, "would_command")[-1]["data"]["reason"] == "transition"
