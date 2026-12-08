"""Shaping recorded history for the charts: downsampling, steps, intervals, the past plan.

Times are epoch milliseconds (what the cards use); values are tenths.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from .schedule import Week
from .timeline import plan_segments

type Sample = tuple[int, int]
"""A measurement: (epoch ms, tenths)."""

type Reading = tuple[int, int | None]
"""A measurement, or `None` from an instant at which the sensor became unavailable."""

type Step = tuple[int, int | None]
"""A step of a setpoint: from this instant the value is `tenths`, or unknown (`None`)."""

type Interval = tuple[int, int]
"""A half-open interval [start, end) in epoch ms."""

type PlanSegment = tuple[int, int, int | None]
"""[start, end) and the planned value, `None` where no plan existed yet."""

MIN_POINTS = 3


def lttb(points: Sequence[Sample], threshold: int) -> list[Sample]:
    """Downsample with Largest-Triangle-Three-Buckets, keeping the first and last points.

    LTTB keeps the points that shape the curve (peaks, troughs, turns), so a temperature line
    of a week looks the same with a few hundred points as with tens of thousands.

    Raises:
        ValueError: ``threshold`` is below 3.
    """
    if threshold < MIN_POINTS:
        raise ValueError(f"threshold must be at least {MIN_POINTS}, got {threshold}")
    if len(points) <= threshold:
        return list(points)
    sampled = [points[0]]
    bucket = (len(points) - 2) / (threshold - 2)
    chosen = 0
    for i in range(threshold - 2):
        start = int(i * bucket) + 1
        end = int((i + 1) * bucket) + 1
        # The next bucket's average is the third corner of the triangles.
        following = points[end : min(int((i + 2) * bucket) + 1, len(points))] or points[-1:]
        avg_t = sum(p[0] for p in following) / len(following)
        avg_v = sum(p[1] for p in following) / len(following)
        a_t, a_v = points[chosen]
        best, best_area = start, -1.0
        for j in range(start, end):
            t, v = points[j]
            area = abs((a_t - avg_t) * (v - a_v) - (a_t - t) * (avg_v - a_v))
            if area > best_area:
                best, best_area = j, area
        sampled.append(points[best])
        chosen = best
    sampled.append(points[-1])
    return sampled


def lttb_with_gaps(readings: Sequence[Reading], threshold: int) -> list[Reading]:
    """Downsample readings that contain gaps (``None``), keeping every gap.

    Each run between gaps gets a share of ``threshold`` proportional to its length, at least
    three points (or all it has). Repeated gaps collapse into one.

    Raises:
        ValueError: ``threshold`` is below 3.
    """
    if threshold < MIN_POINTS:
        raise ValueError(f"threshold must be at least {MIN_POINTS}, got {threshold}")
    runs: list[list[Sample]] = [[]]
    gaps: list[int] = []
    for at, value in readings:
        if value is None:
            if runs[-1]:
                gaps.append(at)
                runs.append([])
        else:
            runs[-1].append((at, value))
    total = sum(len(run) for run in runs) or 1
    result: list[Reading] = []
    for index, run in enumerate(runs):
        share = max(MIN_POINTS, round(threshold * len(run) / total))
        result.extend(lttb(run, share))
        if index < len(gaps):
            result.append((gaps[index], None))
    return result


def steps(changes: Iterable[Step]) -> list[Step]:
    """Keep only the steps where the value changes; of changes at one instant the last wins."""
    result: list[Step] = []
    for at, value in changes:
        if result and result[-1][0] == at:
            result.pop()
        if result and result[-1][1] == value:
            continue
        result.append((at, value))
    return result


def intervals(changes: Iterable[tuple[int, bool]], start: int, end: int) -> list[Interval]:
    """Intervals within [start, end) where a step signal is on.

    ``changes`` are (instant, on) in time order; a change before ``start`` sets the initial
    state.
    """
    result: list[Interval] = []
    since: int | None = None
    for at, on in changes:
        at = min(max(at, start), end)  # noqa: PLW2901 - clamp in place
        if on and since is None:
            since = at
        elif not on and since is not None:
            if at > since:
                result.append((since, at))
            since = None
    if since is not None and end > since:
        result.append((since, end))
    return result


def union(groups: Iterable[Iterable[Interval]]) -> list[Interval]:
    """Merge intervals from several sources into sorted, non-overlapping ones."""
    merged: list[Interval] = []
    for begin, finish in sorted(i for group in groups for i in group):
        if merged and begin <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], finish))
        else:
            merged.append((begin, finish))
    return merged


def plan_history(
    revisions: Sequence[tuple[datetime, Week]], start: datetime, end: datetime, tz: ZoneInfo
) -> list[PlanSegment]:
    """The plan in force over [start, end), each part from the revision valid then.

    ``revisions`` are (valid_from, week) in time order. Before the first revision there was no
    plan; that part is reported with the value ``None``.
    """
    pieces: list[PlanSegment] = []
    if end <= start:
        return pieces
    first = revisions[0][0] if revisions else end
    if start < first:
        pieces.append((_ms(start), _ms(min(first, end)), None))
    for index, (valid_from, week) in enumerate(revisions):
        until = revisions[index + 1][0] if index + 1 < len(revisions) else end
        piece_start, piece_end = max(start, valid_from), min(end, until)
        pieces.extend(
            (_ms(s.start), _ms(s.end), s.tenths)
            for s in plan_segments(week, piece_start, piece_end, tz)
        )
    merged: list[PlanSegment] = []
    for piece in pieces:
        if merged and merged[-1][2] == piece[2] and merged[-1][1] == piece[0]:
            merged[-1] = (merged[-1][0], piece[1], piece[2])
        else:
            merged.append(piece)
    return merged


def _ms(at: datetime) -> int:
    return round(at.astimezone(UTC).timestamp() * 1000)
