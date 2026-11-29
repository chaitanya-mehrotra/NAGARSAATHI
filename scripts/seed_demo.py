from app.bengaluru_coverage import activate_bengaluru_coverage
from app.database import create_database_engine
from app.demo_seed import seed_foundation
from app.settings import Settings


def main() -> None:
    settings = Settings()
    engine = create_database_engine(settings)
    with engine.begin() as connection:
        pilot_id = seed_foundation(connection, settings)
        reopened = activate_bengaluru_coverage(connection)
    engine.dispose()
    print(f"Seeded demo foundation {pilot_id} and activated Greater Bengaluru. Reopened reports: {reopened}.")


if __name__ == "__main__":
    main()
