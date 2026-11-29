"""Store one upvote per complaint and citizen."""

from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE complaint_upvotes (
            report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
            voter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            PRIMARY KEY (report_id, voter_id)
        );
        CREATE INDEX reports_live_point_gist ON reports USING gist (confirmed_point)
            WHERE deleted_at IS NULL;
        ALTER TABLE complaint_upvotes ENABLE ROW LEVEL SECURITY;
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                REVOKE ALL ON complaint_upvotes FROM anon;
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                REVOKE ALL ON complaint_upvotes FROM authenticated;
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.drop_index("reports_live_point_gist", table_name="reports")
    op.drop_table("complaint_upvotes")
