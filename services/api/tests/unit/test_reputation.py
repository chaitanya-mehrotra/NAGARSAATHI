import pytest
from app.domain.reputation import priority_multiplier, reputation_tier


@pytest.mark.parametrize(
    ("points", "expected_tier"),
    [
        (0, "low"),
        (39, "low"),
        (40, "watch"),
        (79, "watch"),
        (80, "good"),
        (100, "good"),
    ],
)
def test_reputation_tier_boundaries(points, expected_tier):
    assert reputation_tier(points) == expected_tier


@pytest.mark.parametrize(
    ("points", "expected_mult"),
    [
        (None, 1.0),
        (0, 0.65),
        (20, 0.75),
        (40, 0.85),
        (60, 0.925),
        (80, 1.0),
        (100, 1.0),
    ],
)
def test_priority_multiplier_curve(points, expected_mult):
    assert priority_multiplier(points) == pytest.approx(expected_mult)
