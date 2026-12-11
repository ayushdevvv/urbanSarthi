"""Add or adopt persisted traffic analysis reports.

Revision ID: 4fa8c8210d31
Revises: e77103841fd2
Create Date: 2026-11-13

The project has two historical branches that can both introduce
traffic_analysis_reports. This revision is deliberately additive: if the other
branch (or an older app release) has already created the table, validate the
model-required columns and add only missing indexes instead of failing with a
second CREATE TABLE. It never drops or rewrites report rows.
"""
from alembic import op
import sqlalchemy as sa

revision = "4fa8c8210d31"
down_revision = "e77103841fd2"
branch_labels = None
depends_on = None

_TABLE = "traffic_analysis_reports"
_REQUIRED = {
    "id", "public_id", "report_type", "junction_id", "source_name",
    "result", "created_by_user_id", "created_at", "updated_at",
}
_INDEXES = (
    ("ix_traffic_analysis_reports_public_id", ("public_id",), True),
    ("ix_traffic_analysis_reports_report_type", ("report_type",), False),
    ("ix_traffic_analysis_reports_status", ("status",), False),
    ("ix_traffic_analysis_reports_junction_id", ("junction_id",), False),
    ("ix_traffic_report_created", ("created_at",), False),
)


def _create_table() -> None:
    op.create_table(
        _TABLE,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("public_id", sa.String(length=36), nullable=False),
        sa.Column("report_type", sa.String(length=40), nullable=False, server_default="traffic_analysis"),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("source_name", sa.String(length=180), nullable=False, server_default="Traffic evidence"),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="completed"),
        sa.Column("junction_id", sa.Integer(), sa.ForeignKey("junctions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_by_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("source_observed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("evidence", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("result", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("provenance", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table(_TABLE):
        _create_table()
        inspector = sa.inspect(bind)

    columns = {column["name"] for column in inspector.get_columns(_TABLE)}
    missing = sorted(_REQUIRED - columns)
    if missing:
        raise RuntimeError(
            f"Cannot adopt {_TABLE}: required columns missing: {', '.join(missing)}. "
            "Existing report data was not modified. Review the deployed schema first."
        )

    for index_name, index_columns, unique in _INDEXES:
        # Some historical table variants do not contain the optional `status`
        # column. The current ORM does not use it, so do not fabricate it just
        # to install a legacy convenience index.
        if not set(index_columns).issubset(columns):
            continue
        current = {item["name"]: item for item in sa.inspect(bind).get_indexes(_TABLE)}
        if index_name in current:
            actual = current[index_name]
            if tuple(actual.get("column_names") or ()) != index_columns or bool(actual.get("unique")) != unique:
                raise RuntimeError(f"Index {index_name} exists with a conflicting definition; no data was changed.")
            continue
        op.create_index(index_name, _TABLE, list(index_columns), unique=unique)


def downgrade() -> None:
    # This migration may have adopted a table created by another branch or an
    # older release. Destructive rollback is intentionally left to an explicit
    # operator-managed backup/restore procedure.
    pass
