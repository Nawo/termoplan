"""WebSocket API used by the cards (described in ``spec/api.md``)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.util import dt as dt_util
import probatio

from .const import DOMAIN
from .history import async_history
from .hub import DATA_HUB, TermoplanHub
from .model.schedule import ScheduleError, parse_week
from .storage import RevisionConflictError

ERR_UNKNOWN_ROOM = "unknown_room"
ERR_UNAUTHORIZED = "unauthorized"
ERR_REVISION_CONFLICT = "revision_conflict"
ERR_INVALID_SCHEDULE = "invalid_schedule"
ERR_INVALID_RANGE = "invalid_range"
ERR_RECORDER_UNAVAILABLE = "recorder_unavailable"
MAX_HISTORY_RANGE = timedelta(days=8)
MAX_MEASURED_POINTS = 2000


@callback
def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register the commands once per Home Assistant run."""
    websocket_api.async_register_command(hass, websocket_info)
    websocket_api.async_register_command(hass, websocket_subscribe)
    websocket_api.async_register_command(hass, websocket_set_schedule)
    websocket_api.async_register_command(hass, websocket_set_control)
    websocket_api.async_register_command(hass, websocket_events)
    websocket_api.async_register_command(hass, websocket_history)


@websocket_api.websocket_command({probatio.Required("type"): f"{DOMAIN}/info"})
@callback
def websocket_info(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the configuration, the versions and what the user may do."""
    hub = hass.data[DATA_HUB]
    connection.send_result(msg["id"], _info(hub, connection))


@websocket_api.websocket_command({probatio.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def websocket_subscribe(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Send the full state, then every change of rooms, configuration and events."""
    hub = hass.data[DATA_HUB]
    msg_id: int = msg["id"]

    @callback
    def forward(message: dict[str, Any]) -> None:
        if message["type"] == "config":
            message = {**message, "info": _info(hub, connection)}
        connection.send_message(websocket_api.event_message(msg_id, message))

    connection.subscriptions[msg_id] = hub.async_subscribe(forward)
    connection.send_result(msg_id)
    forward({"type": "config", **hub.snapshot()})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): f"{DOMAIN}/schedule/set",
        probatio.Required("room"): str,
        probatio.Required("week"): dict,
        probatio.Required("base_rev"): probatio.All(int, probatio.Range(min=0)),
    }
)
@callback
def websocket_set_schedule(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Save a room's schedule if the client edited the current revision."""
    hub = hass.data[DATA_HUB]
    if not hub.can_edit(connection.user):
        connection.send_error(msg["id"], ERR_UNAUTHORIZED, "Only administrators may edit plans")
        return
    if msg["room"] not in hub.rooms:
        connection.send_error(msg["id"], ERR_UNKNOWN_ROOM, f"Unknown room {msg['room']}")
        return
    try:
        week = parse_week(msg["week"])
    except ScheduleError as err:
        connection.send_error(msg["id"], ERR_INVALID_SCHEDULE, f"{err.code.value} at {err.path}")
        return
    try:
        revision = hub.async_set_schedule(
            msg["room"], week, base_rev=msg["base_rev"], user_id=connection.user.id
        )
    except RevisionConflictError as err:
        connection.send_error(
            msg["id"], ERR_REVISION_CONFLICT, f"Current revision is {err.current}"
        )
        return
    connection.send_result(msg["id"], {"rev": revision.rev})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): f"{DOMAIN}/control/set",
        probatio.Required("room"): str,
        probatio.Required("enabled"): bool,
    }
)
@callback
def websocket_set_control(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Switch a room's control on or off, like its Control switch entity.

    Allowed when the user may edit plans and may control the room's switch entity.
    """
    hub = hass.data[DATA_HUB]
    if msg["room"] not in hub.rooms:
        connection.send_error(msg["id"], ERR_UNKNOWN_ROOM, f"Unknown room {msg['room']}")
        return
    if not hub.can_control(connection.user, msg["room"]):
        connection.send_error(msg["id"], ERR_UNAUTHORIZED, "This user may not switch the control")
        return
    hub.async_set_control(msg["room"], enabled=msg["enabled"], user_id=connection.user.id)
    connection.send_result(msg["id"], {"control": msg["enabled"]})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): f"{DOMAIN}/events",
        probatio.Optional("room"): str,
        probatio.Optional("before_id"): probatio.All(int, probatio.Range(min=1)),
        probatio.Optional("limit", default=200): probatio.All(int, probatio.Range(min=1, max=1000)),
    }
)
@callback
def websocket_events(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return logged events, newest first."""
    hub = hass.data[DATA_HUB]
    events = hub.runtime.events(
        room=msg.get("room"), before_id=msg.get("before_id"), limit=msg["limit"]
    )
    connection.send_result(msg["id"], {"events": [event.as_dict() for event in events]})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): f"{DOMAIN}/history",
        probatio.Required("start"): str,
        probatio.Required("end"): str,
        probatio.Optional("rooms"): [str],
        probatio.Optional("measured_points", default=0): probatio.All(
            int, probatio.Range(min=0, max=MAX_MEASURED_POINTS)
        ),
    }
)
@websocket_api.async_response
async def websocket_history(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the history of rooms over a range of at most eight days (see spec/api.md)."""
    hub = hass.data[DATA_HUB]
    start = dt_util.parse_datetime(msg["start"])
    end = dt_util.parse_datetime(msg["end"])
    if (
        start is None
        or end is None
        or start.tzinfo is None
        or end.tzinfo is None
        or not start < end <= start + MAX_HISTORY_RANGE
    ):
        connection.send_error(
            msg["id"],
            ERR_INVALID_RANGE,
            "start and end must be ISO times with an offset, <= 8 days",
        )
        return
    keys: list[str] = msg.get("rooms", [room.key for room in hub.config.rooms])
    rooms = [hub.config.room(key) for key in keys]
    missing = [key for key, room in zip(keys, rooms, strict=True) if room is None]
    if missing:
        connection.send_error(msg["id"], ERR_UNKNOWN_ROOM, f"Unknown room {missing[0]}")
        return
    if "recorder" not in hass.config.components:
        connection.send_error(msg["id"], ERR_RECORDER_UNAVAILABLE, "The recorder is not running")
        return
    result = await async_history(
        hass,
        hub,
        [r for r in rooms if r is not None],
        start=start,
        end=end,
        measured_points=msg["measured_points"],
    )
    connection.send_result(msg["id"], result)


def _info(hub: TermoplanHub, connection: websocket_api.ActiveConnection) -> dict[str, Any]:
    return {
        **hub.config_dict(),
        "version": hub.version,
        "can_edit": hub.can_edit(connection.user),
        # Rooms whose control this user may switch; absent from integrations before 1.1.0.
        "can_control": [room for room in hub.rooms if hub.can_control(connection.user, room)],
    }
