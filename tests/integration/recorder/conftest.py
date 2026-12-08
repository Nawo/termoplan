"""Tests that need the recorder: it must be set up before Home Assistant itself."""

from homeassistant.components.recorder import Recorder
import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(
    recorder_mock: Recorder, enable_custom_integrations: None
) -> None:
    """Start the recorder first, then allow custom integrations (overrides the parent fixture)."""
