.PHONY: setup lint test check build dev dev-down dev-logs dev-restart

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
	cd frontend && npm test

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
