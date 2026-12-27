"""Domain-specific API request and response schemas."""
from datetime import date, datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator
from .base import ORMModel

class Coordinates(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)

class RoutePlanIn(BaseModel):
    origin_latitude: float = Field(ge=-90, le=90)
    origin_longitude: float = Field(ge=-180, le=180)
    destination_latitude: float = Field(ge=-90, le=90)
    destination_longitude: float = Field(ge=-180, le=180)
    origin_label: str | None = Field(default=None, max_length=180)
    destination_label: str | None = Field(default=None, max_length=180)
    preference: Literal["fastest", "shortest", "cleanest", "balanced"] = "balanced"
    modes: list[Literal["driving", "walking", "transit", "cycling"]] = Field(default_factory=lambda: ["driving", "transit", "walking"], max_length=4)
    departure_at: datetime | None = None
    journey_profile: Literal["general", "school_bus", "ambulance", "pedestrian", "delivery_fleet"] = "general"
    # Looking at a route no longer stores a trip. The app saves one only when the person asks.
    save_trip: bool = False

    @model_validator(mode="after")
    def distinct_points(self):
        if self.origin_latitude == self.destination_latitude and self.origin_longitude == self.destination_longitude:
            raise ValueError("Origin and destination must be different")
        if not self.modes:
            raise ValueError("At least one travel mode is required")
        return self

class RouteOptionOut(ORMModel):
    id: int | str | None = None
    label: str
    mode: str
    preference_rank: str | None = None
    duration_seconds: int
    distance_meters: float
    traffic_delay_seconds: int = 0
    pollution_score: float | None = None
    estimated_aqi: float | None = None
    estimated_co2_grams: float | None = None
    transfers: int = 0
    provider: str
    data_quality: str
    geometry: dict[str, Any] = Field(default_factory=dict)
    itinerary: dict[str, Any] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)

class RoutePlanOut(BaseModel):
    trip_id: int | None
    public_trip_id: str | None
    preference: str
    routes: list[RouteOptionOut]
    data_freshness: dict[str, Any]
    warnings: list[str]
    journey_profile: str = "general"
    decision_intelligence: dict[str, Any] = Field(default_factory=dict)

class TripSaveIn(BaseModel):
    """The one route a person chose to keep."""
    origin_label: str = Field(min_length=1, max_length=180)
    destination_label: str = Field(min_length=1, max_length=180)
    origin_latitude: float = Field(ge=-90, le=90)
    origin_longitude: float = Field(ge=-180, le=180)
    destination_latitude: float = Field(ge=-90, le=90)
    destination_longitude: float = Field(ge=-180, le=180)
    preference: Literal["fastest", "shortest", "cleanest", "balanced"] = "balanced"
    route_label: str = Field(default="Saved route", max_length=100)
    mode: Literal["driving", "walking", "transit", "cycling"] = "driving"
    distance_meters: float = Field(gt=0, le=5_000_000)
    duration_seconds: int = Field(gt=0, le=864_000)
    estimated_co2_grams: float | None = Field(default=None, ge=0, le=10_000_000)
    estimated_aqi: float | None = Field(default=None, ge=0, le=2000)
    provider: str = Field(default="unknown", max_length=80)


class TripOut(ORMModel):
    id: int
    public_id: str
    origin_label: str | None
    destination_label: str | None
    origin_latitude: float
    origin_longitude: float
    destination_latitude: float
    destination_longitude: float
    preference: str
    status: str
    selected_route_id: int | None
    started_at: datetime | None
    completed_at: datetime | None
    distance_meters: float | None
    duration_seconds: int | None
    actual_metrics: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
