from io import BytesIO
from pathlib import Path

from c2pa import C2paError, Context, Reader

from app.schemas import PhotoOrigin

SOURCE_TYPE_URI = "http://cv.iptc.org/newscodes/digitalsourcetype/"
TRUST_ANCHORS = Path(__file__).with_name("c2pa_trust_anchors.pem").read_text(encoding="ascii")


def check_photo_origin(content: bytes, mime: str) -> PhotoOrigin:
    """Read AI-use declarations from trusted, embedded Content Credentials."""
    settings = {
        "core": {"allowed_network_hosts": [], "decode_identity_assertions": False},
        "trust": {"user_anchors": TRUST_ANCHORS},
        "verify": {"remote_manifest_fetch": False, "ocsp_fetch": False, "verify_trust": True},
    }
    try:
        with Context.from_dict(settings) as context, BytesIO(content) as source:
            reader = Reader.try_create(mime, source, context=context)
            if reader is None:
                return "unverified"
            with reader:
                if not reader.is_embedded() or reader.get_validation_state() != "Trusted":
                    return "unverified"
                manifest = reader.get_active_manifest() or {}
    except (C2paError, KeyError):
        return "unverified"

    source_types = {
        action.get("digitalSourceType")
        for assertion in manifest.get("assertions", [])
        if assertion.get("label") in {"c2pa.actions", "c2pa.actions.v2"}
        for action in assertion.get("data", {}).get("actions", [])
    }
    if SOURCE_TYPE_URI + "trainedAlgorithmicMedia" in source_types:
        return "ai_generated"
    if SOURCE_TYPE_URI + "compositeWithTrainedAlgorithmicMedia" in source_types:
        return "ai_edited"
    return "unverified"
