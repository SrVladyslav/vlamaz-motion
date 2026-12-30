"""Reading a video through ffmpeg, with the same guards as the app's export."""

import os
import shutil
import struct
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

# Without these, ffmpeg probes the *content* of a file, so a playlist named `.mp4` could make it read other files.
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,ogg,flac,aac"
_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
_MAX_FRAME_BYTES = 16 * 1024 * 1024


def find_ffmpeg(explicit: str | None = None) -> str:
    for candidate in (explicit, os.environ.get("VLAMAZ_FFMPEG")):
        if candidate and Path(candidate).is_file():
            return candidate
    found = shutil.which("ffmpeg")
    if not found:
        raise RuntimeError("ffmpeg was not found (pass --ffmpeg)")
    return found


def _input(ffmpeg: str, video: str) -> list[str]:
    path = Path(video)
    if not path.is_file():
        raise RuntimeError("the video does not exist")
    return [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file,pipe,fd",
            "-format_whitelist", FORMATS, "-i", str(path.resolve())]


def frames(ffmpeg: str, video: str, fps: float, width: int) -> Iterator[tuple[float, "object"]]:
    """(seconds, BGR picture) at `fps` pictures a second, no wider than `width`."""
    import cv2
    import numpy as np

    args = _input(ffmpeg, video) + ["-an", "-vf", f"fps={fps},scale='min({width},iw)':-2",
                                    "-c:v", "bmp", "-f", "image2pipe", "-"]
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=_NO_WINDOW)
    try:
        index = 0
        while True:
            header = proc.stdout.read(6)
            if len(header) < 6 or header[:2] != b"BM":
                break
            size = struct.unpack("<I", header[2:6])[0]
            if not 6 < size <= _MAX_FRAME_BYTES:
                break
            body = proc.stdout.read(size - 6)
            if len(body) < size - 6:
                break
            picture = cv2.imdecode(np.frombuffer(header + body, np.uint8), cv2.IMREAD_COLOR)
            if picture is None:
                break
            yield index / fps, picture
            index += 1
    finally:
        proc.kill()
        proc.wait()


def extract_wav(ffmpeg: str, video: str, out: str, rate: int = 16000) -> None:
    """The video's sound as a mono WAV."""
    args = _input(ffmpeg, video) + ["-vn", "-ac", "1", "-ar", str(rate), "-c:a", "pcm_s16le", "-f", "wav", "-y", out]
    done = subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=_NO_WINDOW)
    if done.returncode != 0 or not Path(out).is_file():
        lines = done.stderr.decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError(f"no sound could be read from the video: {lines[-1] if lines else 'ffmpeg failed'}")
