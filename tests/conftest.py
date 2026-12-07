"""Shared test configuration."""

import os

from hypothesis import settings

# ``thorough`` runs far more examples; use it before releases and after touching the model:
# HYPOTHESIS_PROFILE=thorough uv run pytest tests/model
settings.register_profile("thorough", max_examples=5000, deadline=None)
settings.load_profile(os.environ.get("HYPOTHESIS_PROFILE", "default"))
