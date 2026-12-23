.PHONY: dev demo install install-backend install-frontend test lint \
        _run-backend _run-frontend _run-backend-demo

dev:
	@$(MAKE) -j2 _run-backend _run-frontend

demo:
	@$(MAKE) -j2 _run-backend-demo _run-frontend

_run-backend:
	cd backend && uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

_run-backend-demo:
	cd backend && DEMO_MODE=1 uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

_run-frontend:
	cd frontend && npm run dev

install: install-backend install-frontend
	@echo "Dependencies installed. Copy .env.example to backend/.env and fill in values."

install-backend:
	cd backend && uv sync

install-frontend:
	cd frontend && npm install

test:
	cd backend && uv run pytest tests/ -v

lint:
	cd backend && uv run ruff check app/ tests/
	cd backend && uv run mypy app/
	cd frontend && npm run typecheck
