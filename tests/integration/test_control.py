"""Control: what Termoplan sends to valves, when, and how it treats their answers (ADR 0007)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
import pytest
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.termoplan import actuator
from custom_components.termoplan.actuator import Actuator, Outcome
from custom_components.termoplan.const import (
    COMMAND_HOLD,
    COMMAND_SETTLE,
    COMMAND_TIMEOUT,
    DOMAIN,
    REFRESH_INTERVAL,
    STARTUP_GRACE,
)
from custom_components.termoplan.hub import DATA_HUB, TermoplanHub

from .common import START, TZ, entry_of, events_of, room, week
from .fake_trv import ECHO, FAILING, HANGING, MQTT, SILENT, SLOW, ZHA, FakeValves, Profile

VALVE = "climate.salon_valve"
VALVE_2 = "climate.salon_valve_2"
BEDROOM = "climate.bedroom_valve"
# 05:00 in Warsaw; the plan is 18.0 until 06:00, then 21.0 until 22:00.
SIX = timedelta(hours=1)
FAILED_ISSUE = f"command_failed_{VALVE}"


async def _advance(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    delta: timedelta,
    *,
    wait_for_calls: bool = True,
) -> None:
    freezer.tick(delta)
    async_fire_time_changed(hass)
    await hass.async_block_till_done(wait_background_tasks=wait_for_calls)


async def _setup(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    *,
    observation_only: bool = False,
    control: bool = True,
    arm: bool = True,
    climate: tuple[str, ...] = (VALVE,),
    tenths: int = 180,
) -> tuple[TermoplanHub, FakeValves]:
    """Valves at ``tenths``, the plan of ``common.week``, control as asked, settled after start."""
    freezer.move_to(START)
    await hass.config.async_set_time_zone(TZ)
    valves = FakeValves(hass)
    for entity_id in climate:
        valves.add(entity_id, tenths)
    entry = MockConfigEntry(
        domain=DOMAIN,
        options={
            "observation_only": observation_only,
            "rooms": [room("salon", "Salon", *climate)],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    hub = hass.data[DATA_HUB]
    hub.async_set_schedule("salon", week(), base_rev=0, user_id=None)
    if control:
        hub.async_set_control("salon", enabled=True, user_id=None)
    if arm:
        await _advance(hass, freezer, STARTUP_GRACE)
    return hub, valves


async def _to_six(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
    """Move to the 06:00 change and let the command settle and go out."""
    freezer.move_to("2027-01-04T05:00:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done(wait_background_tasks=True)
    await _advance(hass, freezer, COMMAND_SETTLE)


def _data(hub: TermoplanHub, event_type: str) -> list[dict[str, Any]]:
    return [e["data"] for e in events_of(hub, event_type)]


@pytest.mark.parametrize(
    ("observation_only", "control"),
    [
        pytest.param(True, True, id="observation-only"),
        pytest.param(False, False, id="control-off"),
    ],
)
async def test_nothing_is_sent_unless_both_switches_allow_it(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, observation_only: bool, control: bool
) -> None:
    hub, valves = await _setup(hass, freezer, observation_only=observation_only, control=control)

    await _to_six(hass, freezer)
    await _advance(hass, freezer, REFRESH_INTERVAL)

    assert valves.calls == []
    assert _data(hub, "would_command")[-1]["tenths"] == 210
    assert _data(hub, "command") == []


async def test_commands_wait_until_home_assistant_settles(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer, arm=False, tenths=200)
    await _advance(hass, freezer, COMMAND_SETTLE)
    assert valves.calls == []

    await _advance(hass, freezer, STARTUP_GRACE)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [18.0]
    assert _data(hub, "command")[-1]["reason"] == "startup"
    assert _data(hub, "manual_change") == []


@pytest.mark.parametrize(
    ("profile", "calls"),
    [
        pytest.param(ZHA, 1, id="zha"),
        pytest.param(MQTT, 1, id="mqtt-late-report"),
        pytest.param(ECHO, 1, id="optimistic-then-echo"),
        pytest.param(SLOW, 2, id="report-after-retry"),
    ],
)
async def test_a_transition_sets_the_valve(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, profile: Profile, calls: int
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, profile)

    await _to_six(hass, freezer)
    for _ in range(4):
        await _advance(hass, freezer, timedelta(seconds=30))

    assert valves.sent_to(VALVE) == [21.0] * calls
    assert valves.tenths(VALVE) == 210
    assert _data(hub, "command") == [
        {
            "entity_id": VALVE,
            "tenths": 210,
            "hvac_mode": None,
            "previous": 180,
            "reason": "transition",
        }
    ]
    assert _data(hub, "manual_change") == []
    assert hub.runtime.override("salon") is None
    assert hub.rooms["salon"].actuators[VALVE].stats.confirmed == 1


async def test_every_valve_of_the_room_is_set(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _hub, valves = await _setup(hass, freezer, climate=(VALVE, VALVE_2))

    await _to_six(hass, freezer)

    assert valves.sent_to(VALVE) == [21.0]
    assert valves.sent_to(VALVE_2) == [21.0]


@pytest.mark.parametrize(
    ("mode", "attributes", "expected"),
    [
        pytest.param(
            "auto",
            {},
            [{"temperature": 18.0, "hvac_mode": "heat"}, {"temperature": 21.0}],
            id="auto-to-heat",
        ),
        pytest.param(
            "auto", {"hvac_modes": ["off", "auto"]}, [{"temperature": 21.0}], id="auto-only"
        ),
        pytest.param("off", {}, [], id="off-stays-off"),
        pytest.param("cool", {}, [], id="cooling"),
        pytest.param("heat", {"max_temp": 20}, [{"temperature": 20.0}], id="max"),
        pytest.param("heat", {"target_temp_step": 1}, [{"temperature": 21.0}], id="step"),
        pytest.param("heat", {"supported_features": 0}, [], id="no-target-temperature"),
    ],
)
async def test_device_modes_and_limits(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mode: str,
    attributes: dict[str, Any],
    expected: list[dict[str, Any]],
) -> None:
    hub, valves = await _setup(hass, freezer, control=False)
    valves.add(VALVE, 180, mode=mode, **attributes)
    hub.async_set_control("salon", enabled=True, user_id=None)
    await _advance(hass, freezer, COMMAND_SETTLE)

    await _to_six(hass, freezer)

    assert [{k: v for k, v in c.items() if k != "entity_id"} for c in valves.calls] == expected


async def test_values_are_rounded_to_the_device_step(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)

    hub.async_set_schedule("salon", week([(0, 213)]), base_rev=1, user_id=None)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.5]
    assert hub.runtime.override("salon") is None


async def test_quick_plan_edits_send_one_command(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)

    for rev, tenths in enumerate([200, 205, 215], start=1):
        hub.async_set_schedule("salon", week([(0, tenths)]), base_rev=rev, user_id=None)
        await _advance(hass, freezer, timedelta(seconds=1))
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.5]
    assert [d["reason"] for d in _data(hub, "command")] == ["schedule_changed"]


async def test_a_manual_change_holds_until_the_plan_changes(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer, climate=(VALVE, VALVE_2))

    valves.turn(VALVE, 230, user_id="user-1")
    await _advance(hass, freezer, REFRESH_INTERVAL)
    assert valves.calls == []
    assert _data(hub, "manual_change")[-1]["new"] == 230

    await _to_six(hass, freezer)

    # The plan's change ends the override and sets both valves, including the one turned by hand.
    assert valves.sent_to(VALVE) == [21.0]
    assert valves.sent_to(VALVE_2) == [21.0]
    assert _data(hub, "override_ended")[-1]["reason"] == "plan_changed"


async def test_a_manual_change_during_a_command_wins(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, SILENT)
    await _to_six(hass, freezer)

    valves.turn(VALVE, 230)
    for _ in range(4):
        await _advance(hass, freezer, timedelta(minutes=2))

    assert valves.sent_to(VALVE) == [21.0]
    assert hub.runtime.override("salon") is not None


async def test_the_resume_button_returns_to_the_plan(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.turn(VALVE, 230)
    await hass.async_block_till_done()

    await hass.services.async_call(
        "button", "press", {"entity_id": "button.salon_resume_schedule"}, blocking=True
    )
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert hub.runtime.override("salon") is None
    assert valves.sent_to(VALVE) == [18.0]
    assert _data(hub, "override_ended")[-1]["reason"] == "resumed"
    assert _data(hub, "command")[-1]["reason"] == "resumed"


async def test_resume_without_override_does_nothing(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)

    hub.async_resume("salon")
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.calls == []
    assert _data(hub, "override_ended") == []


@pytest.mark.parametrize(
    ("profile", "error"),
    [
        pytest.param(
            FAILING,
            "HomeAssistantError: Failed to send request: device did not respond",
            id="error",
        ),
        pytest.param(SILENT, None, id="no-report"),
    ],
)
async def test_a_device_that_does_not_take_the_setpoint(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    issue_registry: ir.IssueRegistry,
    profile: Profile,
    error: str | None,
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, profile)

    await _to_six(hass, freezer)
    for delay in (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=5)):
        await _advance(hass, freezer, delay)

    assert valves.sent_to(VALVE) == [21.0, 21.0, 21.0]
    assert _data(hub, "command_failed") == [
        {"entity_id": VALVE, "tenths": 210, "reason": "failed", "error": error}
    ]
    assert issue_registry.async_get_issue(DOMAIN, FAILED_ISSUE) is not None

    # Termoplan waits before trying again; a second failure keeps the repair, logged once.
    await _advance(hass, freezer, REFRESH_INTERVAL)
    assert len(valves.calls) == 3
    await _advance(hass, freezer, COMMAND_HOLD)
    await _advance(hass, freezer, COMMAND_SETTLE)
    for delay in (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=5)):
        await _advance(hass, freezer, delay)
    assert len(valves.calls) == 6
    assert len(_data(hub, "command_failed")) == 1

    # Fixed: the next attempt succeeds and the repair disappears.
    valves.set_profile(VALVE, ZHA)
    await _advance(hass, freezer, COMMAND_HOLD)
    await _advance(hass, freezer, COMMAND_SETTLE)
    assert valves.tenths(VALVE) == 210
    assert issue_registry.async_get_issue(DOMAIN, FAILED_ISSUE) is None


async def test_an_unavailable_valve_is_set_when_it_returns(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, issue_registry: ir.IssueRegistry
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.go_away(VALVE)

    await _to_six(hass, freezer)
    assert valves.calls == []
    assert hub.rooms["salon"].actuators[VALVE].stats.last_skip == "unavailable"

    valves.come_back(VALVE)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.0]
    assert _data(hub, "command")[-1]["reason"] == "device"
    assert _data(hub, "manual_change") == []


async def test_a_returning_valve_is_retried_before_the_hold_ends(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, SILENT)
    await _to_six(hass, freezer)
    for delay in (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=5)):
        await _advance(hass, freezer, delay)
    assert len(valves.calls) == 3

    valves.set_profile(VALVE, ZHA)
    valves.go_away(VALVE)
    valves.come_back(VALVE)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert len(valves.calls) == 4
    assert valves.tenths(VALVE) == 210


async def test_switching_heating_back_on_applies_the_plan(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _hub, valves = await _setup(hass, freezer)
    valves.set_mode(VALVE, "off")
    await _to_six(hass, freezer)
    assert valves.calls == []

    valves.set_mode(VALVE, "heat")
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.0]


async def test_the_command_limit_protects_the_battery(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    issue_registry: ir.IssueRegistry,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(actuator, "COMMAND_LIMIT", 2)
    hub, valves = await _setup(hass, freezer)

    for rev, tenths in enumerate([200, 210, 220], start=1):
        hub.async_set_schedule("salon", week([(0, tenths)]), base_rev=rev, user_id=None)
        await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [20.0, 21.0]
    assert _data(hub, "command_failed")[-1]["reason"] == "limited"
    issue = issue_registry.async_get_issue(DOMAIN, FAILED_ISSUE)
    assert issue is not None
    assert issue.translation_key == "command_failed_limited"


async def test_switching_control_off_stops_retries(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, SILENT)
    await _to_six(hass, freezer)

    hub.async_set_control("salon", enabled=False, user_id=None)
    for _ in range(4):
        await _advance(hass, freezer, timedelta(minutes=2))

    assert len(valves.calls) == 1


async def test_switching_control_on_applies_the_plan(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer, control=False)
    await _to_six(hass, freezer)
    assert valves.calls == []

    hub.async_set_control("salon", enabled=True, user_id="user-1")
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.0]
    assert _data(hub, "command")[-1]["reason"] == "control"


async def test_a_dropped_command_is_repeated_by_the_periodic_check(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    # Shows the new value at once, then reports the old one: the device dropped the command.
    valves.set_profile(VALVE, Profile(echo=True))
    await _to_six(hass, freezer)
    await _advance(hass, freezer, timedelta(seconds=2))
    assert valves.tenths(VALVE) == 180

    await _advance(hass, freezer, REFRESH_INTERVAL)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.0, 21.0]
    assert [d["reason"] for d in _data(hub, "command")] == ["transition", "periodic"]
    await _advance(hass, freezer, timedelta(seconds=2))
    assert hub.runtime.override("salon") is None
    assert _data(hub, "manual_change") == []


async def test_no_commands_without_celsius(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.config.units = US_CUSTOMARY_SYSTEM
    _hub, valves = await _setup(hass, freezer)

    await _to_six(hass, freezer)

    assert valves.calls == []


async def test_diagnostics_show_how_valves_react(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, MQTT)

    await _to_six(hass, freezer)
    await _advance(hass, freezer, timedelta(seconds=10))

    assert hub.rooms["salon"].actuators[VALVE].as_dict() == {
        "target": 210,
        "attempt": 0,
        "verifying": False,
        "gave_up_at": None,
        "sent": 1,
        "confirmed": 1,
        "failed": 0,
        "latencies_s": [10.0],
        "last_error": None,
        "last_skip": None,
    }


async def test_a_valve_that_leaves_before_the_command_is_not_commanded(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, valves = await _setup(hass, freezer)
    freezer.move_to("2027-01-04T05:00:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    valves.go_away(VALVE)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.calls == []
    assert hub.rooms["salon"].actuators[VALVE].stats.last_skip == "unavailable"


async def test_a_valve_that_leaves_while_unconfirmed_is_set_when_it_returns(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, SILENT)
    await _to_six(hass, freezer)

    valves.go_away(VALVE)
    await _advance(hass, freezer, timedelta(seconds=30))
    assert len(valves.calls) == 1

    valves.set_profile(VALVE, ZHA)
    valves.come_back(VALVE)
    await _advance(hass, freezer, COMMAND_SETTLE)

    assert valves.sent_to(VALVE) == [21.0, 21.0]
    assert valves.tenths(VALVE) == 210


async def _hang_at_six(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> tuple[TermoplanHub, FakeValves]:
    hub, valves = await _setup(hass, freezer)
    valves.set_profile(VALVE, HANGING)
    freezer.move_to("2027-01-04T05:00:00+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    await _advance(hass, freezer, COMMAND_SETTLE, wait_for_calls=False)
    return hub, valves


async def test_a_call_that_never_returns_times_out(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, _valves = await _hang_at_six(hass, freezer)

    await _advance(hass, freezer, COMMAND_TIMEOUT, wait_for_calls=False)

    assert hub.rooms["salon"].actuators[VALVE].stats.last_error == "TimeoutError: "


async def test_unloading_cancels_calls_under_way(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hub, _valves = await _hang_at_six(hass, freezer)
    tasks = set(hub.rooms["salon"].actuators[VALVE]._tasks)
    assert len(tasks) == 1

    assert await hass.config_entries.async_unload(entry_of(hass).entry_id)
    await hass.async_block_till_done()

    assert all(task.cancelled() for task in tasks)


async def test_a_reload_after_start_does_not_wait_again(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _hub, valves = await _setup(hass, freezer)
    valves.turn(VALVE, 200)

    await hass.config_entries.async_reload(entry_of(hass).entry_id)
    await hass.async_block_till_done()
    await _advance(hass, freezer, REFRESH_INTERVAL)

    # The override survives the reload; after it the plan applies without a new start-up wait.
    assert valves.calls == []
    await _to_six(hass, freezer)
    assert valves.sent_to(VALVE) == [21.0]


async def test_without_state_reports_the_verification_still_confirms(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    """An actuator on its own: nothing forwards state changes, so the timer must confirm."""
    freezer.move_to(START)
    valves = FakeValves(hass)
    valves.add(VALVE)
    outcomes: list[Outcome] = []
    valve = Actuator(
        hass,
        VALVE,
        on_sent=lambda *_: None,
        on_outcome=lambda _entity, outcome, _failures: outcomes.append(outcome),
    )

    valve.async_set_target(210, "test")
    await _advance(hass, freezer, COMMAND_SETTLE)
    await _advance(hass, freezer, timedelta(seconds=30))

    assert outcomes == [Outcome.CONFIRMED]
    valve.async_stop()
