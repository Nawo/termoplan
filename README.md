# Termoplan

Weekly heating schedules for Home Assistant, edited on a graph, with a whole-house view of plans
and of when heating actually ran.

**Status: under development, not ready for use.** [Polska wersja](README.pl.md).

- An integration that stores schedules and applies them to your `climate` entities (thermostatic
  radiator valves, floor heating, …). Rooms are declared in `configuration.yaml`.
- A schedule editor card: drag points on a graph or type exact times.
- An overview card: all rooms on one time axis, setpoints next to the real heating activity.

## Configuration
Rooms are declared in `configuration.yaml`. After the first restart, changes apply with the
**Termoplan: Reload** action (`termoplan.reload`, administrators only) — no restart needed. If the
new YAML is invalid, the running configuration stays and a repair explains the error.

```yaml
termoplan:
  observation_only: true      # default; this version never sends commands to devices
  edit_permission: all_users  # or: admins
  outdoor_temperature: sensor.outside        # optional
  rooms:
    living_room:              # key: lowercase letters, digits, underscores; keep it stable
      name: Living room
      climate:                # one or more climate entities; each belongs to one room
        - climate.living_room_trv_1
        - climate.living_room_trv_2
      temperature: sensor.living_room_temperature   # optional room sensor
      heating: binary_sensor.living_room_heating    # optional, for devices without hvac_action
      color: orange           # optional: red, pink, purple, indigo, blue, cyan, teal, green,
                              # lime, amber, orange, brown, grey, or #rrggbb
```

Schedules are edited in the cards and stored in Home Assistant, not in YAML. Removing a room keeps
its schedule for 30 days, so a typo in a key does not lose it.

Each room gets a device with: planned temperature, next temperature, next change, manual override,
and a control switch (stored, without effect while Termoplan only observes). The event log
(`termoplan/events`) records manual setpoint changes and what Termoplan would have commanded;
diagnostics contain everything needed to analyse a room.

## Development
Requirements: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # install Python and frontend dependencies
make check   # lint, type checks, tests, build
make dev     # local Home Assistant at http://localhost:18123 (dev / dev)
```

Contributor rules are in [AGENTS.md](AGENTS.md); design decisions in [docs/adr](docs/adr).
