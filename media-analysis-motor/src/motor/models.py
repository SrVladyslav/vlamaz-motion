"""The models: a fixed list, pinned to a commit (and the face model to its hash). Only `fetch` uses the network."""

import hashlib
import os
import urllib.request
from pathlib import Path

FACE_FILE = "face_detection_yunet_2023mar.onnx"
FACE_URL = f"https://huggingface.co/opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/{FACE_FILE}"
FACE_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"

# faster-whisper (CTranslate2) conversions of OpenAI's Whisper, MIT
SPEECH = {
    "tiny": "d90ca5fe260221311c53c58e660288d3deb8d356",
    "base": "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66",
    "small": "536b0662742c02347bc0e980a01041f333bce120",
    "medium": "08e178d48790749d25932bbc082711ddcfdfbc4f",
}
DEFAULT_SPEECH = "small"


def default_dir() -> Path:
    env = os.environ.get("VLAMAZ_MOTOR_MODELS")
    return Path(env) if env else Path(__file__).resolve().parents[2] / "models"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def face_model(models: Path) -> Path:
    path = models / FACE_FILE
    if not path.is_file() or _sha256(path) != FACE_SHA256:
        raise RuntimeError("the face model is missing: run `media-motor fetch`")
    return path


def speech_model(models: Path, size: str) -> Path:
    if size not in SPEECH:
        raise RuntimeError("unknown speech model")
    path = models / f"faster-whisper-{size}"
    if not (path / "model.bin").is_file():
        raise RuntimeError(f"the speech model is missing: run `media-motor fetch --speech {size}`")
    return path


def fetch_face(models: Path) -> None:
    models.mkdir(parents=True, exist_ok=True)
    dest = models / FACE_FILE
    if dest.is_file() and _sha256(dest) == FACE_SHA256:
        return
    part = dest.with_suffix(".part")
    urllib.request.urlretrieve(FACE_URL, part)
    if _sha256(part) != FACE_SHA256:
        part.unlink()
        raise RuntimeError("the downloaded face model is damaged (checksum mismatch)")
    part.replace(dest)


def fetch_speech(models: Path, size: str) -> None:
    if size not in SPEECH:
        raise RuntimeError("unknown speech model")
    from huggingface_hub import snapshot_download

    snapshot_download(f"Systran/faster-whisper-{size}", revision=SPEECH[size], local_dir=models / f"faster-whisper-{size}")
