"""archive three old equal-split drafts and add a Lucknow junction

The drafts are archived, not deleted: they leave the lists but stay in the database. Downgrade puts them back.

Revision ID: a17c5e90b2d4
Revises: d4e7b6a91c20
Create Date: 2027-01-02
"""
from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa

revision = "a17c5e90b2d4"
down_revision = "d4e7b6a91c20"
branch_labels = None
depends_on = None

# Made in December before roads could be marked, so both roads got equal green. Named one by one, so nothing else is touched.
OLD_DRAFTS = {
    "c27c05a2-5cb3-427a-bcf1-1c33d629e5c6": "simulated",
    "7d6072a9-ebb9-4e65-9112-d54f677b84ce": "simulated",
    "dbadfc43-bef8-4f0f-8498-67f6dabb3235": "approved",
}
JUNCTION = "lucknow-hazratganj-crossing"

plans = sa.table("signal_plans", sa.column("public_id", sa.String), sa.column("status", sa.String), sa.column("updated_at", sa.DateTime(timezone=True)))
stamps = (sa.column("created_at", sa.DateTime(timezone=True)), sa.column("updated_at", sa.DateTime(timezone=True)))
clusters = sa.table("city_clusters", sa.column("id", sa.Integer), sa.column("external_id", sa.String), sa.column("name", sa.String), sa.column("city", sa.String),
                    sa.column("status", sa.String), sa.column("config", sa.JSON), *stamps)
stamps = (sa.column("created_at", sa.DateTime(timezone=True)), sa.column("updated_at", sa.DateTime(timezone=True)))
junctions = sa.table("junctions", sa.column("id", sa.Integer), sa.column("external_id", sa.String), sa.column("name", sa.String), sa.column("cluster_id", sa.Integer),
                     sa.column("latitude", sa.Float), sa.column("longitude", sa.Float), sa.column("status", sa.String), sa.column("lane_count", sa.Integer),
                     sa.column("baseline_cycle_seconds", sa.Integer), sa.column("configuration", sa.JSON), *stamps)


def upgrade() -> None:
    bind, now = op.get_bind(), datetime.now(timezone.utc)
    for public_id, status in OLD_DRAFTS.items():
        bind.execute(plans.update().where(plans.c.public_id == public_id, plans.c.status == status).values(status="archived", updated_at=now))

    city = sa.select(clusters.c.id).where(clusters.c.external_id == "lucknow-reference-city")
    if bind.execute(city).first() is None:
        bind.execute(clusters.insert().values(external_id="lucknow-reference-city", name="Lucknow Reference Network", city="Lucknow", status="degraded",
                                              config={"note": "Reference junction only. No signal controller or camera is connected."}, created_at=now, updated_at=now))
    if bind.execute(sa.select(junctions.c.id).where(junctions.c.external_id == JUNCTION)).first() is None:
        bind.execute(junctions.insert().values(
            external_id=JUNCTION, name="Hazratganj Crossing, Lucknow", cluster_id=bind.execute(city).scalar_one(), latitude=26.8469, longitude=80.9466,
            status="reference", lane_count=4, baseline_cycle_seconds=90, created_at=now, updated_at=now,
            configuration={"reference_only": True, "district": "Lucknow", "source": "https://www.openstreetmap.org", "coordinates_precision": "approximate", "telemetry_connected": False,
                           "note": "Approximate map position of the crossing. Lanes and cycle are defaults, not surveyed."}))


def downgrade() -> None:
    bind = op.get_bind()
    for public_id, status in OLD_DRAFTS.items():
        bind.execute(plans.update().where(plans.c.public_id == public_id, plans.c.status == "archived").values(status=status))
    bind.execute(junctions.delete().where(junctions.c.external_id == JUNCTION))
    bind.execute(clusters.delete().where(clusters.c.external_id == "lucknow-reference-city"))
