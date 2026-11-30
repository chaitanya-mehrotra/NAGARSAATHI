"""Record the Content Credentials check with each photo validation result."""

from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE validation_results ADD COLUMN photo_origin text
          CHECK (photo_origin IN ('ai_generated', 'ai_edited', 'unverified'))
    """)


def downgrade() -> None:
    op.drop_column("validation_results", "photo_origin")
