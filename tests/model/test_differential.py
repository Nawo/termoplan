"""``spec/vectors/differential.json`` must match what the current Python model computes."""

from __future__ import annotations

from scripts.gen_differential import OUTPUT, render


def test_differential_vectors_are_up_to_date() -> None:
    """Regenerate with ``uv run python -m scripts.gen_differential`` after changing the model."""
    assert OUTPUT.read_text(encoding="utf-8") == render()
