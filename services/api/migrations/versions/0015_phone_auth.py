"""Add verified phone number and Supabase user ID mapping to users.

Prepared locally for review; apply with `alembic upgrade head` once approved.
Adds nullable unique columns to the existing `users` table (which already has RLS enabled via 0013).
"""

from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_e164 text;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_user_id uuid;
        CREATE UNIQUE INDEX IF NOT EXISTS users_phone_e164_uidx
            ON users (phone_e164) WHERE phone_e164 IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS users_supabase_user_id_uidx
            ON users (supabase_user_id) WHERE supabase_user_id IS NOT NULL;
    """)


def downgrade() -> None:
    op.execute("""
        DROP INDEX IF EXISTS users_supabase_user_id_uidx;
        DROP INDEX IF EXISTS users_phone_e164_uidx;
        ALTER TABLE users DROP COLUMN IF EXISTS supabase_user_id;
        ALTER TABLE users DROP COLUMN IF EXISTS phone_verified;
        ALTER TABLE users DROP COLUMN IF EXISTS phone_e164;
    """)
