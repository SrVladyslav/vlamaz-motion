"""Turns words with their times, and the sound's pitch and loudness, into scored sentences. Pure numpy.

Everything is measured against the speaker's own usual voice, so a quiet or a high voice is not "calm" or "excited"
by itself. There is no emotion model: the scores say the speaker got louder, higher or faster, or paused for effect.
"""

from dataclasses import dataclass

import numpy as np

SENTENCE_END = ".!?…。！？"
MAX_GAP = 0.6
MAX_SENTENCE = 12.0


@dataclass
class Word:
    start: float
    end: float
    text: str


@dataclass
class Track:
    """A measure sampled every `hop` seconds (NaN where there is none)."""

    hop: float
    values: np.ndarray

    def between(self, a: float, b: float) -> np.ndarray:
        cut = self.values[int(a / self.hop): int(np.ceil(b / self.hop)) + 1]
        return cut[np.isfinite(cut)]


def sentences(words: list[Word]) -> list[list[Word]]:
    """Words grouped at sentence marks, long pauses and, for run-on speech, a maximum length."""
    out: list[list[Word]] = []
    current: list[Word] = []
    for w in words:
        if current and (w.start - current[-1].end > MAX_GAP or w.end - current[0].start > MAX_SENTENCE):
            out.append(current)
            current = []
        current.append(w)
        if w.text.strip().endswith(tuple(SENTENCE_END)):
            out.append(current)
            current = []
    if current:
        out.append(current)
    return out


def _spread(values: np.ndarray) -> tuple[float, float]:
    """Median and a robust spread (never 0)."""
    if values.size == 0:
        return 0.0, 1.0
    mid = float(np.median(values))
    spread = float(np.percentile(values, 75) - np.percentile(values, 25)) / 1.35
    return mid, spread if spread > 1e-6 else 1.0


def semitones(hz: np.ndarray, base: float) -> np.ndarray:
    return 12 * np.log2(hz / base)


def intensity_of(loud: float, pitch: float, rate: float) -> str:
    energy = 0.5 * loud + 0.35 * pitch + 0.15 * rate
    if energy > 1.0:
        return "excited"
    if energy > 0.4:
        return "stressed"
    return "calm" if energy < -0.4 else "normal"


def analyze_words(words: list[Word], loudness: Track, pitch: Track) -> list[dict]:
    """One entry per sentence: where it is, how it was said and how strongly it asks for attention (score 0..1)."""
    groups = sentences(words)
    if not groups:
        return []
    spoken = np.concatenate([loudness.between(g[0].start, g[-1].end) for g in groups])
    loud_mid, loud_spread = _spread(spoken)
    voiced = pitch.values[np.isfinite(pitch.values)]
    pitch_base = float(np.median(voiced)) if voiced.size else 0.0
    rates = [len(g) / max(0.3, g[-1].end - g[0].start) for g in groups]
    rate_mid, rate_spread = _spread(np.array(rates))

    out = []
    first = 0
    for i, group in enumerate(groups):
        start, end = group[0].start, group[-1].end
        energy = loudness.between(start, end)
        loud = float((np.percentile(energy, 80) - loud_mid) / loud_spread) if energy.size else 0.0
        hz = pitch.between(start, end)
        tones = semitones(hz, pitch_base) if hz.size and pitch_base > 0 else np.array([])
        # how far the voice rose over the usual one, in half-spreads of 3 semitones
        high = float((np.percentile(tones, 90) - 3.0) / 3.0) if tones.size else 0.0
        third = max(1, tones.size // 3)
        rising = float(np.mean(tones[-third:]) - np.mean(tones[:third])) if tones.size >= 3 else 0.0
        rate = float((rates[i] - rate_mid) / rate_spread)
        before = start - groups[i - 1][-1].end if i else 0.0
        after = groups[i + 1][0].start - end if i + 1 < len(groups) else 0.0

        stressed = []
        for w in group:
            e = loudness.between(w.start, w.end)
            p = pitch.between(w.start, w.end)
            strength = (float(np.max(e)) - loud_mid) / loud_spread if e.size else 0.0
            if p.size and pitch_base > 0:
                strength += float(np.max(semitones(p, pitch_base))) / 6.0
            stressed.append((strength, w))
        stressed.sort(key=lambda x: -x[0])

        score = (0.35 * np.clip(loud / 2, 0, 1) + 0.3 * np.clip(high, 0, 1) + 0.2 * np.clip(before / 1.0, 0, 1)
                 + 0.1 * np.clip(after / 1.0, 0, 1) + 0.05 * np.clip(abs(rate) / 2, 0, 1))
        out.append({
            "start": round(start, 3),
            "end": round(end, 3),
            "text": " ".join(w.text.strip() for w in group),
            "score": round(float(score), 3),
            "intensity": intensity_of(loud, high, rate),
            "loud": round(loud, 2),
            "pitch": round(high, 2),
            "rising": round(rising, 2),
            "rate": round(rate, 2),
            "pauseBefore": round(float(before), 2),
            "pauseAfter": round(float(after), 2),
            "stress": [{"t": round(w.start, 3), "word": w.text.strip()} for s, w in stressed[:2] if s > 0.5],
            # `i` is the word's place in the whole recording: a stable name for a range of words
            "words": [{"i": first + k, "t": round(w.start, 3), "end": round(w.end, 3), "word": w.text.strip()} for k, w in enumerate(group)],
        })
        first += len(group)
    return out


WINDOW = 0.5
# half-second labels: semitones over the usual pitch, and loudness in spreads over the usual level
EMPHASIS_ST, EMPHASIS_LOUD = 3.0, 0.8
STRONG_ST, STRONG_LOUD = 5.0, 1.5
DROP_ST = -2.0
PAUSE_DB = 25.0


def speech_intervals(words: list[Word], gap: float = 0.35) -> list[dict]:
    """Where someone is talking: words closer than `gap` belong to one stretch."""
    out: list[dict] = []
    for w in words:
        if out and w.start - out[-1]["end"] <= gap:
            out[-1]["end"] = round(max(out[-1]["end"], w.end), 3)
        else:
            out.append({"start": round(w.start, 3), "end": round(w.end, 3)})
    return out


def sound_profile(samples: np.ndarray, rate: int) -> dict:
    """An uploaded sound effect: how long it is, where it hits and what it probably is (a suggestion only)."""
    duration = len(samples) / rate
    win = max(1, round(rate * 0.002))
    n = len(samples) // win
    if n == 0:
        return {"duration": round(duration, 3), "peakTime": 0.0, "category": None}
    level = np.sqrt(np.mean(samples[: n * win].reshape(n, win).astype(np.float64) ** 2, axis=1))
    top = float(level.max())
    if top <= 0:
        return {"duration": round(duration, 3), "peakTime": 0.0, "category": None}
    # the hit is where it first gets nearly as loud as it ever does, not a later, slightly louder echo of it
    at = int(np.argmax(level >= 0.7 * top))
    at += int(np.argmax(level[at: at + 10]))
    peak = at * win / rate
    if duration < 0.12:
        category = "tick"
    elif peak < 0.05:
        category = "pop" if duration < 0.4 else "impact-soft"
    elif peak > 0.1:
        category = "whoosh-short" if duration < 0.7 else "whoosh-deep"
    else:
        category = "swipe"
    return {"duration": round(duration, 3), "peakTime": round(peak, 3), "category": category}


def moments(loudness: Track, pitch: Track) -> list[dict]:
    """The half seconds that stand out: "emphasis", "strong", "pause" or "drop" (the pitch falls), with their times.
    Neighbouring half seconds with the same label are one moment. The ordinary ones are left out."""
    voiced = pitch.values[np.isfinite(pitch.values)]
    if voiced.size == 0 or loudness.values.size == 0:
        return []
    base = float(np.median(voiced))
    spoken = loudness.values[np.isfinite(loudness.values)]
    mid, spread = _spread(spoken[spoken > np.max(spoken) - 40])

    out: list[dict] = []
    total = loudness.values.size * loudness.hop
    for i in range(int(np.ceil(total / WINDOW - 1e-6))):
        a, b = i * WINDOW, (i + 1) * WINDOW
        energy = loudness.between(a, b - loudness.hop)
        if energy.size == 0:
            continue
        hz = pitch.between(a, b - pitch.hop)
        level = float(np.percentile(energy, 80))
        loud = (level - mid) / spread
        tone = float(np.median(semitones(hz, base))) if hz.size else None
        if level < mid - PAUSE_DB:
            kind = "pause"
        elif tone is not None and (tone >= STRONG_ST and loud >= EMPHASIS_LOUD or loud >= STRONG_LOUD and tone >= EMPHASIS_ST):
            kind = "strong"
        elif tone is not None and (tone >= EMPHASIS_ST or loud >= EMPHASIS_LOUD):
            kind = "emphasis"
        elif tone is not None and tone <= DROP_ST:
            kind = "drop"
        else:
            continue
        end = round(min(b, total), 2)
        if out and out[-1]["kind"] == kind and abs(out[-1]["end"] - a) < 1e-6:
            out[-1]["end"] = end
        else:
            out.append({"t": round(a, 2), "end": end, "kind": kind})
    return out
