"""Checks that do not use a neural network: metadata, provenance and compression.

They are supporting evidence. Only an explicit AI-generation label changes the verdict.
"""
from __future__ import annotations

import base64
import re
from io import BytesIO

import cv2
import numpy as np
from PIL import ExifTags, Image

EDITORS = re.compile(r"photoshop|gimp|lightroom|snapseed|facetune|faceapp|picsart|canva|meitu|pixelmator|affinity", re.I)
GENERATORS = re.compile(
    r"stable[ _-]?diffusion|midjourney|dall[·. -]?e|comfyui|automatic1111|invokeai|novelai|"
    r"adobe firefly|leonardo\.ai|gpt-image|imagen \d|google ai", re.I)
# IPTC's official marker for media created by a trained model.
IPTC_AI = re.compile(rb"digitalsourcetype/(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia)")


def to_data_url(rgb: np.ndarray, quality=88) -> str:
    ok, buf = cv2.imencode(".jpg", rgb[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, quality])
    return "data:image/jpeg;base64," + base64.b64encode(buf).decode()


def error_level(rgb: np.ndarray, max_side=640) -> np.ndarray:
    """Error level analysis: areas saved a different number of times recompress differently."""
    k = min(1.0, max_side / max(rgb.shape[:2]))
    ok, buf = cv2.imencode(".jpg", rgb[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, 90])
    diff = cv2.absdiff(rgb, cv2.imdecode(buf, cv2.IMREAD_COLOR)[..., ::-1]).astype(np.float32)
    diff = diff.max(2)
    if k < 1:
        diff = cv2.resize(diff, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    diff = np.clip(diff * 255 / max(np.quantile(diff, 0.995), 4), 0, 255).astype(np.uint8)
    return cv2.applyColorMap(diff, cv2.COLORMAP_INFERNO)[..., ::-1]


def metadata(image: Image.Image, raw: bytes) -> dict:
    exif = image.getexif()
    tags = {ExifTags.TAGS.get(k, str(k)): str(v).strip("\x00 ")[:120] for k, v in exif.items()}
    text = " ".join([tags.get("Software", ""), tags.get("ImageDescription", ""), tags.get("Artist", "")]
                    + [f"{k} {str(v)[:2000]}" for k, v in image.info.items() if isinstance(v, (str, int, float))])
    generator = GENERATORS.search(text)
    # Automatic1111 and ComfyUI store the prompt in these PNG fields.
    prompt_field = image.format == "PNG" and any(k in image.info for k in ("parameters", "prompt", "workflow"))
    iptc = IPTC_AI.search(raw)
    editor = EDITORS.search(tags.get("Software", ""))
    return {
        "format": image.format,
        "width": image.width,
        "height": image.height,
        "camera": " ".join(v for v in (tags.get("Make"), tags.get("Model")) if v) or None,
        "taken_at": tags.get("DateTime") or None,
        "software": tags.get("Software") or None,
        "editor_detected": editor.group(0) if editor else None,
        "has_content_credentials": b"c2pa" in raw and b"jumb" in raw,
        "ai_label": ("Marked as AI-generated in its IPTC metadata" if iptc else
                     f"Generator named in metadata: {generator.group(0)}" if generator else
                     "Contains image-generation prompt data" if prompt_field else None),
    }


def decode(raw: bytes, max_pixels: int) -> tuple[Image.Image, np.ndarray]:
    """Open an untrusted image. Raises ValueError with a user-facing message."""
    from PIL import ImageOps
    try:
        image = Image.open(BytesIO(raw))
        if image.width * image.height > max_pixels:
            raise ValueError("The image has too many pixels. Please upload a smaller version.")
        rgb = np.asarray(ImageOps.exif_transpose(image).convert("RGB"))
    except (OSError, SyntaxError, Image.DecompressionBombError) as e:
        raise ValueError("This file could not be read as an image.") from e
    return image, rgb.copy()
