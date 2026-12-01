"""Unit tests for the 7 specialized demo workers and category assignment coverage."""

from pathlib import Path

import yaml
from app.domain.assignment import DEMO_WORKERS, DEMO_WORKERS_BY_KEY


def test_demo_workers_count_and_split() -> None:
    assert len(DEMO_WORKERS) == 7
    assert len(DEMO_WORKERS_BY_KEY) == 7

    pothole_workers = [w for w in DEMO_WORKERS if "pothole" in w.categories]
    water_workers = [w for w in DEMO_WORKERS if "waterlogging" in w.categories]
    electrical_workers = [w for w in DEMO_WORKERS if "electric_pole_fallen" in w.categories]
    garbage_workers = [w for w in DEMO_WORKERS if "garbage_accumulation" in w.categories]
    civic_workers = [w for w in DEMO_WORKERS if "sewage_overflow" in w.categories]

    assert len(pothole_workers) == 2
    assert len(water_workers) == 2
    assert len(electrical_workers) == 1
    assert len(garbage_workers) == 1
    assert len(civic_workers) == 1


def test_demo_workers_unique_identities() -> None:
    keys = [w.key for w in DEMO_WORKERS]
    emails = [w.email for w in DEMO_WORKERS]
    phones = [w.phone for w in DEMO_WORKERS]
    assert len(set(keys)) == len(DEMO_WORKERS)
    assert len(set(emails)) == len(DEMO_WORKERS)
    assert len(set(phones)) == len(DEMO_WORKERS)


def test_demo_workers_cover_all_configured_categories() -> None:
    repo_root = Path(__file__).resolve().parents[4]
    categories_yaml = yaml.safe_load((repo_root / "config" / "categories.yaml").read_text())
    configured = {item["code"] for item in categories_yaml.get("categories", [])}
    covered = {category for w in DEMO_WORKERS for category in w.categories}
    missing = configured - covered
    assert not missing, f"Categories without a matching demo worker: {missing}"
