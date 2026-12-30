import argparse
import sys
from pathlib import Path

from . import media, models, protocol


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="media-motor", description="Face framing and voice analysis for a camera video.")
    p.add_argument("--models", type=Path, default=None, help="folder of the models (default: ./models)")
    sub = p.add_subparsers(dest="command", required=True)

    fetch = sub.add_parser("fetch", help="download the models (the only command that uses the network)")
    fetch.add_argument("--speech", choices=sorted(models.SPEECH), help="also the speech model of this size")

    sub.add_parser("status", help="what is installed")

    faces = sub.add_parser("faces", help="where the face is over the video")
    faces.add_argument("video")
    faces.add_argument("--ffmpeg")
    faces.add_argument("--duration", type=float, help="the video's length, for the progress bar")

    sound = sub.add_parser("sound", help="where an uploaded sound effect hits")
    sound.add_argument("file")
    sound.add_argument("--ffmpeg")

    analyze = sub.add_parser("analyze", help="the sentences and how each was said")
    analyze.add_argument("video")
    analyze.add_argument("--ffmpeg")
    analyze.add_argument("--speech", choices=sorted(models.SPEECH), default=models.DEFAULT_SPEECH)
    analyze.add_argument("--language", help="two-letter code; left out = detected")
    return p


def status(folder: Path) -> dict:
    try:
        models.face_model(folder)
        face = True
    except RuntimeError:
        face = False
    try:
        import faster_whisper  # noqa: F401
        import librosa  # noqa: F401

        audio = True
    except ImportError:
        audio = False
    speech = [s for s in models.SPEECH if (folder / f"faster-whisper-{s}" / "model.bin").is_file()]
    return {"faces": face, "audio": audio, "speech": speech}


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    folder = args.models or models.default_dir()
    # anything a library prints must not break the protocol on stdout
    sys.stdout = sys.stderr
    try:
        if args.command == "fetch":
            models.fetch_face(folder)
            if args.speech:
                models.fetch_speech(folder, args.speech)
            protocol.result(status(folder))
        elif args.command == "status":
            protocol.result(status(folder))
        elif args.command == "sound":
            from .sound import inspect

            protocol.result(inspect(args.file, media.find_ffmpeg(args.ffmpeg)))
        elif args.command == "faces":
            from .faces import face_path

            protocol.result(face_path(args.video, folder, media.find_ffmpeg(args.ffmpeg), args.duration))
        else:
            try:
                from .audio import analyze

                protocol.result(analyze(args.video, folder, media.find_ffmpeg(args.ffmpeg), args.speech, args.language))
            except ImportError as e:
                raise RuntimeError(f"the audio part is not installed (uv sync --extra audio): {e}") from e
        return 0
    except Exception as e:  # the app shows this message
        protocol.error(str(e) or type(e).__name__)
        return 1
