# ADR 0006: Rooms are set up in the UI, proposed from areas

Date: 2026-12-08. Status: accepted. Supersedes decisions 1 and 2 of
[ADR 0003](0003-observation-integration.md).

## Context
Writing the `termoplan:` section by hand meant copying entity IDs from Home Assistant into
`configuration.yaml`, and the first setup still needed a restart. Home Assistant already knows
which thermostats and temperature sensors are in which area. The maintainer asked for the
configuration to "create itself" and chose to drop YAML entirely.

## Decisions
1. **A config flow creates the single entry.** It proposes one room per area with `climate`
   entities (the effective area: the entity's own, else its device's), with the area's first
   temperature sensor that is not on a thermostat's device. A thermostat without an area (or with
   an area that no longer exists, or known only as a state) becomes a room of its own. Disabled
   entities are skipped. All proposals start selected; at least one room is required.
2. **Room keys come from area IDs** (or the thermostat's object ID), made unique with `_2`, `_3`.
   A key never changes after creation, so schedules and entity IDs stay put when a room is renamed.
3. **Everything else lives in the entry's options** and is edited under Configure: edit, add,
   remove, discover new rooms (thermostats in no room yet) and the general settings. The options
   use the same schema and validation as before (each thermostat in one room, unique keys).
   `OptionsFlowWithReload` reloads the entry after saving; the hub outlives reloads (ADR 0003,
   decision 4), so subscribers get a fresh `config` event and keep their subscriptions.
4. **YAML is removed, not kept in parallel.** `CONFIG_SCHEMA` is
   `config_entry_only_config_schema`, which logs a hint when a `termoplan:` section remains.
   `termoplan.reload`, its service description and the `invalid_yaml` repair are gone. Invalid
   options (only possible by editing storage by hand) stop the entry with a translated error.
5. **No migration from YAML.** Only the maintainer's development instances ever ran the YAML
   version; `scripts/dev_setup.py` sets the development instance up through the flow.
