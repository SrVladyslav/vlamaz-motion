"""A look at an uploaded sound effect. Needs no speech model and no audio extra: ffmpeg and numpy."""

import tempfile
import wave
from pathlib import Path

import numpy as np

from . import media
from .features import sound_profile

RATE = 48000


def inspect(file: str, ffmpeg: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="vlamaz-motor-") as tmp:
        out = str(Path(tmp) / "sound.wav")
        media.extract_wav(ffmpeg, file, out, RATE)
        with wave.open(out, "rb") as w:
            raw = w.readframes(min(w.getnframes(), RATE * 30))
    return sound_profile(np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0, RATE)
