from alembic import op
import sqlalchemy as sa
revision='fieldlive20261212'
down_revision=None
branch_labels=None
depends_on=None
def upgrade():
    op.create_table('field_live',sa.Column('id',sa.Integer(),primary_key=True),sa.Column('device_id',sa.String(80),nullable=False),sa.Column('received_at',sa.String(40),nullable=False),sa.Column('payload',sa.Text(),nullable=False))
    op.create_index('ix_field_live_device','field_live',['device_id','id'])
def downgrade():
    op.drop_table('field_live')
