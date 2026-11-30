import pytest
from app.domain.checklists import checklist_for, checklist_problems
from app.routes.workers_routes import normalize_phone
from fastapi import HTTPException


def test_every_category_has_required_items_and_unique_codes():
    for category in (
        "pothole",
        "waterlogging",
        "both",
        "garbage_accumulation",
        "sewage_overflow",
        "streetlight_failure",
        "electric_pole_fallen",
        "other_civic_issue",
    ):
        items = checklist_for(category)
        codes = [item["code"] for item in items]
        assert len(codes) == len(set(codes))
        assert any(item["required"] for item in items)


def test_checklist_problems_lists_missing_required_and_unknown_items():
    complete = {item["code"]: True for item in checklist_for("pothole")}
    assert checklist_problems("pothole", complete) == []
    # Optional items may be left unticked.
    assert checklist_problems("pothole", {**complete, "site_safe": False}) == []
    missing = checklist_problems("pothole", {**complete, "pothole_filled": False})
    assert missing == ["Pothole filled and compacted"]
    assert checklist_problems("pothole", {**complete, "invented": True}) == [
        "Unknown checklist item: invented"
    ]
    assert len(checklist_problems("pothole", {})) == len(
        [i for i in checklist_for("pothole") if i["required"]]
    )


@pytest.mark.parametrize(
    "raw",
    ["98765 43210", "098765-43210", "+91 98765 43210", "919876543210", "0091 9876543210"],
)
def test_worker_phone_numbers_normalise_to_e164(raw):
    assert normalize_phone(raw) == "+919876543210"


@pytest.mark.parametrize("raw", ["12345", "+91 98765", "abcdefghij", "+0123456789"])
def test_invalid_worker_phone_numbers_are_rejected(raw):
    with pytest.raises(HTTPException) as error:
        normalize_phone(raw)
    assert error.value.status_code == 422
