"""`termoplan/history` against the real recorder (in-memory SQLite in tests)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import json
import time
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant.components.recorder.common import async_wait_recording_done
from pytest_homeassistant.typing import WebSocketGenerator

from custom_components.termoplan.const import DOMAIN
from tests.integration.common import CONFIG, SALON, setup_termoplan, week

T0 = datetime(2027, 1, 4, 4, 0, tzinfo=UTC)  # Monday 05:00 Warsaw
SENSOR = "sensor.salon_temperature"
HISTORY_CONFIG = {
    DOMAIN: {
        "outdoor_temperature": "sensor.outside",
        "rooms": {
            "salon": {"name": "Salon", "climate": SALON, "temperature": SENSOR},
            "sypialnia": CONFIG[DOMAIN]["rooms"]["sypialnia"],
        },
    }
}


def _ms(at: datetime) -> int:
    return round(at.timestamp() * 1000)


def _climate(hass: HomeAssistant, setpoint: float | None, action: str, current: float) -> None:
    attributes: dict[str, Any] = {"current_temperature": current, "hvac_action": action}
    if setpoint is not None:
        attributes["temperature"] = setpoint
    hass.states.async_set(SALON, "heat", attributes)


async def _record(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
    """One hour of Salon: heating from 05:00 to 05:20, a manual change at 05:30.

    The termoplan setup and the WebSocket client must exist before time moves on: access
    tokens expire after 30 minutes.
    """
    hub = hass.data["termoplan"]
    hub.async_set_schedule("salon", week(), base_rev=0, user_id=None)
    _climate(hass, 18, "heating", 17.5)
    hass.states.async_set(SENSOR, "17.6")
    hass.states.async_set("sensor.outside", "-2.0")
    readings = {40: "unavailable", 45: "not a number"}
    for minute in range(5, 61, 5):
        freezer.move_to(T0 + timedelta(minutes=minute))
        hass.states.async_set(SENSOR, readings.get(minute, str(17.6 + minute / 100)))
        if minute == 20:
            _climate(hass, 18, "idle", 18.2)
        if minute == 30:
            _climate(hass, 21.5, "heating", 18.3)
    await async_wait_recording_done(hass)


async def _history(client: Any, **request: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": "termoplan/history", **request})
    return dict(await client.receive_json())


@pytest.mark.freeze_time(T0)
async def test_history_of_a_room(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    await setup_termoplan(hass, HISTORY_CONFIG)
    client = await hass_ws_client(hass)
    await _record(hass, freezer)

    reply = await _history(
        client,
        start=T0.isoformat(),
        end=(T0 + timedelta(hours=3)).isoformat(),
        rooms=["salon"],
        measured_points=500,
    )

    result = reply["result"]
    assert (result["start"], result["end"]) == (_ms(T0), _ms(T0 + timedelta(hours=3)))
    assert result["now"] == _ms(T0 + timedelta(hours=1))
    salon = result["rooms"]["salon"]
    assert salon["measured"][0] == [_ms(T0), 176]
    # 13 readings every five minutes; the unavailable and the unreadable one form one gap.
    assert len(salon["measured"]) == 12
    assert salon["measured"][8] == [_ms(T0 + timedelta(minutes=40)), None]
    assert [m[0] for m in salon["measured"]][-3:] == [
        _ms(T0 + timedelta(minutes=50)),
        _ms(T0 + timedelta(minutes=55)),
        _ms(T0 + timedelta(minutes=60)),
    ]
    assert salon["setpoint"] == [[_ms(T0), 180], [_ms(T0 + timedelta(minutes=30)), 215]]
    assert salon["heating"] == [
        [_ms(T0), _ms(T0 + timedelta(minutes=20))],
        [_ms(T0 + timedelta(minutes=30)), _ms(T0 + timedelta(hours=1))],
    ]
    # The plan covers the whole range, also the two hours that have not happened yet.
    assert salon["plan"] == [
        [_ms(T0), _ms(T0 + timedelta(hours=1)), 180],
        [_ms(T0 + timedelta(hours=1)), _ms(T0 + timedelta(hours=3)), 210],
    ]
    # 20.0 -> 18.0 matches the plan; 18.0 -> 21.5 overrides it until the plan changes at 06:00.
    assert [e["type"] for e in salon["events"]] == [
        "schedule_changed",
        "manual_change",
        "manual_change",
        "override_ended",
    ]
    assert result["outdoor"] == [[_ms(T0), -20]]
    assert list(result["rooms"]) == ["salon"]


@pytest.mark.freeze_time(T0)
async def test_measured_points_are_optional_and_downsampled(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    await setup_termoplan(hass, HISTORY_CONFIG)
    client = await hass_ws_client(hass)
    await _record(hass, freezer)
    request = {"start": T0.isoformat(), "end": (T0 + timedelta(hours=1)).isoformat()}

    without = (await _history(client, **request))["result"]
    few = (await _history(client, **request, measured_points=4))["result"]

    assert without["rooms"]["salon"]["measured"] == []
    assert without["outdoor"] is None
    assert sorted(without["rooms"]) == ["salon", "sypialnia"]
    # Each run between gaps keeps at least three points; the gap itself is kept.
    measured = few["rooms"]["salon"]["measured"]
    assert len(measured) < 12
    assert [_ms(T0 + timedelta(minutes=40)), None] in measured


@pytest.mark.freeze_time(T0)
async def test_the_future_has_only_a_plan(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    await setup_termoplan(hass, HISTORY_CONFIG)
    client = await hass_ws_client(hass)
    await _record(hass, freezer)
    tomorrow = T0 + timedelta(days=1)

    salon = (
        await _history(
            client,
            start=tomorrow.isoformat(),
            end=(tomorrow + timedelta(hours=2)).isoformat(),
            measured_points=100,
        )
    )["result"]["rooms"]["salon"]

    assert (salon["measured"], salon["setpoint"], salon["heating"]) == ([], [], [])
    assert salon["plan"] == [
        [_ms(tomorrow), _ms(tomorrow + timedelta(hours=1)), 180],
        [_ms(tomorrow + timedelta(hours=1)), _ms(tomorrow + timedelta(hours=2)), 210],
    ]


@pytest.mark.freeze_time(T0)
async def test_heating_entity_and_unset_setpoints(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    config = {
        DOMAIN: {"rooms": {"salon": {"name": "Salon", "climate": SALON, "heating": "switch.salon"}}}
    }
    await setup_termoplan(hass, config)
    client = await hass_ws_client(hass)
    hass.states.async_set("switch.salon", "on")
    _climate(hass, None, "heating", 18.0)
    freezer.move_to(T0 + timedelta(minutes=10))
    hass.states.async_set("switch.salon", "off")
    hass.states.async_set(SALON, "unavailable")
    await async_wait_recording_done(hass)

    salon = (
        await _history(
            client,
            start=T0.isoformat(),
            end=(T0 + timedelta(hours=1)).isoformat(),
            measured_points=50,
        )
    )["result"]["rooms"]["salon"]

    assert salon["heating"] == [[_ms(T0), _ms(T0 + timedelta(minutes=10))]]
    assert salon["setpoint"] == [[_ms(T0), None]]
    assert salon["measured"] == [[_ms(T0), 180], [_ms(T0 + timedelta(minutes=10)), None]]


@pytest.mark.parametrize(
    ("request_fields", "code"),
    [
        pytest.param(
            {"start": "yesterday", "end": "2027-01-04T05:00:00+00:00"},
            "invalid_range",
            id="bad-start",
        ),
        pytest.param(
            {"start": "2027-01-04T05:00:00", "end": "2027-01-04T06:00:00"},
            "invalid_range",
            id="naive",
        ),
        pytest.param(
            {"start": "2027-01-04T06:00:00+00:00", "end": "2027-01-04T05:00:00+00:00"},
            "invalid_range",
            id="reversed",
        ),
        pytest.param(
            {"start": "2027-01-01T00:00:00+00:00", "end": "2027-01-09T00:00:01+00:00"},
            "invalid_range",
            id="too-long",
        ),
        pytest.param(
            {
                "start": "2027-01-04T05:00:00+00:00",
                "end": "2027-01-04T06:00:00+00:00",
                "rooms": ["garage"],
            },
            "unknown_room",
            id="room",
        ),
    ],
)
async def test_history_rejects_bad_requests(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    request_fields: dict[str, Any],
    code: str,
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)

    assert (await _history(client, **request_fields))["error"]["code"] == code


@pytest.mark.freeze_time(T0 - timedelta(days=7))
async def test_a_busy_week_is_fast_and_small(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Seven days, two rooms, a state change every 10 minutes on every entity."""
    start = T0 - timedelta(days=7)
    hub = await setup_termoplan(hass, HISTORY_CONFIG)
    client = await hass_ws_client(hass)
    hub.async_set_schedule("salon", week(), base_rev=0, user_id=None)
    for step in range(7 * 24 * 6):
        freezer.move_to(start + timedelta(minutes=10 * step))
        _climate(hass, 18 + (step // 36) % 4, "heating" if step % 3 else "idle", 18 + step % 7 / 10)
        hass.states.async_set(SENSOR, str(18 + step % 13 / 10))
        hass.states.async_set("sensor.outside", str(step % 50 / 10))
    await async_wait_recording_done(hass)

    began = time.perf_counter()
    reply = await _history(client, start=start.isoformat(), end=T0.isoformat(), measured_points=800)
    elapsed = time.perf_counter() - began

    assert reply["success"] is True
    assert len(reply["result"]["rooms"]["salon"]["measured"]) == 800
    assert elapsed < 0.5
    assert len(json.dumps(reply)) < 100_000
