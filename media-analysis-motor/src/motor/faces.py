"""Where the face is over a video (OpenCV's YuNet), smoothed so the framing does not shake with it."""

from pathlib import Path

from . import media, protocol
from .models import face_model

SAMPLE_FPS = 5.0
SAMPLE_WIDTH = 640
# the framing holds still until the face is this far (in picture widths/heights) from where it is framed
DEAD_ZONE = 0.035
# how much of the remaining way the framing moves per sample once it follows
EASE = 0.3
MIN_SCORE = 0.7


def smooth(samples: list[tuple[float, float, float] | None], times: list[float]) -> list[tuple[float, float, float]]:
    """(t, cx, cy) per sample from raw detections (`None` = no face: the framing stays where it was)."""
    first = next((s for s in samples if s is not None), None)
    if first is None:
        return []
    cx, cy = first[1], first[2]
    goal_x, goal_y = cx, cy
    out = []
    for t, s in zip(times, samples):
        if s is not None:
            if abs(s[1] - goal_x) > DEAD_ZONE:
                goal_x = s[1]
            if abs(s[2] - goal_y) > DEAD_ZONE:
                goal_y = s[2]
        cx += (goal_x - cx) * EASE
        cy += (goal_y - cy) * EASE
        out.append((round(t, 3), round(cx, 4), round(cy, 4)))
    return out


def simplify(path: list[tuple[float, float, float]], tolerance: float = 0.004) -> list[tuple[float, float, float]]:
    """Drops the points a straight line between their neighbours already gives (Ramer-Douglas-Peucker on time)."""
    if len(path) <= 2:
        return path
    keep = {0, len(path) - 1}
    stack = [(0, len(path) - 1)]
    while stack:
        a, b = stack.pop()
        t0, x0, y0 = path[a]
        t1, x1, y1 = path[b]
        worst, at = tolerance, None
        for i in range(a + 1, b):
            t, x, y = path[i]
            k = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
            off = max(abs(x - (x0 + (x1 - x0) * k)), abs(y - (y0 + (y1 - y0) * k)))
            if off > worst:
                worst, at = off, i
        if at is not None:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [path[i] for i in sorted(keep)]


def face_path(video: str, models: Path, ffmpeg: str, duration: float | None = None) -> dict:
    import cv2

    model = face_model(models)
    detector = None
    times: list[float] = []
    samples: list[tuple[float, float, float] | None] = []
    previous = None
    for t, picture in media.frames(ffmpeg, video, SAMPLE_FPS, SAMPLE_WIDTH):
        h, w = picture.shape[:2]
        if detector is None:
            detector = cv2.FaceDetectorYN.create(str(model), "", (w, h), MIN_SCORE, 0.3, 20)
        _, found = detector.detect(picture)
        best = None
        if found is not None and len(found):
            # with several faces, stay with the one followed so far; at first, the biggest
            def rank(f):
                area = float(f[2] * f[3]) / (w * h)
                if previous is None:
                    return area
                dist = abs((f[0] + f[2] / 2) / w - previous[0]) + abs((f[1] + f[3] / 2) / h - previous[1])
                return area - dist * 0.1

            f = max(found, key=rank)
            previous = (float(f[0] + f[2] / 2) / w, float(f[1] + f[3] / 2) / h)
            best = (t, min(1.0, max(0.0, previous[0])), min(1.0, max(0.0, previous[1])))
        times.append(t)
        samples.append(best)
        if duration and len(times) % 25 == 0:
            protocol.progress(t / duration, "faces")
    if not times:
        raise RuntimeError("no picture could be read from the video")
    found_count = sum(1 for s in samples if s is not None)
    return {"face": [list(p) for p in simplify(smooth(samples, times))], "coverage": round(found_count / len(times), 3)}
