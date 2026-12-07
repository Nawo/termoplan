"""Mapping between local wall-clock time and UTC instants (``spec/schedule.md``)."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .schedule import MINUTES_PER_DAY


def require_aware(at: datetime) -> None:
    """Reject naive datetimes, which Python would silently read as the host's local time.

    Raises:
        ValueError: ``at`` has no time zone.
    """
    if at.tzinfo is None:
        raise ValueError("expected a timezone-aware datetime")


def wall_time(at: datetime, tz: ZoneInfo) -> datetime:
    """Return the naive local date and time shown by a clock in ``tz`` at instant ``at``."""
    require_aware(at)
    return at.astimezone(tz).replace(tzinfo=None, fold=0)


def local_to_utc(day: date, minute: int, tz: ZoneInfo) -> datetime:
    """Return the earliest instant whose wall time in ``tz`` is at or after ``day`` + ``minute``.

    A wall time that occurs twice maps to its first occurrence; one that does not exist maps to
    the end of the gap.

    Raises:
        ValueError: ``minute`` is outside 0-1439.
    """
    if not 0 <= minute < MINUTES_PER_DAY:
        raise ValueError(f"minute must be in 0..{MINUTES_PER_DAY - 1}, got {minute}")
    wall = datetime.combine(day, time()) + timedelta(minutes=minute)
    # zoneinfo resolves an ambiguous wall time with fold=0 to the first occurrence and fold=1 to
    # the second; for a wall time inside a gap it returns instants that do not round-trip.
    resolved = [
        candidate.astimezone(UTC)
        for candidate in (wall.replace(tzinfo=tz, fold=0), wall.replace(tzinfo=tz, fold=1))
    ]
    existing = [instant for instant in resolved if wall_time(instant, tz) == wall]
    if existing:
        return min(existing)
    return _end_of_gap(wall, min(resolved), max(resolved), tz)


def _end_of_gap(wall: datetime, before: datetime, after: datetime, tz: ZoneInfo) -> datetime:
    """Binary-search whole seconds for the first instant whose wall time reaches ``wall``.

    Invariant: the wall time at ``low`` is before ``wall``, at ``high`` it is not.
    """
    low = int(before.timestamp())
    high = int(after.timestamp())
    while high - low > 1:
        middle = (low + high) // 2
        if wall_time(datetime.fromtimestamp(middle, UTC), tz) >= wall:
            high = middle
        else:
            low = middle
    return datetime.fromtimestamp(high, UTC)
