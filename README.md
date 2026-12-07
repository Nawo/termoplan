# Termoplan

Weekly heating schedules for Home Assistant, edited on a graph, with a whole-house view of plans
and of when heating actually ran.

**Status: under development, not ready for use.** [Polska wersja](README.pl.md).

- An integration that stores schedules and applies them to your `climate` entities (thermostatic
  radiator valves, floor heating, …). Rooms are declared in `configuration.yaml`.
- A schedule editor card: drag points on a graph or type exact times.
- An overview card: all rooms on one time axis, setpoints next to the real heating activity.

## Development
Requirements: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # install Python and frontend dependencies
make check   # lint, type checks, tests, build
make dev     # local Home Assistant at http://localhost:18123 (dev / dev)
```

Contributor rules are in [AGENTS.md](AGENTS.md); design decisions in [docs/adr](docs/adr).
