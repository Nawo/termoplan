# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]
### Added
- Project skeleton: integration stub, card bundle build, CI, local Home Assistant for development.
- Schedule semantics (`spec/schedule.md`): week format with JSON Schema, integer tenths, DST rules
  (gap points fire at the gap end, no revert during the repeated hour), next real change and plan
  segments; identical Python and TypeScript implementations checked by shared and differential
  vectors.
