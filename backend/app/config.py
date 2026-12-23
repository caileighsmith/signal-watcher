from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Config(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    host: str = "127.0.0.1"
    backend_port: int = 8000
    demo_mode: bool = False
    contact_email: str = ""
    # Keys are read from env only — never logged, stored in DB, or sent to frontend.
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    gemini_api_key: str = ""
    slack_webhook_url: str = ""
    db_path: str = str(Path(__file__).parent.parent / "data" / "signal_watcher.db")

    @property
    def anthropic_configured(self) -> bool:
        return bool(self.anthropic_api_key)

    @property
    def openai_configured(self) -> bool:
        return bool(self.openai_api_key)

    @property
    def gemini_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def slack_webhook_configured(self) -> bool:
        return bool(self.slack_webhook_url)


config = Config()
