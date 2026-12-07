"""WebSocket API used by the cards (described in ``spec/api.md``)."""

from __future__ import annotations

from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
import probatio

from .const import DOMAIN
from .hub import DATA_HUB, TermoplanHub
from .model.schedule import ScheduleError, parse_week
from .storage import RevisionConflictError

ERR_UNKNOWN_ROOM = "unknown_room"
ERR_UNAUTHORIZED = "unauthorized"
ERR_REVISION_CONFLICT = "revision_conflict"
ERR_INVALID_SCHEDULE = "invalid_schedule"


@callback
def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register the commands once per Home Assistant run."""
    websocket_api.async_register_command(hass, websocket_info)
    websocket_api.async_register_command(hass, websocket_subscribe)
    websocket_api.async_register_command(hass, websocket_set_schedule)
    websocket_api.async_register_command(hass, websocket_events)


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


def _info(hub: TermoplanHub, connection: websocket_api.ActiveConnection) -> dict[str, Any]:
    return {
        **hub.config_dict(),
        "version": hub.version,
        "can_edit": hub.can_edit(connection.user),
    }
