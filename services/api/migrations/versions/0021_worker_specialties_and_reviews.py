"""Add worker specialty categories, team names, and citizen repair reviews."""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE users
            ADD COLUMN IF NOT EXISTS specialty_categories text[] NOT NULL DEFAULT '{}'::text[],
            ADD COLUMN IF NOT EXISTS team_name text;

        CREATE TABLE IF NOT EXISTS repair_reviews (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
            resolution_record_id uuid REFERENCES resolution_records(id) ON DELETE SET NULL,
            reviewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
            satisfied boolean NOT NULL DEFAULT true,
            comment text,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (issue_id, reviewer_id)
        );

        CREATE INDEX IF NOT EXISTS repair_reviews_issue_created_idx
            ON repair_reviews (issue_id, created_at DESC);

        ALTER TABLE repair_reviews ENABLE ROW LEVEL SECURITY;
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                REVOKE ALL ON repair_reviews FROM anon;
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                REVOKE ALL ON repair_reviews FROM authenticated;
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE IF EXISTS repair_reviews;
        ALTER TABLE users
            DROP COLUMN IF EXISTS team_name,
            DROP COLUMN IF EXISTS specialty_categories;
    """)
