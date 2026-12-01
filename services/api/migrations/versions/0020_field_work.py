"""Field work evidence for the worker mobile app.

A completed repair now records the worker's checklist answers and where and when the
completion photos were taken, so the audit trail and reports can show them.
"""

from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE resolution_records
            ADD COLUMN checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
            ADD COLUMN completion_point geography(Point,4326),
            ADD COLUMN completion_accuracy_m double precision
                CHECK (completion_accuracy_m IS NULL OR completion_accuracy_m >= 0),
            ADD COLUMN distance_from_issue_m double precision
                CHECK (distance_from_issue_m IS NULL OR distance_from_issue_m >= 0),
            ADD COLUMN device_captured_at timestamptz;
        CREATE INDEX IF NOT EXISTS resolution_records_operator_idx
            ON resolution_records (operator_id, repaired_at);
    """)


def downgrade() -> None:
    op.execute("""
        DROP INDEX IF EXISTS resolution_records_operator_idx;
        ALTER TABLE resolution_records
            DROP COLUMN device_captured_at,
            DROP COLUMN distance_from_issue_m,
            DROP COLUMN completion_accuracy_m,
            DROP COLUMN completion_point,
            DROP COLUMN checklist;
    """)
