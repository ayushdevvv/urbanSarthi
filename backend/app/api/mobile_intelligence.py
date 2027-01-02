"""Authenticated edge ingestion and mobile environmental decision APIs."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import secrets
import uuid
from math import floor, cos, radians
from statistics import mean, median

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import and_, func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.field_live import ONLINE_SECONDS
from app.core.config import settings
from app.db import get_db
from app.models import MobileDevice, MobileTelemetry, MobileGridAggregate, SensitiveAsset, MobileIntervention
from app.schemas.mobile_intelligence import DeviceCalibrationIn, DeviceClaimIn, DeviceProvisionIn, InterventionUpdateIn, SensitiveAssetIn, TelemetryBatchIn
from app.services.common import haversine_m, utc_now
from app.services.mobile_exposure import grid_cell_center, grid_cell_id, GRID_DEGREES

router = APIRouter(prefix="/mobile-intelligence", tags=["Mobile Environmental Intelligence"])


def _hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _require_admin_key(value: str | None) -> None:
    expected = settings.iot_admin_key
    if not expected:
        raise HTTPException(503, "Provisioning is disabled: configure IOT_ADMIN_KEY on the server.")
    if not value or not hmac.compare_digest(value, expected):
        raise HTTPException(401, "A valid X-IoT-Admin-Key is required.")


def _authenticated_device(device_id: str | None, key: str | None, db: Session) -> MobileDevice:
    if not device_id or not key:
        raise HTTPException(401, "Both X-Device-ID and X-Device-Key headers are required.")
    device = db.scalar(select(MobileDevice).where(MobileDevice.device_id == device_id, MobileDevice.is_active.is_(True)))
    if not device or not hmac.compare_digest(device.key_hash, _hash_secret(key)):
        raise HTTPException(401, "Device credentials are invalid or the device is disabled.")
    return device


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


# The Device setup page opens on the whole of Lucknow, 0.2 by 0.2 degrees: about 40,500 cells.
MAX_COVERAGE_CELLS = 45000


def _simple_feed(db: Session, now: datetime, known: set[str]) -> tuple[list[dict], int]:
    """Nodes that post to /iot/telemetry instead of registering here, and their readings in the last 24 hours."""
    try:
        # Boards named TEST-… were used on the bench and are not part of the network.
        last = db.execute(text("SELECT f.device_id, f.received_at, f.payload FROM field_live f JOIN (SELECT device_id, MAX(id) AS id FROM field_live GROUP BY device_id) x ON f.id = x.id WHERE UPPER(f.device_id) NOT LIKE 'TEST%'")).all()
        recent = db.scalar(text("SELECT COUNT(*) FROM field_live WHERE received_at >= :since AND UPPER(device_id) NOT LIKE 'TEST%'"), {"since": (now - timedelta(hours=24)).isoformat()}) or 0
    except SQLAlchemyError:      # a server that has never had this kind of node
        db.rollback()
        return [], 0
    nodes = []
    for device_id, received_at, payload in last:
        if device_id in known:
            continue
        reading, seen = json.loads(payload), _utc(datetime.fromisoformat(received_at))
        age = max(0, int((now - seen).total_seconds()))
        usable = lambda name: reading.get(name) if isinstance(reading.get(name), (int, float)) and 0 <= reading[name] <= 1000 else None
        nodes.append({
            "device_id": device_id, "vehicle_id": "no vehicle set", "vehicle_type": "sensor_node", "display_name": device_id, "sensor_model": "SPS30", "firmware_version": None,
            "is_active": True, "is_claimed": True, "setup_ap_ssid": None, "status": "online" if age <= ONLINE_SECONDS else "offline",
            "last_seen_at": seen.isoformat(), "last_telemetry_at": seen.isoformat(), "seconds_since_heartbeat": age, "location": None,
            "latest_reading": {"observed_at": seen.isoformat(), "received_at": seen.isoformat(), "pm25_ugm3": usable("pm25_ug_m3"), "pm10_ugm3": usable("pm10_ug_m3"), "temperature_c": reading.get("temperature_c"), "humidity_percent": reading.get("humidity_percent", reading.get("humidity_pct")), "quality_flags": []},
            "battery_voltage": None, "signal_rssi": None, "calibration_status": "uncalibrated", "sampling_interval_seconds": 5,
        })
    return nodes, recent


def _bucket(value: datetime) -> datetime:
    return value.replace(minute=(value.minute // 15) * 15, second=0, microsecond=0)


def _device_view(device: MobileDevice, now: datetime | None = None) -> dict:
    now = now or utc_now()
    last_seen = _utc(device.last_seen_at) if device.last_seen_at else None
    age = max(0, int((now - last_seen).total_seconds())) if last_seen else None
    online = age is not None and age <= settings.mobile_device_online_minutes * 60
    return {
        "device_id": device.device_id, "vehicle_id": device.vehicle_id,
        "vehicle_type": device.vehicle_type, "display_name": device.display_name,
        "sensor_model": device.sensor_model, "firmware_version": device.firmware_version,
        "is_active": device.is_active, "is_claimed": device.claim_used_at is not None,
        "setup_ap_ssid": device.setup_ap_ssid, "status": "online" if online else "offline",
        "last_seen_at": last_seen.isoformat() if last_seen else None,
        "last_telemetry_at": _utc(device.last_telemetry_at).isoformat() if device.last_telemetry_at else None,
        "seconds_since_heartbeat": age,
        "location": {"latitude": device.last_latitude, "longitude": device.last_longitude} if device.last_latitude is not None else None,
        "latest_reading": {"pm25_ugm3": device.last_pm25, "pm10_ugm3": device.last_pm10} if device.last_pm25 is not None else None,
        "battery_voltage": device.battery_voltage, "signal_rssi": device.signal_rssi,
        "calibration_status": device.calibration_status,
        "sampling_interval_seconds": device.sampling_interval_seconds,
    }


def _cells_from_aggregates(rows: list[MobileGridAggregate], now: datetime) -> list[dict]:
    grouped: dict[str, list[MobileGridAggregate]] = defaultdict(list)
    for row in rows:
        grouped[row.cell_id].append(row)
    output = []
    for cell_id, values in grouped.items():
        count = sum(row.sample_count for row in values)
        if not count:
            continue
        latest = max(_utc(row.latest_observed_at) for row in values)
        age = max(0.0, (now - latest).total_seconds() / 60)
        lat, lon = grid_cell_center(cell_id)
        device_ids = sorted({item for row in values for item in (row.device_ids or [])})
        output.append({
            "cell_id": cell_id, "center": {"latitude": lat, "longitude": lon},
            "pm25_mean_ugm3": round(sum(row.pm25_mean * row.sample_count for row in values) / count, 2),
            "pm10_mean_ugm3": round(sum(row.pm10_mean * row.sample_count for row in values) / count, 2),
            "pm25_peak_ugm3": round(max(row.pm25_peak for row in values), 2),
            "sample_count": count, "device_count": len(device_ids), "device_ids": device_ids,
            "reference_calibrated_share_percent": round(sum(row.calibrated_count for row in values) / count * 100, 1),
            "latest_observation_at": latest.isoformat(), "age_minutes": round(age, 1),
            "freshness": "live" if age <= 15 else "recent" if age <= 90 else "historical",
            "official_aqi": False,
        })
    return output


@router.post("/devices/provision", status_code=status.HTTP_201_CREATED)
def provision_device(payload: DeviceProvisionIn, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    """Register a physical node and issue a one-time end-user claim code.

    The device owner enters this claim code in the ESP32's password-protected
    Wi-Fi setup portal. The device creates its own random device key locally;
    the API stores only a hash of that key.
    """
    _require_admin_key(x_iot_admin_key)
    if db.scalar(select(MobileDevice.id).where(MobileDevice.device_id == payload.device_id)):
        raise HTTPException(409, "device_id already exists; use rotate-claim to re-enrol it.")
    claim_code = secrets.token_urlsafe(24)
    expires_at = utc_now() + timedelta(hours=payload.claim_expires_in_hours)
    ap_ssid = payload.setup_ap_ssid or f"UrbanSaarthi-{payload.device_id[-6:]}"
    device = MobileDevice(
        device_id=payload.device_id, vehicle_id=payload.vehicle_id, vehicle_type=payload.vehicle_type,
        display_name=payload.display_name, sensor_model=payload.sensor_model,
        key_hash=_hash_secret(secrets.token_urlsafe(32)), claim_code_hash=_hash_secret(claim_code),
        claim_expires_at=expires_at, claim_used_at=None, setup_ap_ssid=ap_ssid,
        sampling_interval_seconds=payload.sampling_interval_seconds, calibration_status=payload.calibration_status,
        pm25_slope=payload.pm25_slope, pm25_offset=payload.pm25_offset,
        pm10_slope=payload.pm10_slope, pm10_offset=payload.pm10_offset, metadata_json=payload.metadata,
    )
    db.add(device); db.commit(); db.refresh(device)
    return {
        "success": True, "device": _device_view(device),
        "credentials": {"device_id": device.device_id, "claim_code": claim_code,
                        "setup_ap_ssid": ap_ssid, "claim_expires_at": expires_at.isoformat()},
        "security_note": "The claim code is displayed once. The ESP32 generates its own device key; only its SHA-256 hash is stored by the API.",
    }


@router.post("/devices/claim", status_code=status.HTTP_200_OK)
def claim_device(payload: DeviceClaimIn, db: Session = Depends(get_db)):
    """Public, one-time device enrollment used by the local Wi-Fi setup portal."""
    device = db.scalar(select(MobileDevice).where(MobileDevice.device_id == payload.device_id, MobileDevice.is_active.is_(True)))
    if not device or not device.claim_code_hash:
        raise HTTPException(401, "Device enrollment code is invalid or the device is inactive.")
    submitted_key_hash = _hash_secret(payload.device_key)
    if device.claim_used_at is not None:
        # The ESP32 persists its locally-generated key before sending the claim.
        # A retry with exactly that key is safe if the first HTTP response was lost.
        if hmac.compare_digest(device.key_hash, submitted_key_hash):
            return {"success": True, "device_id": device.device_id, "state": "already_claimed", "idempotent_retry": True}
        raise HTTPException(409, "This device has already been claimed. Ask the authority to issue a new enrollment code.")
    now = utc_now()
    expires = _utc(device.claim_expires_at) if device.claim_expires_at else now - timedelta(seconds=1)
    if expires < now:
        raise HTTPException(410, "This enrollment code has expired. Ask the authority to issue a new one.")
    if not hmac.compare_digest(device.claim_code_hash, _hash_secret(payload.claim_code)):
        raise HTTPException(401, "Device enrollment code is invalid or has expired.")
    device.key_hash = submitted_key_hash
    device.claim_used_at = now
    device.metadata_json = {**(device.metadata_json or {}), "claimed_at": now.isoformat(), "claim_method": "wifi_softap_portal"}
    db.commit()
    return {"success": True, "device_id": device.device_id, "state": "claimed", "idempotent_retry": False,
            "note": "Device identity is enrolled. Keep the locally stored device key safe; telemetry uses X-Device-ID and X-Device-Key."}


@router.post("/devices/{device_id}/rotate-claim")
def rotate_claim(device_id: str, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    """Revoke the current device key and issue a fresh one-time setup code."""
    _require_admin_key(x_iot_admin_key)
    row = db.scalar(select(MobileDevice).where(MobileDevice.device_id == device_id))
    if not row:
        raise HTTPException(404, "Device not found.")
    claim_code = secrets.token_urlsafe(24)
    row.claim_code_hash = _hash_secret(claim_code)
    row.claim_expires_at = utc_now() + timedelta(hours=168)
    row.claim_used_at = None
    row.key_hash = _hash_secret(secrets.token_urlsafe(32))
    db.commit()
    return {"success": True, "device_id": device_id, "claim_code": claim_code,
            "claim_expires_at": row.claim_expires_at.isoformat(),
            "note": "Previous device credentials have been revoked. Re-open the device setup portal and enter this new code."}


@router.post("/telemetry/batch", status_code=status.HTTP_202_ACCEPTED)
def ingest_batch(payload: TelemetryBatchIn, x_device_id: str | None = Header(None, alias="X-Device-ID"),
                 x_device_key: str | None = Header(None, alias="X-Device-Key"), db: Session = Depends(get_db)):
    device = _authenticated_device(x_device_id, x_device_key, db)
    now = utc_now(); seqs = [item.sequence_number for item in payload.readings]
    existing = set(db.scalars(select(MobileTelemetry.sequence_number).where(MobileTelemetry.device_pk == device.id, MobileTelemetry.sequence_number.in_(seqs))))
    accepted: list[MobileTelemetry] = []; rejected = []; duplicates = 0; backfilled = 0
    for item in payload.readings:
        if item.sequence_number in existing:
            duplicates += 1; continue
        observed = _utc(item.observed_at); age = (now - observed).total_seconds()
        if age < -300:
            rejected.append({"sequence_number": item.sequence_number, "reason": "timestamp_more_than_5_minutes_in_future"}); continue
        if age > settings.mobile_telemetry_max_backfill_days * 86400:
            rejected.append({"sequence_number": item.sequence_number, "reason": "outside_offline_backfill_window"}); continue
        flags = []; quality = 100
        if item.humidity_percent is not None and item.humidity_percent > 90:
            flags.append("high_humidity_uncertainty"); quality -= 20
        if item.pm25 > 500 or item.pm10 > 1000:
            flags.append("extreme_particle_value_review"); quality -= 35
        if item.pm10 < item.pm25:
            flags.append("pm10_below_pm25_consistency_check"); quality -= 5
        if item.latitude == 0 and item.longitude == 0:
            flags.append("zero_coordinate_gps_fix"); quality -= 60
        if device.calibration_status == "uncalibrated": flags.append("sensor_not_reference_calibrated")
        if age > 900:
            flags.append("offline_backfill_historical_sample"); backfilled += 1
        accepted.append(MobileTelemetry(
            device_pk=device.id, device_id=device.device_id, vehicle_id=device.vehicle_id,
            sequence_number=item.sequence_number, observed_at=observed, received_at=now,
            latitude=item.latitude, longitude=item.longitude, pm25_raw=item.pm25, pm10_raw=item.pm10,
            pm25_corrected=max(0.0, item.pm25 * device.pm25_slope + device.pm25_offset),
            pm10_corrected=max(0.0, item.pm10 * device.pm10_slope + device.pm10_offset),
            temperature_c=item.temperature_c, humidity_percent=item.humidity_percent,
            speed_kmph=item.speed_kmph, battery_voltage=item.battery_voltage, signal_rssi=item.signal_rssi,
            quality_score=max(0, quality), quality_flags=flags, calibration_status=device.calibration_status,
            cell_id=grid_cell_id(item.latitude, item.longitude),
        )); existing.add(item.sequence_number)
    db.add_all(accepted); db.flush()

    grouped: dict[tuple[str, datetime], list[MobileTelemetry]] = defaultdict(list)
    for row in accepted:
        if row.quality_score >= 50 and not (row.latitude == 0 and row.longitude == 0):
            grouped[(row.cell_id, _bucket(row.observed_at))].append(row)
    for (cell_id, window_start), batch_rows in grouped.items():
        agg = db.scalar(select(MobileGridAggregate).where(MobileGridAggregate.cell_id == cell_id, MobileGridAggregate.window_start == window_start))
        n = len(batch_rows); p25 = sum(x.pm25_corrected for x in batch_rows); p10 = sum(x.pm10_corrected for x in batch_rows)
        calibrated = sum(x.calibration_status == "reference_calibrated" for x in batch_rows)
        device_ids = sorted({x.device_id for x in batch_rows}); latest = max(x.observed_at for x in batch_rows)
        if agg:
            old = agg.sample_count
            agg.pm25_mean = (agg.pm25_mean * old + p25) / (old + n); agg.pm10_mean = (agg.pm10_mean * old + p10) / (old + n)
            agg.pm25_peak = max(agg.pm25_peak, max(x.pm25_corrected for x in batch_rows)); agg.sample_count += n
            agg.calibrated_count += calibrated; agg.device_ids = sorted(set((agg.device_ids or []) + device_ids))
            if latest > _utc(agg.latest_observed_at): agg.latest_observed_at = latest
        else:
            db.add(MobileGridAggregate(cell_id=cell_id, window_start=window_start, pm25_mean=p25/n, pm10_mean=p10/n,
                pm25_peak=max(x.pm25_corrected for x in batch_rows), sample_count=n, calibrated_count=calibrated,
                device_ids=device_ids, latest_observed_at=latest))
    device.last_seen_at = now
    if payload.firmware_version: device.firmware_version = payload.firmware_version
    valid_locations = [row for row in accepted if row.quality_score >= 50 and not (row.latitude == 0 and row.longitude == 0)]
    if valid_locations:
        latest_row = max(valid_locations, key=lambda x: x.observed_at)
        if device.last_telemetry_at is None or latest_row.observed_at >= _utc(device.last_telemetry_at):
            device.last_telemetry_at = latest_row.observed_at; device.last_latitude = latest_row.latitude; device.last_longitude = latest_row.longitude
            device.last_pm25 = latest_row.pm25_corrected; device.last_pm10 = latest_row.pm10_corrected
            device.battery_voltage = latest_row.battery_voltage; device.signal_rssi = latest_row.signal_rssi
    db.commit()
    return {"success": True, "device_id": device.device_id, "received": len(payload.readings), "accepted": len(accepted),
        "duplicates_ignored": duplicates, "rejected": rejected, "offline_backfill_accepted": backfilled,
        "device": _device_view(device, now), "note": "PM concentrations are stored in µg/m³; they are not converted to official CPCB AQI."}


@router.get("/overview")
def overview(db: Session = Depends(get_db)):
    now = utc_now(); devices = list(db.scalars(select(MobileDevice)))
    simple, simple_count = _simple_feed(db, now, {item.device_id for item in devices})
    statuses = [_device_view(item, now) for item in devices] + simple; since = now - timedelta(hours=24)
    count = db.scalar(select(func.count(MobileTelemetry.id)).where(MobileTelemetry.observed_at >= since)) or 0
    last = db.scalar(select(func.max(MobileTelemetry.observed_at)))
    cells = db.scalar(select(func.count(func.distinct(MobileGridAggregate.cell_id))).where(MobileGridAggregate.window_start >= since)) or 0
    open_items = db.scalar(select(func.count(MobileIntervention.id)).where(MobileIntervention.status != "resolved")) or 0
    return {"generated_at": now.isoformat(), "fleet": {"registered": len(statuses), "online": sum(x["status"] == "online" for x in statuses), "offline": sum(x["status"] != "online" for x in statuses)},
        "environment": {"observations_24h": count + simple_count, "observed_grid_cells_24h": cells, "last_observation_at": _utc(last).isoformat() if last else None},
        "operations": {"open_interventions": open_items}, "official_aqi": False}


@router.get("/vehicles")
def vehicles(db: Session = Depends(get_db)):
    """Return the device registry plus the newest accepted ESP32 sample per node."""
    now = utc_now()
    rows = list(db.scalars(select(MobileDevice).order_by(MobileDevice.vehicle_id)))
    latest_per_device = (
        select(
            MobileTelemetry.device_pk.label("device_pk"),
            func.max(MobileTelemetry.observed_at).label("observed_at"),
        )
        .group_by(MobileTelemetry.device_pk)
        .subquery()
    )
    latest_samples = list(db.scalars(
        select(MobileTelemetry).join(
            latest_per_device,
            and_(
                MobileTelemetry.device_pk == latest_per_device.c.device_pk,
                MobileTelemetry.observed_at == latest_per_device.c.observed_at,
            ),
        )
    ))
    sample_by_device = {sample.device_pk: sample for sample in latest_samples}
    devices = []
    for device in rows:
        view = _device_view(device, now)
        sample = sample_by_device.get(device.id)
        if sample:
            view["latest_reading"] = {
                "sequence_number": sample.sequence_number,
                "observed_at": _utc(sample.observed_at).isoformat(),
                "received_at": _utc(sample.received_at).isoformat(),
                "pm25_ugm3": sample.pm25_corrected,
                "pm10_ugm3": sample.pm10_corrected,
                "pm25_raw_ugm3": sample.pm25_raw,
                "pm10_raw_ugm3": sample.pm10_raw,
                "temperature_c": sample.temperature_c,
                "humidity_percent": sample.humidity_percent,
                "speed_kmph": sample.speed_kmph,
                "quality_score": sample.quality_score,
                "quality_flags": sample.quality_flags or [],
                "cell_id": sample.cell_id,
                "calibration_status": sample.calibration_status,
            }
        devices.append(view)
    devices.extend(_simple_feed(db, now, {device.device_id for device in rows})[0])
    return {"generated_at": now.isoformat(), "vehicles": devices}


@router.get("/heatmap")
def heatmap(hours: int = Query(2, ge=1, le=168), limit: int = Query(3000, ge=1, le=15000), db: Session = Depends(get_db)):
    now = utc_now(); cutoff = now - timedelta(hours=hours)
    rows = list(db.scalars(select(MobileGridAggregate).where(MobileGridAggregate.window_start >= cutoff).order_by(MobileGridAggregate.window_start.desc()).limit(limit)))
    cells = _cells_from_aggregates(rows, now); cells.sort(key=lambda x: x["pm25_mean_ugm3"], reverse=True)
    return {"generated_at": now.isoformat(), "window_hours": hours, "units": "µg/m³", "grid_resolution": "0.001 degree cells; approximately 100 m longitude by 111 m latitude near Lucknow; not road-segment map matching", "cells": cells, "official_aqi": False,
        "note": "Uncovered cells mean no recent mobile observation, not clean air."}


@router.get("/hotspots")
def hotspots(hours: int = Query(24, ge=1, le=168), min_samples: int = Query(3, ge=1, le=5000), limit: int = Query(30, ge=1, le=200), db: Session = Depends(get_db)):
    now = utc_now(); cutoff = now - timedelta(hours=hours)
    rows = list(db.scalars(select(MobileGridAggregate).where(MobileGridAggregate.window_start >= cutoff).order_by(MobileGridAggregate.window_start.desc()).limit(15000)))
    cells = [x for x in _cells_from_aggregates(rows, now) if x["sample_count"] >= min_samples]
    baseline = median([x["pm25_mean_ugm3"] for x in cells]) if cells else None; threshold = settings.mobile_pm25_alert_threshold
    for cell in cells:
        value = cell["pm25_mean_ugm3"]; local_spike = baseline is not None and value >= max(25.0, baseline * 1.5)
        cell["hotspot"] = value >= threshold or local_spike
        cell["signal"] = "threshold_exceeded" if value >= threshold else "local_spike" if local_spike else "within_comparison_band"
        cell["comparison_to_city_median"] = round(value / baseline, 2) if baseline and baseline > 0 else None
        cell["recommended_action"] = "inspect_dust_or_emission_sources" if cell["hotspot"] else "continue_monitoring"
    cells.sort(key=lambda x: (x["hotspot"], x["pm25_mean_ugm3"]), reverse=True)
    return {"generated_at": now.isoformat(), "window_hours": hours, "pm25_screening_threshold_ugm3": threshold,
        "city_median_pm25_ugm3": round(baseline, 2) if baseline is not None else None, "items": cells[:limit],
        "note": "Configurable operational screening, not official CPCB AQI categories or statutory exceedances."}


@router.get("/coverage")
def coverage(min_latitude: float | None = Query(None, ge=-90, le=90), min_longitude: float | None = Query(None, ge=-180, le=180),
             max_latitude: float | None = Query(None, ge=-90, le=90), max_longitude: float | None = Query(None, ge=-180, le=180),
             hours: int = Query(24, ge=1, le=168), gap_limit: int = Query(500, ge=1, le=2000), db: Session = Depends(get_db)):
    bounds = [min_latitude, min_longitude, max_latitude, max_longitude]
    if any(v is not None for v in bounds) and not all(v is not None for v in bounds):
        raise HTTPException(422, "Provide all four bounding box coordinates or none.")
    if all(v is not None for v in bounds) and (max_latitude <= min_latitude or max_longitude <= min_longitude):
        raise HTTPException(422, "Maximum bounds must exceed minimum bounds.")

    now = utc_now()
    since = now - timedelta(hours=hours)
    seen = set(db.scalars(select(MobileGridAggregate.cell_id).where(MobileGridAggregate.window_start >= since).distinct()))
    assets = list(db.scalars(select(SensitiveAsset).where(SensitiveAsset.is_active.is_(True))))
    online_vehicles = []
    for device in db.scalars(select(MobileDevice).where(MobileDevice.is_active.is_(True))):
        view = _device_view(device, now)
        if view["status"] == "online" and device.last_latitude is not None and device.last_longitude is not None:
            online_vehicles.append({
                "device_id": device.device_id, "vehicle_id": device.vehicle_id,
                "latitude": device.last_latitude, "longitude": device.last_longitude,
            })

    gaps = []
    expected = 0
    covered_in_area = 0
    if all(v is not None for v in bounds):
        lat0, lat1 = floor(min_latitude / GRID_DEGREES), floor(max_latitude / GRID_DEGREES)
        lon0, lon1 = floor(min_longitude / GRID_DEGREES), floor(max_longitude / GRID_DEGREES)
        grid_span = (lat1-lat0+1) * (lon1-lon0+1)
        if grid_span > MAX_COVERAGE_CELLS:
            raise HTTPException(413, f"Choose a smaller area; this one covers over {MAX_COVERAGE_CELLS:,} grid cells.")
        for yi in range(lat0, lat1+1):
            for xi in range(lon0, lon1+1):
                cell = f"{yi}:{xi}"
                lat, lon = grid_cell_center(cell)
                if not (min_latitude <= lat <= max_latitude and min_longitude <= lon <= max_longitude):
                    continue
                expected += 1
                if cell in seen:
                    covered_in_area += 1
                    continue
                asset_distance, asset = min(
                    ((haversine_m(lat, lon, item.latitude, item.longitude), item) for item in assets),
                    key=lambda item: item[0], default=(None, None),
                )
                vehicle_distance, vehicle = min(
                    ((haversine_m(lat, lon, item["latitude"], item["longitude"]), item) for item in online_vehicles),
                    key=lambda item: item[0], default=(None, None),
                )
                near_sensitive = asset_distance is not None and asset_distance <= 1000
                gaps.append({
                    "cell_id": cell, "center": {"latitude": lat, "longitude": lon},
                    "priority": "high_near_sensitive_asset" if near_sensitive else "monitoring_gap",
                    "priority_reason": "within_1km_of_sensitive_asset" if near_sensitive else "unobserved_grid_cell",
                    "nearest_sensitive_asset": ({"name": asset.name, "asset_type": asset.asset_type,
                        "distance_m": round(asset_distance)} if asset is not None else None),
                    "nearest_online_vehicle": ({"device_id": vehicle["device_id"], "vehicle_id": vehicle["vehicle_id"],
                        "distance_m": round(vehicle_distance)} if vehicle is not None else None),
                    "recommended_vehicle_id": vehicle["device_id"] if vehicle is not None else None,
                    "recommended_action": "route_next_available_sensor_vehicle_through_cell",
                })
        gaps.sort(key=lambda item: (
            0 if item["priority"] == "high_near_sensitive_asset" else 1,
            item["nearest_sensitive_asset"]["distance_m"] if item["nearest_sensitive_asset"] else float("inf"),
            item["nearest_online_vehicle"]["distance_m"] if item["nearest_online_vehicle"] else float("inf"),
        ))

    return {
        "generated_at": now.isoformat(), "window_hours": hours, "observed_cells": len(seen),
        "expected_cells_in_area": expected if all(v is not None for v in bounds) else None,
        "covered_cells_in_area": covered_in_area,
        "coverage_percent": round(covered_in_area / expected * 100, 2) if expected else None,
        "total_unobserved_cells": len(gaps), "unobserved_cells_returned": min(len(gaps), gap_limit),
        "online_sensor_vehicles": len(online_vehicles), "unobserved_cells": gaps[:gap_limit],
        "note": "This is a rough guide for planning drives. An empty square means nobody measured there, not that the air is clean. No vehicle is sent automatically.",
    }


@router.post("/assets", status_code=201)
def create_asset(payload: SensitiveAssetIn, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    _require_admin_key(x_iot_admin_key)
    asset = SensitiveAsset(public_id=str(uuid.uuid4()), name=payload.name, asset_type=payload.asset_type, latitude=payload.latitude,
        longitude=payload.longitude, radius_m=payload.radius_m, metadata_json=payload.metadata)
    db.add(asset); db.commit(); db.refresh(asset)
    return {"success": True, "asset": {"id": asset.id, "public_id": asset.public_id, "name": asset.name, "asset_type": asset.asset_type,
        "latitude": asset.latitude, "longitude": asset.longitude, "radius_m": asset.radius_m}}


@router.get("/assets/impact")
def asset_impact(hours: int = Query(6, ge=1, le=168), db: Session = Depends(get_db)):
    now = utc_now(); cutoff = now - timedelta(hours=hours)
    assets = list(db.scalars(select(SensitiveAsset).where(SensitiveAsset.is_active.is_(True)).order_by(SensitiveAsset.asset_type, SensitiveAsset.name)))
    result = []
    for asset in assets:
        dlat = asset.radius_m / 111000.0; dlon = asset.radius_m / max(1.0, 111000.0 * abs(cos(radians(asset.latitude))))
        candidates = list(db.scalars(select(MobileTelemetry).where(MobileTelemetry.observed_at >= cutoff, MobileTelemetry.quality_score >= 50,
            MobileTelemetry.latitude.between(asset.latitude-dlat, asset.latitude+dlat), MobileTelemetry.longitude.between(asset.longitude-dlon, asset.longitude+dlon)).order_by(MobileTelemetry.observed_at.desc()).limit(3000)))
        nearby = [x for x in candidates if haversine_m(asset.latitude, asset.longitude, x.latitude, x.longitude) <= asset.radius_m]
        values = [x.pm25_corrected for x in nearby]; avg = mean(values) if values else None; peak = max(values) if values else None
        calibrated = sum(x.calibration_status == "reference_calibrated" for x in nearby) / len(nearby) if nearby else None
        latest = max((_utc(x.observed_at) for x in nearby), default=None)
        result.append({"asset": {"public_id": asset.public_id, "name": asset.name, "asset_type": asset.asset_type,
            "location": {"latitude": asset.latitude, "longitude": asset.longitude}, "radius_m": asset.radius_m},
            "air_quality": {"status": "no_recent_mobile_observation" if not nearby else "measured_reference_calibrated" if calibrated >= 0.8 else "measured_indicative",
                "average_pm25_ugm3": round(avg, 2) if avg is not None else None, "peak_sampled_pm25_ugm3": round(peak, 2) if peak is not None else None,
                "observations": len(nearby), "reference_calibrated_share_percent": round(calibrated*100, 1) if calibrated is not None else None,
                "latest_observation_at": latest.isoformat() if latest else None,
                "advisory_signal": "review_exposure_and_sources" if avg is not None and avg >= settings.mobile_pm25_alert_threshold else "monitor" if avg is not None else "coverage_needed",
                "official_aqi": False}})
    return {"generated_at": now.isoformat(), "window_hours": hours, "assets": result,
        "note": "Exposure screening around registered sensitive locations, not a health diagnosis or official AQI reading."}


@router.post("/interventions/evaluate")
def evaluate_interventions(days: int = Query(7, ge=1, le=30), x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    _require_admin_key(x_iot_admin_key)
    now = utc_now(); cutoff = now - timedelta(days=days); threshold = settings.mobile_pm25_alert_threshold
    rows = list(db.execute(select(MobileTelemetry.cell_id, MobileTelemetry.pm25_corrected, MobileTelemetry.observed_at,
        MobileTelemetry.quality_score).where(MobileTelemetry.observed_at >= cutoff, MobileTelemetry.quality_score >= 70).limit(200000)))
    grouped: dict[tuple[str, str], list[tuple[float, datetime]]] = defaultdict(list)
    for cell, pm25, at, _quality in rows:
        at = _utc(at); grouped[(cell, at.date().isoformat())].append((float(pm25), at))
    cell_days: dict[str, list[tuple[str, float, int, datetime]]] = defaultdict(list)
    for (cell, day), vals in grouped.items():
        if len(vals) >= 3: cell_days[cell].append((day, mean(x[0] for x in vals), len(vals), max(x[1] for x in vals)))
    changed = []
    for cell, days_data in cell_days.items():
        elevated = [x for x in days_data if x[1] >= threshold]
        if len(elevated) < 2 and max((x[1] for x in days_data), default=0) < threshold * 1.5: continue
        recurring = len(elevated) >= 2; latest = max(x[3] for x in elevated or days_data)
        fingerprint = f"mobile-pm25-hotspot:{cell}"; row = db.scalar(select(MobileIntervention).where(MobileIntervention.fingerprint == fingerprint))
        lat, lon = grid_cell_center(cell); daily = {x[0]: round(x[1], 2) for x in elevated}
        evidence = {"threshold_ugm3": threshold, "daily_means_ugm3": daily, "elevated_days": [x[0] for x in elevated],
            "observations": sum(x[2] for x in days_data), "window_days": days, "source": "mobile bus sensors",
            "caveat": "Reference co-location is required before statutory or enforcement conclusions."}
        actions = [
            {"code": "inspect_road_dust", "label": "Inspect road dust, shoulders and nearby construction activity"},
            {"code": "review_traffic_idling", "label": "Review idling and congestion patterns on this corridor"},
            {"code": "verify_with_reference", "label": "Schedule a reference-station co-location check"},
            {"code": "repeat_mobile_pass", "label": "Send another sensor vehicle pass to confirm the hotspot"},
        ]
        summary = f"Mobile PM2.5 crossed the configured {threshold:.1f} µg/m³ screening threshold on {len(elevated)} day(s). This is an investigation lead, not official AQI."
        severity = "high" if recurring or max(x[1] for x in days_data) >= threshold*1.5 else "medium"
        if row:
            row.title = "Recurring mobile PM2.5 hotspot" if recurring else "Acute mobile PM2.5 spike"; row.severity = severity
            row.status = "open" if row.status == "resolved" else row.status; row.summary = summary; row.evidence = evidence
            row.recommended_actions = actions; row.last_detected_at = latest; changed.append({"id": row.id, "action": "updated", "cell_id": cell})
        else:
            row = MobileIntervention(public_id=str(uuid.uuid4()), fingerprint=fingerprint, title="Recurring mobile PM2.5 hotspot" if recurring else "Acute mobile PM2.5 spike",
                category="air_quality_hotspot", severity=severity, status="open", cell_id=cell, latitude=lat, longitude=lon,
                summary=summary, evidence=evidence, recommended_actions=actions, last_detected_at=latest)
            db.add(row); db.flush(); changed.append({"id": row.id, "action": "created", "cell_id": cell})
    db.commit()
    return {"success": True, "evaluated_observations": len(rows), "candidate_cells": len(cell_days), "interventions_created_or_updated": len(changed),
        "items": changed, "threshold_ugm3": threshold,
        "note": "Interventions create operator review tasks only. No vehicles, signals or roads are controlled automatically."}


@router.get("/interventions")
def interventions(status_filter: str = Query("open", alias="status", pattern="^(open|acknowledged|resolved|all)$"), limit: int = Query(100, ge=1, le=500), db: Session = Depends(get_db)):
    query = select(MobileIntervention).order_by(MobileIntervention.last_detected_at.desc()).limit(limit)
    if status_filter != "all": query = query.where(MobileIntervention.status == status_filter)
    return {"items": [{"id": x.id, "public_id": x.public_id, "title": x.title, "category": x.category, "severity": x.severity,
        "status": x.status, "cell_id": x.cell_id, "location": {"latitude": x.latitude, "longitude": x.longitude},
        "summary": x.summary, "evidence": x.evidence, "recommended_actions": x.recommended_actions,
        "last_detected_at": _utc(x.last_detected_at).isoformat()} for x in db.scalars(query)]}


@router.patch("/interventions/{intervention_id}")
def update_intervention(intervention_id: int, payload: InterventionUpdateIn, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    _require_admin_key(x_iot_admin_key)
    row = db.get(MobileIntervention, intervention_id)
    if not row: raise HTTPException(404, "Intervention not found.")
    row.status = payload.status
    if payload.resolution_note: row.evidence = {**(row.evidence or {}), "operator_note": payload.resolution_note}
    row.updated_at = utc_now(); db.commit()
    return {"success": True, "id": row.id, "status": row.status}


@router.patch("/devices/{device_id}/calibration")
def update_calibration(device_id: str, payload: DeviceCalibrationIn, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    _require_admin_key(x_iot_admin_key)
    row = db.scalar(select(MobileDevice).where(MobileDevice.device_id == device_id))
    if not row: raise HTTPException(404, "Device not found.")
    row.calibration_status = payload.calibration_status; row.pm25_slope = payload.pm25_slope; row.pm25_offset = payload.pm25_offset
    row.pm10_slope = payload.pm10_slope; row.pm10_offset = payload.pm10_offset
    row.metadata_json = {**(row.metadata_json or {}), "calibration_note": payload.calibration_note, "calibration_updated_at": utc_now().isoformat()}
    db.commit()
    return {"success": True, "device": _device_view(row), "note": "Calibration changes apply to new telemetry only; stored readings preserve their original correction status."}


@router.post("/devices/{device_id}/rotate-key")
def rotate_key(device_id: str, x_iot_admin_key: str | None = Header(None, alias="X-IoT-Admin-Key"), db: Session = Depends(get_db)):
    _require_admin_key(x_iot_admin_key)
    row = db.scalar(select(MobileDevice).where(MobileDevice.device_id == device_id))
    if not row: raise HTTPException(404, "Device not found.")
    secret = secrets.token_urlsafe(32); row.key_hash = _hash_secret(secret); db.commit()
    return {"success": True, "device_id": device_id, "device_key": secret, "note": "Previous key invalidated; this secret is shown once."}
