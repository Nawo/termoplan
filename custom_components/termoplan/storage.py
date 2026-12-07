"""Persistent state: schedules with revision history, and runtime state with the event log.

Schedules are edited in the cards, not in YAML, so they live in ``.storage``. Every save creates
a revision with the instant it took effect; the history view draws past days with the plan that
was in force then, not with today's plan.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
import logging
from typing import Any, TypedDict

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DOMAIN,
    EVENT_KEEP,
    EVENT_MAX,
    ORPHAN_KEEP,
    REVISION_COALESCE,
    REVISION_KEEP,
    REVISION_MAX,
    EventType,
)
from .model.schedule import ScheduleError, Week, WeekJson, dump_week, parse_week

_LOGGER = logging.getLogger(__name__)

SCHEDULES_VERSION = 1
RUNTIME_VERSION = 1
SAVE_DELAY_S = 1


class RevisionConflictError(Exception):
    """The client edited an older revision than the stored one."""

    def __init__(self, current: int) -> None:
        """Remember the current revision for the error reply."""
        super().__init__(f"current revision is {current}")
        self.current = current


@dataclass(frozen=True, slots=True)
class Revision:
    """A schedule version. ``rev`` increases with every save of the room."""

    rev: int
    valid_from: datetime
    user_id: str | None
    week: Week


@dataclass(frozen=True, slots=True)
class Override:
    """A manual setpoint change; it lasts until the plan's next real change after ``since``."""

    since: datetime
    entity_id: str
    tenths: int


@dataclass(frozen=True, slots=True)
class Event:
    """One entry of the event log."""

    id: int
    at: datetime
    room: str | None
    type: EventType
    data: dict[str, Any]

    def as_dict(self) -> dict[str, Any]:
        """Serialise for storage and the WebSocket API."""
        return {
            "id": self.id,
            "at": self.at.isoformat(),
            "room": self.room,
            "type": self.type.value,
            "data": self.data,
        }


class _RevisionData(TypedDict):
    rev: int
    valid_from: str
    user_id: str | None
    week: WeekJson


class _RoomSchedulesData(TypedDict):
    revisions: list[_RevisionData]
    orphaned_at: str | None


class _SchedulesData(TypedDict):
    rooms: dict[str, _RoomSchedulesData]


class _OverrideData(TypedDict):
    since: str
    entity_id: str
    tenths: int


class _RoomRuntimeData(TypedDict):
    control: bool
    override: _OverrideData | None


class _EventData(TypedDict):
    id: int
    at: str
    room: str | None
    type: str
    data: dict[str, Any]


class _RuntimeData(TypedDict):
    rooms: dict[str, _RoomRuntimeData]
    events: list[_EventData]
    next_event_id: int


@dataclass(slots=True)
class _RoomSchedules:
    revisions: list[Revision] = field(default_factory=list)
    orphaned_at: datetime | None = None


class ScheduleStore:
    """Schedules of all rooms, including rooms removed from YAML for ``ORPHAN_KEEP``."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Create the store; call ``async_load`` before use."""
        self._store: Store[_SchedulesData] = Store(
            hass, SCHEDULES_VERSION, f"{DOMAIN}.schedules", atomic_writes=True
        )
        self._rooms: dict[str, _RoomSchedules] = {}

    async def async_load(self) -> None:
        """Read stored schedules, skipping (and logging) any revision that no longer parses."""
        data = await self._store.async_load()
        for key, room in (data or {"rooms": {}})["rooms"].items():
            revisions: list[Revision] = []
            for raw in room["revisions"]:
                try:
                    week = parse_week(raw["week"])
                except ScheduleError as err:
                    # The error names the field; a traceback would add nothing.
                    _LOGGER.error(  # noqa: TRY400
                        "Dropping unreadable revision %s of room %s: %s", raw["rev"], key, err
                    )
                    continue
                revisions.append(
                    Revision(
                        raw["rev"],
                        dt_util.parse_datetime(raw["valid_from"], raise_on_error=True),
                        raw["user_id"],
                        week,
                    )
                )
            orphaned = room["orphaned_at"]
            self._rooms[key] = _RoomSchedules(
                revisions,
                None if orphaned is None else dt_util.parse_datetime(orphaned, raise_on_error=True),
            )

    def current(self, room: str) -> Revision | None:
        """Return the revision in force now, or ``None`` if the room has no schedule yet."""
        found = self._rooms.get(room)
        return found.revisions[-1] if found and found.revisions else None

    def revisions(self, room: str) -> tuple[Revision, ...]:
        """Return the kept revisions of a room, oldest first."""
        found = self._rooms.get(room)
        return tuple(found.revisions) if found else ()

    def save(
        self, room: str, week: Week, *, base_rev: int, user_id: str | None, now: datetime
    ) -> Revision:
        """Store a new schedule for ``room`` if the client edited the current revision.

        ``base_rev`` is 0 when the client saw no schedule.

        Raises:
            RevisionConflictError: Someone saved in between.
        """
        entry = self._rooms.setdefault(room, _RoomSchedules())
        latest = entry.revisions[-1] if entry.revisions else None
        current_rev = latest.rev if latest else 0
        if base_rev != current_rev:
            raise RevisionConflictError(current_rev)
        if (
            latest is not None
            and latest.user_id == user_id
            and now - latest.valid_from < REVISION_COALESCE
        ):
            # Autosave while editing: keep one revision per editing burst.
            revision = Revision(current_rev + 1, latest.valid_from, user_id, week)
            entry.revisions[-1] = revision
        else:
            revision = Revision(current_rev + 1, now, user_id, week)
            entry.revisions.append(revision)
        _prune(entry.revisions, now)
        self._schedule_save()
        return revision

    def sync_rooms(self, configured: set[str], now: datetime) -> None:
        """Mark rooms missing from YAML as orphaned and forget them after ``ORPHAN_KEEP``.

        A typo in a room key must not wipe its schedule; restoring the key restores the plan.
        """
        changed = False
        for key, entry in list(self._rooms.items()):
            if key in configured:
                changed |= entry.orphaned_at is not None
                entry.orphaned_at = None
            elif entry.orphaned_at is None:
                entry.orphaned_at = now
                changed = True
            elif now - entry.orphaned_at > ORPHAN_KEEP:
                del self._rooms[key]
                changed = True
        for entry in self._rooms.values():
            changed |= _prune(entry.revisions, now)
        if changed:
            self._schedule_save()

    def orphaned(self) -> dict[str, datetime]:
        """Rooms whose schedules are kept although the room is no longer configured."""
        return {k: e.orphaned_at for k, e in self._rooms.items() if e.orphaned_at is not None}

    def _schedule_save(self) -> None:
        self._store.async_delay_save(self._data_to_save, SAVE_DELAY_S)

    def _data_to_save(self) -> _SchedulesData:
        return {
            "rooms": {
                key: {
                    "revisions": [
                        {
                            "rev": r.rev,
                            "valid_from": r.valid_from.isoformat(),
                            "user_id": r.user_id,
                            "week": dump_week(r.week),
                        }
                        for r in entry.revisions
                    ],
                    "orphaned_at": None
                    if entry.orphaned_at is None
                    else entry.orphaned_at.isoformat(),
                }
                for key, entry in self._rooms.items()
            }
        }


def _prune(revisions: list[Revision], now: datetime) -> bool:
    """Drop revisions not needed to draw the last ``REVISION_KEEP``; return whether any were.

    The newest revision older than the window stays, because it was in force at its start.
    """
    cutoff = now - REVISION_KEEP
    keep_from = 0
    for index, revision in enumerate(revisions):
        if revision.valid_from <= cutoff:
            keep_from = index
    keep_from = max(keep_from, len(revisions) - REVISION_MAX)
    if keep_from == 0:
        return False
    del revisions[:keep_from]
    return True


class RuntimeStore:
    """Control switches, active overrides and the event log."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Create the store; call ``async_load`` before use."""
        self._store: Store[_RuntimeData] = Store(
            hass, RUNTIME_VERSION, f"{DOMAIN}.runtime", atomic_writes=True
        )
        self._control: dict[str, bool] = {}
        self._overrides: dict[str, Override] = {}
        self._events: deque[Event] = deque(maxlen=EVENT_MAX)
        self._next_event_id = 1

    async def async_load(self) -> None:
        """Read the stored runtime state."""
        data = await self._store.async_load()
        if data is None:
            return
        for key, room in data["rooms"].items():
            self._control[key] = room["control"]
            if (override := room["override"]) is not None:
                self._overrides[key] = Override(
                    dt_util.parse_datetime(override["since"], raise_on_error=True),
                    override["entity_id"],
                    override["tenths"],
                )
        for raw in data["events"]:
            self._events.append(
                Event(
                    raw["id"],
                    dt_util.parse_datetime(raw["at"], raise_on_error=True),
                    raw["room"],
                    EventType(raw["type"]),
                    raw["data"],
                )
            )
        self._next_event_id = data["next_event_id"]

    def control(self, room: str) -> bool:
        """Return whether control is switched on for the room (off by default)."""
        return self._control.get(room, False)

    def set_control(self, room: str, *, enabled: bool) -> None:
        """Switch control for a room on or off."""
        self._control[room] = enabled
        self._schedule_save()

    def override(self, room: str) -> Override | None:
        """Return the active manual override of a room."""
        return self._overrides.get(room)

    def set_override(self, room: str, override: Override | None) -> None:
        """Start or end a manual override."""
        if override is None:
            self._overrides.pop(room, None)
        else:
            self._overrides[room] = override
        self._schedule_save()

    def add_event(
        self, event_type: EventType, room: str | None, data: dict[str, Any], now: datetime
    ) -> Event:
        """Append an event; events older than ``EVENT_KEEP`` are dropped."""
        event = Event(self._next_event_id, now, room, event_type, data)
        self._next_event_id += 1
        self._events.append(event)
        while self._events and now - self._events[0].at > EVENT_KEEP:
            self._events.popleft()
        self._schedule_save()
        return event

    def events(
        self, *, room: str | None = None, before_id: int | None = None, limit: int = 200
    ) -> list[Event]:
        """Return events newest first, optionally for one room and older than ``before_id``."""
        result: list[Event] = []
        for event in reversed(self._events):
            if before_id is not None and event.id >= before_id:
                continue
            if room is not None and event.room != room:
                continue
            result.append(event)
            if len(result) == limit:
                break
        return result

    def _schedule_save(self) -> None:
        self._store.async_delay_save(self._data_to_save, SAVE_DELAY_S)

    def _data_to_save(self) -> _RuntimeData:
        rooms: dict[str, _RoomRuntimeData] = {}
        for key in self._control.keys() | self._overrides.keys():
            override = self._overrides.get(key)
            rooms[key] = {
                "control": self._control.get(key, False),
                "override": None
                if override is None
                else {
                    "since": override.since.isoformat(),
                    "entity_id": override.entity_id,
                    "tenths": override.tenths,
                },
            }
        return {
            "rooms": rooms,
            "events": [
                {
                    "id": e.id,
                    "at": e.at.isoformat(),
                    "room": e.room,
                    "type": e.type.value,
                    "data": e.data,
                }
                for e in self._events
            ],
            "next_event_id": self._next_event_id,
        }
