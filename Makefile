.PHONY: setup lint test test-thorough vectors hassfest check build dev dev-down dev-logs dev-restart

setup:
	uv sync --locked
	cd frontend && npm ci

lint:
	uv run ruff check .
	uv run ruff format --check .
	uv run mypy
	cd frontend && npm run typecheck && npm run lint

test:
	uv run pytest --cov --cov-report=term-missing
	uv run coverage report --include='custom_components/termoplan/model/*' --fail-under=100
	cd frontend && npm test

# Property tests with 5000 examples each; run after touching model/ or core/ and before releases.
test-thorough:
	HYPOTHESIS_PROFILE=thorough uv run pytest tests/model -p no:warnings
	cd frontend && FC_NUM_RUNS=5000 npx vitest run test/core/properties.test.ts

# Home Assistant's integration validator, as in CI (amd64 image, emulated on Apple silicon).
hassfest:
	docker run --rm --platform linux/amd64 -v "$(CURDIR)":/github/workspace ghcr.io/home-assistant/hassfest

# Regenerate spec/vectors/differential.json after a deliberate change of the Python model.
vectors:
	uv run python -m scripts.gen_differential

build:
	cd frontend && npm run build

check: lint test build

# Local Home Assistant 2026.12.0 at http://localhost:18123 (user dev / password dev).
dev: build
	docker compose -f dev/docker-compose.yml up -d
	uv run python scripts/onboard.py

dev-down:
	docker compose -f dev/docker-compose.yml down

dev-logs:
	docker compose -f dev/docker-compose.yml logs -f --tail=200

dev-restart:
	docker compose -f dev/docker-compose.yml restart
