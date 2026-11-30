"""Add citizen reputation points on users and append-only reputation_events ledger."""

from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None

REASONS = (
    "yolo_invalidated_photo",
    "yolo_false_positive_refund",
    "report_rejected",
    "report_admitted",
    "issue_resolved",
    "upvote_received",
    "upvote_removed",
)


def upgrade() -> None:
    allowed = ", ".join(f"'{reason}'" for reason in REASONS)
    op.execute(f"""
        ALTER TABLE users
            ADD COLUMN reputation_points integer NOT NULL DEFAULT 100
            CHECK (reputation_points BETWEEN 0 AND 100);

        CREATE TABLE reputation_events (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            delta integer NOT NULL CHECK (delta <> 0),
            balance_after integer NOT NULL CHECK (balance_after BETWEEN 0 AND 100),
            reason_code text NOT NULL CHECK (reason_code IN ({allowed})),
            report_id uuid REFERENCES reports(id),
            issue_id uuid REFERENCES issues(id),
            actor_id uuid REFERENCES users(id),
            idempotency_key text UNIQUE,
            details jsonb NOT NULL DEFAULT '{{}}'::jsonb,
            created_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE INDEX reputation_events_user_created_idx
            ON reputation_events (user_id, created_at DESC);
        CREATE INDEX reputation_events_report_idx
            ON reputation_events (report_id) WHERE report_id IS NOT NULL;

        CREATE TRIGGER reputation_events_immutable
            BEFORE UPDATE OR DELETE ON reputation_events
            FOR EACH ROW EXECUTE FUNCTION immutable_event_history();

        ALTER TABLE reputation_events ENABLE ROW LEVEL SECURITY;
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                REVOKE ALL ON reputation_events FROM anon;
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                REVOKE ALL ON reputation_events FROM authenticated;
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("""
        DROP TRIGGER IF EXISTS reputation_events_immutable ON reputation_events;
        DROP TABLE IF EXISTS reputation_events;
        ALTER TABLE users DROP COLUMN IF EXISTS reputation_points;
    """)
