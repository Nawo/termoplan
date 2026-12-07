"""Shared test configuration."""

import os
import zoneinfo

from hypothesis import settings

# Time zone rules come from the tzdata package pinned in uv.lock, never from the host, so results
# do not depend on the machine (Cuba, for one, changed its rules in 2026).
zoneinfo.reset_tzpath(to=())
zoneinfo.ZoneInfo.clear_cache()

# ``thorough`` runs far more examples; use it before releases and after touching the model:
# HYPOTHESIS_PROFILE=thorough uv run pytest tests/model
settings.register_profile("thorough", max_examples=5000, deadline=None)
settings.load_profile(os.environ.get("HYPOTHESIS_PROFILE", "default"))
