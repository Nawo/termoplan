"""Stores: revision history, orphaned rooms, the event log and persistence."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
import pytest

from custom_components.termoplan.const import (
    DOMAIN,
    EVENT_KEEP,
    ORPHAN_KEEP,
    REVISION_COALESCE,
    REVISION_KEEP,
    REVISION_MAX,
    EventType,
)
from custom_components.termoplan.storage import (
    RevisionConflictError,
    RuntimeStore,
    ScheduleStore,
)

from .common import week, week_json

T0 = datetime(2027, 1, 4, 12, tzinfo=dt_util.UTC)
WARM = week([(0, 210)])
COOL = week([(0, 180)])


async def _schedules(hass: HomeAssistant) -> ScheduleStore:
    store = ScheduleStore(hass)
    await store.async_load()
    return store


async def test_revisions_increase_and_conflicts_are_detected(hass: HomeAssistant) -> None:
    store = await _schedules(hass)

    first = store.save("salon", WARM, base_rev=0, user_id="a", now=T0)
    second = store.save("salon", COOL, base_rev=1, user_id="b", now=T0 + timedelta(minutes=1))

    assert (first.rev, second.rev) == (1, 2)
    assert store.current("salon") == second
    with pytest.raises(RevisionConflictError) as err:
        store.save("salon", WARM, base_rev=1, user_id="a", now=T0)
    assert err.value.current == 2


async def test_quick_saves_by_one_user_share_a_revision(hass: HomeAssistant) -> None:
    store = await _schedules(hass)
    store.save("salon", WARM, base_rev=0, user_id="a", now=T0)

    store.save("salon", COOL, base_rev=1, user_id="a", now=T0 + REVISION_COALESCE / 2)

    revisions = store.revisions("salon")
    assert [(r.rev, r.valid_from, r.week) for r in revisions] == [(2, T0, COOL)]


async def test_saves_after_a_pause_keep_history(hass: HomeAssistant) -> None:
    store = await _schedules(hass)
    store.save("salon", WARM, base_rev=0, user_id="a", now=T0)

    store.save("salon", COOL, base_rev=1, user_id="a", now=T0 + REVISION_COALESCE)

    assert [r.rev for r in store.revisions("salon")] == [1, 2]


async def test_old_revisions_are_pruned_but_the_one_in_force_stays(hass: HomeAssistant) -> None:
    store = await _schedules(hass)
    store.save("salon", WARM, base_rev=0, user_id=None, now=T0)
    store.save("salon", COOL, base_rev=1, user_id=None, now=T0 + timedelta(days=1))
    later = T0 + timedelta(days=1) + REVISION_KEEP + timedelta(days=1)

    store.save("salon", WARM, base_rev=2, user_id=None, now=later)

    assert [r.rev for r in store.revisions("salon")] == [2, 3]


async def test_revision_count_is_capped(hass: HomeAssistant) -> None:
    store = await _schedules(hass)
    for index in range(REVISION_MAX + 5):
        store.save(
            "salon",
            WARM if index % 2 else COOL,
            base_rev=index,
            user_id=None,
            now=T0 + index * REVISION_COALESCE,
        )

    assert len(store.revisions("salon")) == REVISION_MAX


async def test_orphaned_rooms_are_kept_then_forgotten(hass: HomeAssistant) -> None:
    store = await _schedules(hass)
    store.save("salon", WARM, base_rev=0, user_id=None, now=T0)

    store.sync_rooms(set(), T0)
    store.sync_rooms(set(), T0 + ORPHAN_KEEP / 2)
    assert store.orphaned() == {"salon": T0}
    store.sync_rooms({"salon"}, T0 + ORPHAN_KEEP / 2)
    assert store.orphaned() == {}
    store.sync_rooms(set(), T0 + ORPHAN_KEEP)
    store.sync_rooms(set(), T0 + 2 * ORPHAN_KEEP + timedelta(seconds=1))

    assert store.current("salon") is None
    assert store.revisions("unknown") == ()


async def test_schedules_survive_a_restart(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await _schedules(hass)
    store.save("salon", WARM, base_rev=0, user_id="a", now=T0)
    store.sync_rooms(set(), T0)
    await hass.async_block_till_done()
    hass.bus.async_fire("homeassistant_final_write")
    await hass.async_block_till_done()

    reloaded = await _schedules(hass)

    assert reloaded.current("salon") == store.current("salon")
    assert reloaded.orphaned() == {"salon": T0}
    assert hass_storage[f"{DOMAIN}.schedules"]["data"]["rooms"]["salon"]["revisions"][0][
        "week"
    ] == (week_json([(0, 210)]))


async def test_unreadable_revisions_are_dropped(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    broken = week_json()
    broken["mon"] = []
    hass_storage[f"{DOMAIN}.schedules"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.schedules",
        "data": {
            "rooms": {
                "salon": {
                    "revisions": [
                        {"rev": 1, "valid_from": T0.isoformat(), "user_id": None, "week": broken},
                        {
                            "rev": 2,
                            "valid_from": T0.isoformat(),
                            "user_id": None,
                            "week": week_json(),
                        },
                    ],
                    "orphaned_at": None,
                }
            }
        },
    }

    store = await _schedules(hass)

    assert [r.rev for r in store.revisions("salon")] == [2]
    assert "Dropping unreadable revision 1 of room salon" in caplog.text


async def test_event_log_pages_and_expires(hass: HomeAssistant) -> None:
    store = RuntimeStore(hass)
    await store.async_load()
    for index in range(5):
        store.add_event(EventType.CONTROL_CHANGED, "salon" if index % 2 else "biuro", {}, T0)

    assert [e.id for e in store.events(limit=2)] == [5, 4]
    assert [e.id for e in store.events(room="salon")] == [4, 2]
    assert [e.id for e in store.events(before_id=3)] == [2, 1]

    store.add_event(EventType.CONFIG_RELOADED, None, {}, T0 + EVENT_KEEP + timedelta(seconds=1))

    assert [e.id for e in store.events()] == [6]


async def test_runtime_survives_a_restart(hass: HomeAssistant) -> None:
    store = RuntimeStore(hass)
    await store.async_load()
    store.set_control("salon", enabled=True)
    store.add_event(EventType.CONTROL_CHANGED, "salon", {"enabled": True}, T0)
    hass.bus.async_fire("homeassistant_final_write")
    await hass.async_block_till_done()

    reloaded = RuntimeStore(hass)
    await reloaded.async_load()

    assert reloaded.control("salon") is True
    assert reloaded.control("biuro") is False
    assert [e.as_dict() for e in reloaded.events()] == [e.as_dict() for e in store.events()]
    assert reloaded.add_event(EventType.CONFIG_RELOADED, None, {}, T0).id == 2
