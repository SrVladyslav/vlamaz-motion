"""The voice: words and their times (faster-whisper), loudness and pitch (librosa)."""

import os
import tempfile
from pathlib import Path

from . import media, protocol
from .features import Track, Word, analyze_words, moments, speech_intervals
from .models import speech_model

RATE = 16000
HOP = 320  # 20 ms
FRAME = 1024
# pyin is slow on long arrays: it is run on pieces this long
PITCH_CHUNK_SECONDS = 30


def _measure(samples):
    import librosa
    import numpy as np

    rms = librosa.feature.rms(y=samples, frame_length=FRAME, hop_length=HOP)[0]
    loudness = Track(HOP / RATE, librosa.amplitude_to_db(rms, ref=1.0))
    pitch = np.full(loudness.values.shape, np.nan)
    step = PITCH_CHUNK_SECONDS * RATE
    for start in range(0, len(samples), step):
        piece = samples[start:start + step]
        if len(piece) < FRAME:
            break
        f0, _, _ = librosa.pyin(piece, fmin=65, fmax=450, sr=RATE, frame_length=FRAME, hop_length=HOP)
        at = start // HOP
        n = min(len(f0), len(pitch) - at)
        pitch[at:at + n] = f0[:n]
        protocol.progress(0.7 + 0.3 * min(1.0, (start + step) / len(samples)), "pitch")
    return loudness, Track(HOP / RATE, pitch)


def analyze(video: str, models: Path, ffmpeg: str, size: str, language: str | None = None) -> dict:
    # nothing is downloaded while analyzing: the models are the ones `fetch` installed
    os.environ["HF_HUB_OFFLINE"] = "1"
    import librosa
    from faster_whisper import WhisperModel

    model_dir = speech_model(models, size)
    with tempfile.TemporaryDirectory(prefix="vlamaz-motor-") as tmp:
        wav = str(Path(tmp) / "voice.wav")
        protocol.progress(0.02, "sound")
        media.extract_wav(ffmpeg, video, wav, RATE)
        samples, _ = librosa.load(wav, sr=RATE, mono=True)
        duration = len(samples) / RATE

        protocol.progress(0.05, "speech")
        model = WhisperModel(str(model_dir), device="cpu", compute_type="int8")
        segments, info = model.transcribe(samples, word_timestamps=True, vad_filter=True, language=language)
        words: list[Word] = []
        for segment in segments:
            words += [Word(float(w.start), float(w.end), w.word) for w in segment.words or []]
            protocol.progress(0.05 + 0.65 * min(1.0, segment.end / max(duration, 0.1)), "speech")

        loudness, pitch = _measure(samples)
    return {"duration": round(duration, 3), "language": info.language, "sentences": analyze_words(words, loudness, pitch),
            "moments": moments(loudness, pitch), "speech": speech_intervals(words)}
