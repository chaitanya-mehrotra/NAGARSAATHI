"""Completion checklists a field worker fills in before submitting a repair.

Items are keyed by a stable code so the mobile app can translate them; the English label is a
fallback. Required items must be ticked before a repair can be submitted. Optional items are
recorded either way, so the audit trail shows what the worker confirmed.
"""

from typing import TypedDict


class ChecklistItem(TypedDict):
    code: str
    label: str
    required: bool


def _item(code: str, label: str, required: bool = True) -> ChecklistItem:
    return {"code": code, "label": label, "required": required}


_POTHOLE = [
    _item("pothole_filled", "Pothole filled and compacted"),
    _item("surface_level", "Surface is level with the surrounding road"),
]
_WATER = [
    _item("drain_cleared", "Drain or inlet cleared of blockage"),
    _item("water_drained", "Standing water has drained away"),
]

_BY_CATEGORY: dict[str, list[ChecklistItem]] = {
    "pothole": _POTHOLE,
    "waterlogging": _WATER,
    "both": _POTHOLE + _WATER,
    "garbage_accumulation": [
        _item("garbage_removed", "Garbage collected and removed"),
        _item("area_cleaned", "Area swept and cleaned"),
    ],
    "sewage_overflow": [
        _item("blockage_cleared", "Blockage cleared and overflow stopped"),
        _item("area_sanitised", "Area washed and sanitised"),
    ],
    "streetlight_failure": [
        _item("light_working", "Light tested and working"),
        _item("wiring_enclosed", "Wiring enclosed and safe"),
    ],
    "electric_pole_fallen": [
        _item("power_isolated", "Power was isolated before work"),
        _item("pole_secured", "Pole re-erected or safely removed"),
        _item("no_live_wires", "No exposed live wires remain"),
    ],
}

_COMMON = [
    _item("site_safe", "Site was barricaded while working", required=False),
    _item("debris_cleared", "Debris and leftover material cleared"),
    _item("photos_show_fix", "Photos clearly show the completed work"),
]


def checklist_for(category: str) -> list[ChecklistItem]:
    """The checklist for a category; unknown categories get the common items only."""
    return [*_BY_CATEGORY.get(category, []), *_COMMON]


def checklist_problems(category: str, answers: dict[str, bool]) -> list[str]:
    """Labels of required items that are not ticked, plus any unknown answer codes."""
    items = checklist_for(category)
    known = {item["code"] for item in items}
    unknown = [f"Unknown checklist item: {code}" for code in answers if code not in known]
    missing = [
        item["label"] for item in items if item["required"] and not answers.get(item["code"])
    ]
    return unknown + missing
