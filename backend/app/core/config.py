from functools import lru_cache
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore", case_sensitive=False)

    app_name: str = "UrbanSaarthi API"
    app_env: str = "development"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./urbansaarthi.db"
    timezone: str = "Asia/Kolkata"
    cors_origins: str = "http://localhost:5173,http://localhost:3000"
    # Password for the authority workspace. Without it, production is view-only.
    authority_password: str = ""
    # Optional separate signing key (32+ characters). Derived from the password when empty.
    auth_secret: str = ""
    auth_session_minutes: int = 480
    osrm_base_url: str = ""
    openaq_api_key: str = ""
    # Server-side OpenWeather credential. Never expose this value in frontend env or responses.
    weather_api_key: str = ""
    tomtom_api_key: str = ""
    model_path: str = ""
    # Optional LLM API keys for agentic tool-calling; rule-based fallback active when omitted
    gemini_api_key: str = ""
    gemini_model: str = "gemini-flash-latest"
    openai_api_key: str = ""
    # Optional Groq key for LangGraph native tool-calling in the Traffic Lab.
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    # Optional override for the bundled YOLO traffic checkpoint.
    traffic_model_path: str = ""
    sumo_binary: str = ""
    gtfs_max_upload_mb: int = 30
    auto_refresh_forecasts: bool = True
    forecast_refresh_min_interval_seconds: int = 300
    # Mobile Environmental Intelligence Network
    iot_admin_key: str = ""
    mobile_route_fresh_minutes: int = 90
    mobile_route_radius_m: int = 300
    mobile_route_max_samples: int = 20000
    mobile_pm25_alert_threshold: float = 60.0
    mobile_telemetry_max_backfill_days: int = 30
    mobile_allow_uncalibrated_routing: bool = True
    mobile_device_online_minutes: int = 3

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @model_validator(mode="after")
    def validate_production_security(self):
        if self.app_env.lower() != "production":
            return self
        origins = self.cors_origin_list
        if not origins or "*" in origins:
            raise ValueError("Production CORS_ORIGINS must list explicit frontend origins; wildcard is not allowed")
        if self.database_url.lower().startswith("sqlite"):
            raise ValueError("Production deployments must use PostgreSQL; SQLite is for local development and tests")
        if len(self.iot_admin_key.strip()) < 32:
            raise ValueError("Production deployments require IOT_ADMIN_KEY with at least 32 characters")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
