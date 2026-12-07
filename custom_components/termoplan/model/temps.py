"""Temperatures as integer tenths of a degree Celsius."""

from __future__ import annotations

import math


def to_tenths(celsius: float) -> int:
    """Convert a temperature to tenths, rounding half up (``spec/schedule.md``).

    Raises:
        ValueError: The value is NaN or infinite.
    """
    if not math.isfinite(celsius):
        raise ValueError(f"temperature must be finite, got {celsius!r}")
    return math.floor(celsius * 10 + 0.5)


def from_tenths(tenths: int) -> float:
    """Convert tenths back to degrees Celsius."""
    return tenths / 10
