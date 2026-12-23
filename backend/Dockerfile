FROM python:3.12-slim

# Install uv from the official image
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

WORKDIR /app

# Install dependencies first (cached layer)
COPY pyproject.toml uv.lock ./
RUN uv sync --no-dev --frozen

# Copy application code
COPY app/ ./app/

# Data directory is mounted as a volume; create it so uv run doesn't fail
RUN mkdir -p data

EXPOSE 8000

CMD ["uv", "run", "--no-dev", "uvicorn", "app.main:app", \
     "--host", "0.0.0.0", "--port", "8000"]
