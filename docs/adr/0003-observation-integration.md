# ADR 0003: YAML-configured integration that observes first

Date: 2026-12-07. Status: accepted; decisions 1 and 2 superseded by
[ADR 0006](0006-ui-configuration.md).

## Context
Rooms and their devices are declared in `configuration.yaml` (maintainer's decision); schedules
are edited in the cards. The first installation runs on a production home where restarts are
costly and wrong commands to radiator valves are not acceptable, so the first public build must
only observe.

## Decisions
1. **YAML is the single source of truth for rooms.** A hidden config entry, created by an import
   flow and never edited, provides devices, registry entities, diagnostics and repairs. The user
   flow aborts with an explanation. Removing the section removes the entry at the next start;
   schedules stay in storage.
2. **`termoplan.reload` (admin service)** re-reads YAML through
   `async_integration_yaml_config(raise_on_failure=True)` and reloads the entry. On a validation
   error the running configuration stays, the service call fails, and an `invalid_yaml` repair
   shows the message until a reload succeeds.
3. **Schemas use `probatio`.** Home Assistant 2026.11 replaced voluptuous with probatio
   (same API); voluptuous is only a transitive dependency of other packages and may disappear.
4. **A hub outlives entry reloads.** It owns the stores and WebSocket subscribers; a reload sends
   subscribers a fresh `config` snapshot instead of breaking their subscriptions.
5. **Schedules have revisions with the instant they took effect,** kept for 14 days (plus the one
   in force at the window start, at most 200). Saves by the same user within two minutes replace
   the previous revision, so autosave does not flood history; the drawn plan may be off by at most
   that long while someone edits. Removed rooms keep schedules for 30 days.
6. **Optimistic concurrency per room:** a save names the revision it edited (`base_rev`); a
   mismatch is `revision_conflict`. Merging is the editor's job (M3).
7. **Observation semantics.** Every setpoint change on a room's climate entity is logged as
   `manual_change` (this version sends nothing, so every change comes from outside). A change away
   from the plan starts an override that ends at the plan's next real change, or when the device
   returns to the planned value. Where control will act, `would_command` records the value, the
   reason and the devices' current setpoints. The override ending is derived from the plan and
   the override's start, so it is also correct after a restart.
8. **Timers plus a five-minute check.** Each room has one timer for its next change; a periodic
   refresh repairs a missed timer or a clock jump and is reported as `transition` when that is
   what happened.
9. **Devices are removed, not detached,** when their room disappears: since 2026.12 a device
   belongs to exactly one config entry.
10. **Deferred:** the TRV simulator moves to M5 (it serves control testing; `generic_thermostat`
    covers observation), and so does the "resume schedule" button, which would command devices.
    Schedule export/import services wait until a user asks for them.
