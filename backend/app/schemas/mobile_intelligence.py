from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

class DeviceProvisionIn(BaseModel):
    device_id: str = Field(min_length=3, max_length=80, pattern=r"^[A-Za-z0-9_.-]+$")
    vehicle_id: str = Field(min_length=1, max_length=80)
    vehicle_type: Literal["bus", "school_bus", "ambulance", "municipal", "fleet", "test_vehicle"] = "bus"
    display_name: str = Field(default="Mobile air node", max_length=160)
    sensor_model: str = Field(default="PMS5003", max_length=80)
    sampling_interval_seconds: int = Field(default=5, ge=1, le=300)
    setup_ap_ssid: str | None = Field(default=None, max_length=80)
    claim_expires_in_hours: int = Field(default=168, ge=1, le=720)
    calibration_status: Literal["uncalibrated", "collocated", "reference_calibrated"] = "uncalibrated"
    pm25_slope: float = Field(default=1.0, ge=0.1, le=5.0)
    pm25_offset: float = Field(default=0.0, ge=-100, le=100)
    pm10_slope: float = Field(default=1.0, ge=0.1, le=5.0)
    pm10_offset: float = Field(default=0.0, ge=-100, le=100)
    metadata: dict[str, Any] = Field(default_factory=dict)

class DeviceClaimIn(BaseModel):
    device_id: str = Field(min_length=3, max_length=80, pattern=r"^[A-Za-z0-9_.-]+$")
    claim_code: str = Field(min_length=20, max_length=100)
    # Generated locally by the ESP32 and persisted to NVS before this request.
    # Retrying the same claim after a lost HTTP response is safe and idempotent.
    device_key: str = Field(min_length=32, max_length=128)

class TelemetryReadingIn(BaseModel):
    sequence_number: int = Field(ge=0, le=2_147_483_647)
    observed_at: datetime
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    pm25: float = Field(ge=0, le=2000)
    pm10: float = Field(ge=0, le=3000)
    temperature_c: float | None = Field(default=None, ge=-40, le=90)
    humidity_percent: float | None = Field(default=None, ge=0, le=100)
    speed_kmph: float | None = Field(default=None, ge=0, le=220)
    battery_voltage: float | None = Field(default=None, ge=0, le=60)
    signal_rssi: int | None = Field(default=None, ge=-150, le=0)

class TelemetryBatchIn(BaseModel):
    firmware_version: str | None = Field(default=None, max_length=40)
    batch_id: str | None = Field(default=None, max_length=80)
    readings: list[TelemetryReadingIn] = Field(min_length=1, max_length=200)

class SensitiveAssetIn(BaseModel):
    name: str = Field(min_length=2, max_length=180)
    asset_type: Literal["school", "hospital", "eldercare", "transit_hub", "public_space"]
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    radius_m: int = Field(default=300, ge=50, le=3000)
    metadata: dict[str, Any] = Field(default_factory=dict)

class InterventionUpdateIn(BaseModel):
    status: Literal["open", "acknowledged", "resolved"]
    resolution_note: str | None = Field(default=None, max_length=2000)

class DeviceCalibrationIn(BaseModel):
    calibration_status: Literal["uncalibrated", "collocated", "reference_calibrated"]
    pm25_slope: float = Field(ge=0.1, le=5.0)
    pm25_offset: float = Field(ge=-100, le=100)
    pm10_slope: float = Field(ge=0.1, le=5.0)
    pm10_offset: float = Field(ge=-100, le=100)
    calibration_note: str = Field(min_length=3, max_length=1000)
