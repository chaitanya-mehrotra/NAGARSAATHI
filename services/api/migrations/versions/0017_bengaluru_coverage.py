"""Support corporation multipolygons and activate Greater Bengaluru coverage."""

from alembic import op
from sqlalchemy import text

from app.bengaluru_coverage import VERSION, activate_bengaluru_coverage

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE areas ALTER COLUMN geom TYPE geometry(Geometry,4326);
        ALTER TABLE areas ADD CONSTRAINT areas_polygonal
            CHECK (GeometryType(geom) IN ('POLYGON', 'MULTIPOLYGON'));
    """)
    activate_bengaluru_coverage(op.get_bind())


def downgrade() -> None:
    if op.get_bind().execute(
        text("SELECT EXISTS (SELECT 1 FROM pilots WHERE boundary_version=:version)"),
        {"version": VERSION},
    ).scalar_one():
        raise RuntimeError("Remove or migrate Greater Bengaluru records before downgrading")
    op.execute("""
        ALTER TABLE areas DROP CONSTRAINT areas_polygonal;
        ALTER TABLE areas ALTER COLUMN geom TYPE geometry(Polygon,4326);
    """)
