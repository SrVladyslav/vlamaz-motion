import io
import json
import math

import numpy as np

from motor import cli, protocol
from motor.faces import simplify, smooth
from motor.features import Track, Word, analyze_words, moments, sentences, sound_profile, speech_intervals


def words(*items):
    return [Word(a, b, t) for a, b, t in items]


def test_sentences_split_at_marks_pauses_and_length():
    w = words((0, 0.4, "Hello."), (0.5, 0.9, "Now"), (1.0, 1.4, "look"), (3.0, 3.4, "here"))
    assert [[x.text for x in s] for s in sentences(w)] == [["Hello."], ["Now", "look"], ["here"]]
    long = words(*[(i * 1.0, i * 1.0 + 0.8, "go") for i in range(30)])
    assert all(s[-1].end - s[0].start <= 12 for s in sentences(long))


def test_the_loud_high_sentence_after_a_pause_scores_highest():
    hop = 0.02
    loud = np.full(600, -30.0)
    loud += np.random.default_rng(1).normal(0, 1, loud.size)
    pitch = np.full(600, 120.0)
    loud[300:400] = -12.0  # 6 s .. 8 s
    pitch[300:400] = 200.0
    w = words((0, 1, "one."), (1.2, 2.2, "two."), (6.0, 7.9, "WOW."), (8.2, 9.2, "four."), (9.4, 10.4, "five."))
    out = analyze_words(w, Track(hop, loud), Track(hop, pitch))
    assert max(out, key=lambda s: s["score"])["text"] == "WOW."
    top = out[2]
    assert top["intensity"] == "excited" and top["pauseBefore"] > 3 and top["stress"]
    assert all(0 <= s["score"] <= 1 and math.isfinite(s["score"]) for s in out)


def test_silence_and_unvoiced_sound_do_not_break_the_scores():
    empty = Track(0.02, np.array([]))
    assert analyze_words([], empty, empty) == []
    out = analyze_words(words((0, 1, "hm")), empty, Track(0.02, np.full(60, np.nan)))
    assert out[0]["score"] >= 0


def test_framing_ignores_small_moves_and_follows_big_ones():
    times = [i / 5 for i in range(40)]
    jitter = [(t, 0.5 + (0.01 if i % 2 else -0.01), 0.4) for i, t in enumerate(times)]
    still = smooth(jitter, times)
    assert len({p[1] for p in still[5:]}) <= 2 and abs(still[-1][1] - 0.49) < 0.03
    moved = smooth([(t, 0.3 if t < 2 else 0.7, 0.4) for t in times], times)
    assert moved[0][1] == 0.3 and abs(moved[-1][1] - 0.7) < 0.01
    # no face: the framing stays; no face at all: nothing to follow
    assert smooth([(0.0, 0.6, 0.5), None, None], [0.0, 0.2, 0.4])[-1][1] == 0.6
    assert smooth([None, None], [0.0, 0.2]) == []
    assert len(simplify(still)) < len(still)


def test_a_missing_video_is_an_error_line(tmp_path, monkeypatch):
    out = io.StringIO()
    monkeypatch.setattr(protocol, "_out", out)
    monkeypatch.setattr(cli.sys, "stdout", cli.sys.stdout)  # `main` redirects it
    assert cli.main(["--models", str(tmp_path), "faces", str(tmp_path / "nope.mp4")]) == 1
    assert json.loads(out.getvalue().strip())["type"] == "error"


def test_half_second_moments_are_labelled_like_a_listener_would():
    # normal, normal, emphasis, strong emphasis, pause, falling tone
    hz = [120, 126, 154, 172, np.nan, 105]
    db = [-24, -23, -16, -12, -60, -26]
    loud = Track(0.02, np.repeat(np.array(db, float), 25))
    pitch = Track(0.02, np.repeat(np.array(hz, float), 25))
    assert [(m["t"], m["kind"]) for m in moments(loud, pitch)] == [(1.0, "emphasis"), (1.5, "strong"), (2.0, "pause"), (2.5, "drop")]


def test_a_sound_hits_where_it_first_gets_loud():
    rate = 48000
    samples = np.zeros(rate // 2)
    samples[rate // 5: rate // 5 + 200] = 0.8
    samples[rate // 4: rate // 4 + 200] = 0.9
    out = sound_profile(samples, rate)
    assert abs(out["peakTime"] - 0.2) < 0.005 and out["duration"] == 0.5
    assert sound_profile(np.zeros(1000), rate)["category"] is None
    assert sound_profile(np.zeros(0), rate)["duration"] == 0


def test_speech_intervals_join_close_words_and_words_are_numbered():
    w = words((0, 0.4, "a."), (0.5, 0.9, "b"), (2.0, 2.4, "c."))
    assert speech_intervals(w) == [{"start": 0, "end": 0.9}, {"start": 2.0, "end": 2.4}]
    loud = Track(0.02, np.full(200, -20.0))
    pitch = Track(0.02, np.full(200, 120.0))
    assert [x["i"] for s in analyze_words(w, loud, pitch) for x in s["words"]] == [0, 1, 2]
