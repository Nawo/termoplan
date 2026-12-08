"""Constants shared by more than one Termoplan module."""

from __future__ import annotations

from datetime import timedelta
from enum import StrEnum
from typing import Final

DOMAIN: Final = "termoplan"
# Bumped on any incompatible change of the WebSocket API; the cards compare it with theirs.
API_VERSION: Final = 1

CONF_CLIMATE: Final = "climate"
CONF_COLOR: Final = "color"
CONF_EDIT_PERMISSION: Final = "edit_permission"
CONF_HEATING: Final = "heating"
CONF_KEY: Final = "key"
CONF_OBSERVATION_ONLY: Final = "observation_only"
CONF_OUTDOOR_TEMPERATURE: Final = "outdoor_temperature"
CONF_ROOMS: Final = "rooms"
CONF_TEMPERATURE: Final = "temperature"

# Named colours the cards know how to render in light and dark themes.
COLOR_NAMES: Final = (
    "red",
    "pink",
    "purple",
    "indigo",
    "blue",
    "cyan",
    "teal",
    "green",
    "lime",
    "amber",
    "orange",
    "brown",
    "grey",
)

# Zigbee devices often report "unavailable" for a while after Home Assistant starts.
STARTUP_GRACE: Final = timedelta(seconds=60)
REFRESH_INTERVAL: Final = timedelta(minutes=5)
# Saves closer together than this by the same user replace the previous revision, so that
# autosave while dragging does not flood the history.
REVISION_COALESCE: Final = timedelta(minutes=2)
REVISION_KEEP: Final = timedelta(days=14)
REVISION_MAX: Final = 200
ORPHAN_KEEP: Final = timedelta(days=30)
EVENT_KEEP: Final = timedelta(days=30)
EVENT_MAX: Final = 5000

# Control (ADR 0007). A new target waits this long before it is sent, so dragging a point in the
# editor or several quick changes send one command.
COMMAND_SETTLE: Final = timedelta(seconds=5)
# After each attempt, wait this long for the device to report the value before trying again;
# after the last one Termoplan gives up and raises a repair.
COMMAND_VERIFY: Final = (timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=5))
COMMAND_TIMEOUT: Final = timedelta(seconds=20)
# A device Termoplan gave up on is tried again after this long, or as soon as it comes back.
COMMAND_HOLD: Final = timedelta(hours=1)
# A target confirmed and then lost again this often within the window (a device that falls back to
# its old value) is given up like a failed one.
COMMAND_REPEATS: Final = 3
# A fuse against a fault that would flood a battery-powered valve with commands.
COMMAND_LIMIT: Final = 20
COMMAND_LIMIT_WINDOW: Final = timedelta(hours=1)

SIGNAL_ROOM_UPDATED: Final = f"{DOMAIN}_room_updated_{{}}"


class EditPermission(StrEnum):
    """Who may change schedules from the cards."""

    ALL_USERS = "all_users"
    ADMINS = "admins"


class EventType(StrEnum):
    """Entries in the event log. The values are part of the WebSocket API."""

    SCHEDULE_CHANGED = "schedule_changed"
    MANUAL_CHANGE = "manual_change"
    WOULD_COMMAND = "would_command"
    COMMAND = "command"
    COMMAND_FAILED = "command_failed"
    OVERRIDE_ENDED = "override_ended"
    CONTROL_CHANGED = "control_changed"
    CONFIG_RELOADED = "config_reloaded"
