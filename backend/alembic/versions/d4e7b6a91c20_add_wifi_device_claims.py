"""Add one-time mobile node claim-code enrollment for Wi-Fi captive portal setup.

Revision ID: d4e7b6a91c20
Revises: f31b9c6d20e7
"""
from alembic import op
import sqlalchemy as sa

revision = "d4e7b6a91c20"
down_revision = "f31b9c6d20e7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("mobile_devices", sa.Column("claim_code_hash", sa.String(length=64), nullable=True))
    op.add_column("mobile_devices", sa.Column("claim_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("mobile_devices", sa.Column("claim_used_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("mobile_devices", sa.Column("setup_ap_ssid", sa.String(length=80), nullable=True))


def downgrade() -> None:
    op.drop_column("mobile_devices", "setup_ap_ssid")
    op.drop_column("mobile_devices", "claim_used_at")
    op.drop_column("mobile_devices", "claim_expires_at")
    op.drop_column("mobile_devices", "claim_code_hash")
