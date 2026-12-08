"""The WebSocket API used by the cards."""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant.typing import WebSocketGenerator

from custom_components.termoplan.const import API_VERSION, DOMAIN

from .common import CONFIG, START, VERSION, setup_termoplan, week, week_json


@pytest.mark.freeze_time(START)
async def test_info_describes_rooms_and_permissions(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "termoplan/info"})
    result = (await client.receive_json())["result"]

    assert result["api_version"] == API_VERSION
    assert result["version"] == VERSION
    assert result["can_edit"] is True
    assert result["observation_only"] is True
    assert result["time_zone"] == "Europe/Warsaw"
    assert result["rooms"][0] == {
        "key": "salon",
        "name": "Salon",
        "color": "blue",
        "climate": ["climate.salon"],
        "temperature": None,
        "heating": None,
    }


@pytest.mark.freeze_time(START)
async def test_subscribe_sends_state_then_changes(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "termoplan/subscribe"})
    assert (await client.receive_json())["success"] is True
    initial = (await client.receive_json())["event"]
    assert initial["type"] == "config"
    assert initial["info"]["can_edit"] is True
    assert initial["rooms"]["salon"]["schedule"] is None

    await client.send_json_auto_id(
        {"type": "termoplan/schedule/set", "room": "salon", "week": week_json(), "base_rev": 0}
    )
    messages = [await client.receive_json() for _ in range(4)]

    # The change is logged, applied (planned value changes) and pushed before the reply.
    assert [m["event"]["type"] for m in messages[:3]] == ["event", "event", "room"]
    assert [m["event"]["event"]["type"] for m in messages[:2]] == [
        "schedule_changed",
        "would_command",
    ]
    room = messages[2]["event"]["room"]
    assert room["schedule"] == {"rev": 1, "week": week_json()}
    assert room["planned"] == 180
    assert room["next"] == {"at": "2027-01-04T05:00:00+00:00", "tenths": 210}
    assert messages[3]["result"] == {"rev": 1}


@pytest.mark.freeze_time(START)
async def test_set_schedule_detects_conflicts(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)
    message = {"type": "termoplan/schedule/set", "room": "salon", "week": week_json()}

    await client.send_json_auto_id({**message, "base_rev": 0})
    first = await client.receive_json()
    await client.send_json_auto_id({**message, "base_rev": 0})
    second = await client.receive_json()

    assert first["result"] == {"rev": 1}
    assert second["error"] == {
        "code": "revision_conflict",
        "message": "Current revision is 1",
    }


@pytest.mark.parametrize(
    ("message", "code"),
    [
        pytest.param({"room": "garage", "week": week_json()}, "unknown_room", id="room"),
        pytest.param({"room": "salon", "week": {"mon": []}}, "invalid_schedule", id="week"),
    ],
)
async def test_set_schedule_rejects_bad_requests(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    message: dict[str, Any],
    code: str,
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "termoplan/schedule/set", "base_rev": 0, **message})

    assert (await client.receive_json())["error"]["code"] == code


async def test_invalid_schedule_error_names_the_problem(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)
    week = week_json()
    week["tue"] = []

    await client.send_json_auto_id(
        {"type": "termoplan/schedule/set", "room": "salon", "week": week, "base_rev": 0}
    )

    assert (await client.receive_json())["error"]["message"] == "empty_day at /tue"


async def test_only_admins_edit_when_configured(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await setup_termoplan(hass, {DOMAIN: {**CONFIG[DOMAIN], "edit_permission": "admins"}})
    admin = await hass_ws_client(hass)
    user = await hass_ws_client(hass, hass_read_only_access_token)
    message = {"type": "termoplan/schedule/set", "room": "salon", "week": week_json()}

    await user.send_json_auto_id({"type": "termoplan/info"})
    assert (await user.receive_json())["result"]["can_edit"] is False
    await user.send_json_auto_id({**message, "base_rev": 0})
    assert (await user.receive_json())["error"]["code"] == "unauthorized"
    await admin.send_json_auto_id({**message, "base_rev": 0})
    assert (await admin.receive_json())["result"] == {"rev": 1}


async def test_any_user_edits_by_default(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await setup_termoplan(hass)
    user = await hass_ws_client(hass, hass_read_only_access_token)

    await user.send_json_auto_id(
        {"type": "termoplan/schedule/set", "room": "salon", "week": week_json(), "base_rev": 0}
    )

    assert (await user.receive_json())["result"] == {"rev": 1}


@pytest.mark.freeze_time(START)
async def test_events_filter_and_page(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    hub = await setup_termoplan(hass)
    hub.async_set_control("salon", enabled=True, user_id=None)
    hub.async_set_control("sypialnia", enabled=True, user_id=None)
    hub.async_set_control("salon", enabled=False, user_id=None)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "termoplan/events", "room": "salon", "limit": 1})
    newest = (await client.receive_json())["result"]["events"]
    await client.send_json_auto_id(
        {"type": "termoplan/events", "room": "salon", "before_id": newest[0]["id"]}
    )
    older = (await client.receive_json())["result"]["events"]
    await client.send_json_auto_id({"type": "termoplan/events"})
    everything = (await client.receive_json())["result"]["events"]

    assert [e["data"]["enabled"] for e in newest] == [False]
    assert [e["data"]["enabled"] for e in older] == [True]
    assert [e["room"] for e in everything] == ["salon", "sypialnia", "salon"]
    assert everything[0]["at"] == "2027-01-04T04:00:00+00:00"


async def test_history_needs_the_recorder(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    await setup_termoplan(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id(
        {
            "type": "termoplan/history",
            "start": "2027-01-04T05:00:00+00:00",
            "end": "2027-01-04T06:00:00+00:00",
        }
    )

    assert (await client.receive_json())["error"]["code"] == "recorder_unavailable"


@pytest.mark.freeze_time(START)
async def test_autosaves_of_one_edit_log_one_event(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    for rev in range(3):
        hub.async_set_schedule("salon", week([(0, 200 + rev)]), base_rev=rev, user_id="u")

    assert [e.type.value for e in hub.runtime.events()].count("schedule_changed") == 1
