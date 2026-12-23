import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime

log = logging.getLogger(__name__)


@dataclass
class SourceHealth:
    source_id: str
    source_name: str
    enabled: bool = True
    poll_interval: int | None = None
    last_success_at: str | None = None
    last_error: str | None = None
    last_error_at: str | None = None
    items_total: int = 0
    items_last_hour: int = 0
    _hourly_bucket: list[str] = field(default_factory=list, repr=False)

    def record_success(self, item_count: int = 0) -> None:
        now = datetime.now(UTC).isoformat()
        self.last_success_at = now
        self.last_error = None
        self.items_total += item_count
        # Track per-hour bucket
        cutoff = datetime.now(UTC).replace(minute=0, second=0, microsecond=0).isoformat()
        self._hourly_bucket = [t for t in self._hourly_bucket if t >= cutoff]
        for _ in range(item_count):
            self._hourly_bucket.append(now)
        self.items_last_hour = len(self._hourly_bucket)

    def record_error(self, error: str) -> None:
        self.last_error = error
        self.last_error_at = datetime.now(UTC).isoformat()
        log.warning("collector %s error: %s", self.source_id, error)
