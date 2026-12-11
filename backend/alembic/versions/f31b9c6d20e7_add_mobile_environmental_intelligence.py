"""Add authenticated mobile air sensing and decision intelligence tables.

Revision ID: f31b9c6d20e7
Revises: 3d6c2fa18b41, 7d12b413a9f0, b31a2026111313, c6b5d4e3f2a1
"""
from alembic import op
import sqlalchemy as sa

revision = "f31b9c6d20e7"
down_revision = ("3d6c2fa18b41", "7d12b413a9f0", "b31a2026111313", "c6b5d4e3f2a1")
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mobile_devices",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("device_id", sa.String(80), nullable=False),
        sa.Column("vehicle_id", sa.String(80), nullable=False),
        sa.Column("vehicle_type", sa.String(40), nullable=False),
        sa.Column("display_name", sa.String(160), nullable=False),
        sa.Column("sensor_model", sa.String(80), nullable=False),
        sa.Column("firmware_version", sa.String(40), nullable=True),
        sa.Column("key_hash", sa.String(64), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("calibration_status", sa.String(30), nullable=False),
        sa.Column("pm25_slope", sa.Float(), nullable=False),
        sa.Column("pm25_offset", sa.Float(), nullable=False),
        sa.Column("pm10_slope", sa.Float(), nullable=False),
        sa.Column("pm10_offset", sa.Float(), nullable=False),
        sa.Column("sampling_interval_seconds", sa.Integer(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_telemetry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_latitude", sa.Float(), nullable=True),
        sa.Column("last_longitude", sa.Float(), nullable=True),
        sa.Column("last_pm25", sa.Float(), nullable=True),
        sa.Column("last_pm10", sa.Float(), nullable=True),
        sa.Column("battery_voltage", sa.Float(), nullable=True),
        sa.Column("signal_rssi", sa.Integer(), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("device_id", name="uq_mobile_devices_device_id"),
    )
    op.create_index("ix_mobile_devices_device_id", "mobile_devices", ["device_id"])
    op.create_index("ix_mobile_devices_vehicle_id", "mobile_devices", ["vehicle_id"])
    op.create_index("ix_mobile_devices_vehicle_type", "mobile_devices", ["vehicle_type"])
    op.create_index("ix_mobile_devices_is_active", "mobile_devices", ["is_active"])
    op.create_index("ix_mobile_devices_last_seen_at", "mobile_devices", ["last_seen_at"])

    op.create_table(
        "mobile_telemetry",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("device_pk", sa.Integer(), sa.ForeignKey("mobile_devices.id", ondelete="CASCADE"), nullable=False),
        sa.Column("device_id", sa.String(80), nullable=False),
        sa.Column("vehicle_id", sa.String(80), nullable=False),
        sa.Column("sequence_number", sa.Integer(), nullable=False),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("pm25_raw", sa.Float(), nullable=False),
        sa.Column("pm10_raw", sa.Float(), nullable=False),
        sa.Column("pm25_corrected", sa.Float(), nullable=False),
        sa.Column("pm10_corrected", sa.Float(), nullable=False),
        sa.Column("temperature_c", sa.Float(), nullable=True),
        sa.Column("humidity_percent", sa.Float(), nullable=True),
        sa.Column("speed_kmph", sa.Float(), nullable=True),
        sa.Column("battery_voltage", sa.Float(), nullable=True),
        sa.Column("signal_rssi", sa.Integer(), nullable=True),
        sa.Column("quality_score", sa.Integer(), nullable=False),
        sa.Column("quality_flags", sa.JSON(), nullable=False),
        sa.Column("calibration_status", sa.String(30), nullable=False),
        sa.Column("cell_id", sa.String(40), nullable=False),
        sa.UniqueConstraint("device_pk", "sequence_number", name="uq_mobile_telemetry_device_sequence"),
    )
    for col in ("device_pk", "device_id", "vehicle_id", "observed_at", "received_at", "quality_score", "cell_id"):
        op.create_index(f"ix_mobile_telemetry_{col}", "mobile_telemetry", [col])
    op.create_index("ix_mobile_telemetry_cell_time", "mobile_telemetry", ["cell_id", "observed_at"])
    op.create_index("ix_mobile_telemetry_bbox_time", "mobile_telemetry", ["observed_at", "latitude", "longitude"])

    op.create_table(
        "mobile_grid_aggregates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("cell_id", sa.String(40), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("pm25_mean", sa.Float(), nullable=False),
        sa.Column("pm10_mean", sa.Float(), nullable=False),
        sa.Column("pm25_peak", sa.Float(), nullable=False),
        sa.Column("sample_count", sa.Integer(), nullable=False),
        sa.Column("calibrated_count", sa.Integer(), nullable=False),
        sa.Column("device_ids", sa.JSON(), nullable=False),
        sa.Column("latest_observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("cell_id", "window_start", name="uq_mobile_grid_cell_window"),
    )
    op.create_index("ix_mobile_grid_aggregates_cell_id", "mobile_grid_aggregates", ["cell_id"])
    op.create_index("ix_mobile_grid_aggregates_window_start", "mobile_grid_aggregates", ["window_start"])
    op.create_index("ix_mobile_grid_window_cell", "mobile_grid_aggregates", ["window_start", "cell_id"])

    op.create_table(
        "sensitive_assets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("public_id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(180), nullable=False),
        sa.Column("asset_type", sa.String(40), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("radius_m", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("metadata_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("public_id", name="uq_sensitive_assets_public_id"),
    )
    op.create_index("ix_sensitive_assets_public_id", "sensitive_assets", ["public_id"])
    op.create_index("ix_sensitive_assets_asset_type", "sensitive_assets", ["asset_type"])
    op.create_index("ix_sensitive_assets_is_active", "sensitive_assets", ["is_active"])
    op.create_index("ix_sensitive_assets_location", "sensitive_assets", ["latitude", "longitude"])

    op.create_table(
        "mobile_interventions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("public_id", sa.String(36), nullable=False),
        sa.Column("fingerprint", sa.String(120), nullable=False),
        sa.Column("title", sa.String(180), nullable=False),
        sa.Column("category", sa.String(50), nullable=False),
        sa.Column("severity", sa.String(24), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("cell_id", sa.String(40), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("recommended_actions", sa.JSON(), nullable=False),
        sa.Column("last_detected_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("public_id", name="uq_mobile_interventions_public_id"),
        sa.UniqueConstraint("fingerprint", name="uq_mobile_interventions_fingerprint"),
    )
    op.create_index("ix_mobile_interventions_public_id", "mobile_interventions", ["public_id"])
    op.create_index("ix_mobile_interventions_fingerprint", "mobile_interventions", ["fingerprint"])
    op.create_index("ix_mobile_interventions_category", "mobile_interventions", ["category"])
    op.create_index("ix_mobile_interventions_severity", "mobile_interventions", ["severity"])
    op.create_index("ix_mobile_interventions_status", "mobile_interventions", ["status"])
    op.create_index("ix_mobile_interventions_cell_id", "mobile_interventions", ["cell_id"])
    op.create_index("ix_mobile_interventions_status_severity", "mobile_interventions", ["status", "severity"])


def downgrade() -> None:
    op.drop_table("mobile_interventions")
    op.drop_table("sensitive_assets")
    op.drop_table("mobile_grid_aggregates")
    op.drop_table("mobile_telemetry")
    op.drop_table("mobile_devices")
