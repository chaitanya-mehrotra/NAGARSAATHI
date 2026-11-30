import hashlib
import math
from functools import cache
from io import BytesIO
from threading import Lock

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from app.settings import PROJECT_ROOT

MODEL_PATH = PROJECT_ROOT / "models/photo-origin-frontier.onnx"
MODEL_SHA256 = "d75791ba2fa59146025d342cfaafa9ddeab24af117642a94f752ee4c1619375d"
# Use a higher cutoff than the model's screening default for an automatic rejection.
BLOCK_LOGIT = math.log(0.98 / 0.02)
MIN_SHORT_EDGE = 128
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
_load_lock = Lock()


@cache
def _session() -> ort.InferenceSession:
    with MODEL_PATH.open("rb") as model:
        if hashlib.file_digest(model, "sha256").hexdigest() != MODEL_SHA256:
            raise RuntimeError("Photo classifier checkpoint checksum mismatch")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    return ort.InferenceSession(str(MODEL_PATH), options, providers=["CPUExecutionProvider"])


def looks_ai_generated(content: bytes) -> bool:
    """Screen decoded photos locally using the model's original image preprocessing."""
    with Image.open(BytesIO(content), formats=["JPEG", "PNG"]) as source:
        # Very small images lose the detail the classifier needs and can score highly by chance.
        if min(source.size) < MIN_SHORT_EDGE:
            return False
        image = ImageOps.exif_transpose(source).convert("RGB")
        width, height = image.size
        short_edge = min(width, height)
        scaled_width, scaled_height = width * 440 // short_edge, height * 440 // short_edge
        x, y = round((scaled_width - 384) / 2), round((scaled_height - 384) / 2)
        # Resize only the center crop so panoramic inputs never create a huge intermediate image.
        box = (
            x * width / scaled_width,
            y * height / scaled_height,
            (x + 384) * width / scaled_width,
            (y + 384) * height / scaled_height,
        )
        square = image.resize((384, 384), Image.Resampling.BILINEAR, box=box)
        pixels = (np.asarray(square, dtype=np.float32) / 255.0 - MEAN) / STD
    tensor = np.ascontiguousarray(pixels.transpose(2, 0, 1)[None])
    with _load_lock:
        session = _session()
    logit = float(session.run(["logits"], {"images": tensor})[0].item())
    if not math.isfinite(logit):
        raise RuntimeError("Photo classifier returned an invalid score")
    return logit >= BLOCK_LOGIT
